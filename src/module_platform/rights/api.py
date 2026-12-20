from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends, Path, Query, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel

from module_platform.data.errors import Forbidden, Invalid, Unauthenticated
from module_platform.data.session import Session
from module_platform.rights import admin, organization, proposals
from module_platform.rights.model import Rule, rights_model
from module_platform.runtime.http import Signed, reply
from module_platform.runtime.outside import answering, trying

router = APIRouter()
admin_only = APIRouter(prefix="/api/admin")
Limit = Annotated[int | None, Query(ge=0)]
Values = Annotated[dict[str, Any], Body()]


# The database decides who is an admin; someone looking through another person's eyes is none.
def _admin(session: Signed) -> Session:
    if session.viewer:
        raise Forbidden(
            "Du siehst gerade mit den Augen einer anderen Person. Verwalten kannst du erst "
            "wieder in deiner eigenen Ansicht."
        )
    if not session.admin:
        raise Forbidden(admin.ADMINS_ONLY)
    return session


# Admins, and whoever manages an app: they decide the rights on the records of its modules
# (rights/admin.py `Reach`), nothing else.
def _steward(session: Signed) -> Session:
    if session.admin or session.viewer:
        return _admin(session)
    if not session.execute("select auth.is_manager() as manager").fetchone()["manager"]:
        raise Forbidden(admin.ADMINS_ONLY)
    return session


Admin = Annotated[Session, Depends(_admin)]
Steward = Annotated[Session, Depends(_steward)]


class PersonChange(BaseModel):
    positions: list[str] | None = None
    teams: list[str] | None = None
    admin: bool | None = None
    active: bool | None = None
    from_proposal: bool = False


class NewPosition(BaseModel):
    name: str
    description: str = ""
    rules: dict[str, Rule] = {}
    from_proposal: bool = False


class PositionChange(BaseModel):
    name: str | None = None
    description: str | None = None


class RuleChange(Rule):
    from_proposal: bool = False


class OpenRule(BaseModel):
    position: str
    entity: str


class Confirmed(BaseModel):
    rules: list[OpenRule]


class Selection(BaseModel):
    ids: list[str]


class SelectionChange(BaseModel):
    add: list[str] = []
    remove: list[str] = []


class PositionRule(Rule):
    position: str
    entity: str


class PersonRule(BaseModel):
    entity: str
    rule: Rule | None


class Chosen(Selection):
    entity: str


# A change to try for one person before it is saved: what the routes below would change, in one.
class Trial(BaseModel):
    person: str
    positions: list[str] | None = None
    teams: list[str] | None = None
    active: bool | None = None
    position_rules: list[PositionRule] = []
    rules: list[PersonRule] = []
    selections: list[Chosen] = []


class NewTeam(BaseModel):
    name: str
    members: list[str] = []


class TeamChange(BaseModel):
    name: str | None = None
    members: list[str] | None = None


class ConnectorPeople(BaseModel):
    people: list[str]


ConnectorName = Annotated[str, Path(pattern=r"^[a-z][a-z0-9_]*$")]
ModuleName = Annotated[str, Path(pattern=r"^[a-z][a-z0-9_]*$")]


# `positions` null: everyone opens the module; else the ids of the positions it is open to.
class ModuleOpeners(BaseModel):
    positions: list[str] | None


class Job(BaseModel):
    job: str


@admin_only.get("/people")
def list_people(session: Steward) -> JSONResponse:
    return reply(admin.people(session))


@admin_only.patch("/people/{person_id}")
def change_person(session: Steward, person_id: str, body: PersonChange) -> JSONResponse:
    changes = body.model_dump(exclude={"from_proposal"})
    return reply(admin.change_person(session, person_id, changes, proposal=body.from_proposal))


@admin_only.get("/people/{person_id}/rights")
def person_rights(session: Steward, person_id: str) -> JSONResponse:
    return reply(admin.person_rights(session, session.setup.schema, person_id))


@admin_only.put("/people/{person_id}/rules/{entity}")
def set_person_rule(session: Steward, person_id: str, entity: str, body: Rule) -> JSONResponse:
    return reply(admin.set_person_rule(session, session.setup.schema, person_id, entity, body))


@admin_only.delete("/people/{person_id}/rules/{entity}")
def delete_person_rule(session: Steward, person_id: str, entity: str) -> JSONResponse:
    return reply(admin.set_person_rule(session, session.setup.schema, person_id, entity, None))


@admin_only.put("/people/{person_id}/selection/{entity}")
def select_records(session: Steward, person_id: str, entity: str, body: Selection) -> JSONResponse:
    schema = session.setup.schema
    return reply({"records": admin.select_records(session, schema, person_id, entity, body.ids)})


@admin_only.patch("/people/{person_id}/selection/{entity}")
def change_selection(
    session: Steward, person_id: str, entity: str, body: SelectionChange
) -> JSONResponse:
    schema = session.setup.schema
    held = admin.person_rights(session, schema, person_id)["selections"].get(entity, [])
    ids = [*({record["id"] for record in held} | set(body.add)) - set(body.remove)]
    return reply({"records": admin.select_records(session, schema, person_id, entity, ids)})


@admin_only.get("/access")
def organization_access(session: Steward) -> JSONResponse:
    return reply(admin.organization_access(session, session.setup.schema))


@admin_only.post("/access/preview")
def preview_access(session: Admin, body: Trial) -> JSONResponse:
    schema = session.setup.schema

    def change() -> None:
        moved = body.model_dump(include={"positions", "teams", "active"}, exclude_none=True)
        admin.change_person(session, body.person, moved)
        for rule in body.position_rules:
            admin.set_position_rule(session, schema, rule.position, rule.entity, rule)
        for personal in body.rules:
            admin.set_person_rule(session, schema, body.person, personal.entity, personal.rule)
        for chosen in body.selections:
            admin.select_records(session, schema, body.person, chosen.entity, chosen.ids)

    return reply(admin.preview(session, schema, body.person, change))


@admin_only.get("/positions")
def list_positions(session: Steward) -> JSONResponse:
    return reply(admin.positions(session, session.setup.schema))


@admin_only.post("/positions")
def create_position(session: Steward, body: NewPosition) -> JSONResponse:
    created = admin.create_position(
        session,
        session.setup.schema,
        body.name,
        body.description,
        body.rules,
        proposal=body.from_proposal,
    )
    return reply(created, 201)


@admin_only.patch("/positions/{position_id}")
def change_position(session: Steward, position_id: str, body: PositionChange) -> JSONResponse:
    schema = session.setup.schema
    return reply(admin.change_position(session, schema, position_id, body.name, body.description))


@admin_only.delete("/positions/{position_id}")
def delete_position(session: Steward, position_id: str) -> Response:
    admin.delete_position(session, session.setup.schema, position_id)
    return Response(status_code=204)


@admin_only.put("/positions/{position_id}/rules/{entity}")
def set_position_rule(
    session: Steward, position_id: str, entity: str, body: RuleChange
) -> JSONResponse:
    rule = admin.set_position_rule(
        session, session.setup.schema, position_id, entity, body, proposal=body.from_proposal
    )
    return reply(rule)


@admin_only.get("/rights/model")
def get_rights_model(session: Steward) -> JSONResponse:
    decided = admin.reach(session)
    model = rights_model(session.setup.schema)
    return reply([each for each in model if decided.covers(each["module"])])


@admin_only.get("/rights/open")
def list_open_rules(session: Steward) -> JSONResponse:
    return reply(admin.open_rules(session, session.setup.schema))


@admin_only.post("/rights/open/confirm")
def confirm_rules(session: Steward, body: Confirmed) -> JSONResponse:
    rules = [(rule.position, rule.entity) for rule in body.rules]
    return reply(admin.confirm_rules(session, session.setup.schema, rules))


@admin_only.get("/rights/log")
def get_rights_log(
    session: Steward, limit: Limit = None, before: str | None = None
) -> JSONResponse:
    return reply(admin.rights_log(session, limit, before))


@admin_only.get("/teams")
def list_teams(session: Admin) -> JSONResponse:
    return reply(admin.teams(session))


@admin_only.post("/teams")
def create_team(session: Admin, body: NewTeam) -> JSONResponse:
    return reply(admin.create_team(session, body.name, body.members), 201)


@admin_only.patch("/teams/{team_id}")
def change_team(session: Admin, team_id: str, body: TeamChange) -> JSONResponse:
    return reply(admin.change_team(session, team_id, body.name, body.members))


@admin_only.delete("/teams/{team_id}")
def delete_team(session: Admin, team_id: str) -> Response:
    admin.delete_team(session, team_id)
    return Response(status_code=204)


@admin_only.get("/connectors/{connector}/people")
def list_connector_people(session: Admin, connector: ConnectorName) -> JSONResponse:
    return reply(admin.connector_people(session, connector))


@admin_only.put("/connectors/{connector}/people")
def set_connector_people(
    session: Admin, connector: ConnectorName, body: ConnectorPeople
) -> JSONResponse:
    return reply(admin.set_connector_people(session, connector, body.people))


@admin_only.get("/modules")
def list_module_access(session: Steward) -> JSONResponse:
    return reply(admin.module_access(session, session.setup.schema))


@admin_only.put("/modules/{module}")
def set_module_access(session: Admin, module: ModuleName, body: ModuleOpeners) -> JSONResponse:
    return reply(admin.set_module_access(session, session.setup.schema, module, body.positions))


# The model is asked after the transaction has ended: an open one would run out while it thinks.
@admin_only.post("/proposals/person")
def propose_for_person(request: Request, body: Job) -> JSONResponse:
    runtime = request.app.state.runtime
    job = body.job.strip()
    with runtime.session(request.headers.get("x-pass", "")) as session:
        if not session.signed_in:
            raise Unauthenticated
        held = admin.positions(_admin(session), session.setup.schema)
    if not job:
        raise Invalid("Welche Aufgabe hat die Person?", field="job")
    return reply(proposals.propose(job, held, runtime.setup.schema))


@admin_only.get("/mail")
def list_mail(session: Admin, limit: Limit = None, before: str | None = None) -> JSONResponse:
    return reply(admin.sent_mail(session, limit, before))


@admin_only.get("/organization")
def get_profile(session: Admin) -> JSONResponse:
    return reply(organization.profile(session))


@admin_only.put("/organization")
def set_profile(session: Admin, body: Values) -> JSONResponse:
    return reply(organization.set_profile(session, body))


@admin_only.get("/settings")
def get_settings(session: Steward) -> JSONResponse:
    return reply(organization.module_settings(session))


@admin_only.put("/settings/{module}")
def set_settings(session: Steward, module: str, body: Values) -> JSONResponse:
    return reply(organization.set_module_settings(session, module, body))


# What a file setting uses now, through a link (docs/API.md, "Links"), to change and upload again.
@admin_only.get("/settings/{module}/{key}/file")
def setting_file(request: Request, session: Steward, module: str, key: str) -> FileResponse:
    folder = request.app.state.runtime.module_folder(module)
    name, kind, path = organization.setting_file(session, folder, module, key)
    return FileResponse(
        path, media_type=kind, filename=name, headers={"X-Content-Type-Options": "nosniff"}
    )


class DocumentPreview(BaseModel):
    record_id: str
    texts: dict[str, Any] = {}


# A document with its texts as typed, before they are saved, made like the module makes it for one
# record: run again when the template's PDF comes from core's converter; like a draft, it writes
# nothing outside.
@admin_only.post("/settings/{module}/{key}/preview")
def preview_document(
    request: Request, module: str, key: str, body: DocumentPreview
) -> JSONResponse:
    runtime, token = request.app.state.runtime, request.headers.get("x-pass", "")

    def step() -> dict[str, str]:
        with runtime.session(token) as session:
            if not session.signed_in:
                raise Unauthenticated
            _steward(session)
            return organization.document_preview(
                session,
                module,
                key,
                body.record_id,
                body.texts,
                lambda action, record: runtime.run_action(
                    session, module, action, record, {}, direct=True
                ),
            )

    held = trying.set(True)
    try:
        return reply(answering(runtime, token, step))
    finally:
        trying.reset(held)


@router.get("/api/organization")
def get_organization(session: Signed) -> JSONResponse:
    return reply(session.organization())


router.include_router(admin_only)
