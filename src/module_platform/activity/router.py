from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from module_platform.activity import timeline
from module_platform.activity.ocel import export_ocel
from module_platform.activity.recorder import record_client
from module_platform.rights.api import Admin
from module_platform.runtime.http import Signed, reply

router = APIRouter()


class StepObject(BaseModel):
    entity: str
    id: str
    role: Literal["subject", "parent", "reference", "result"] = "subject"


class ClientStep(BaseModel):
    type: str
    time: datetime | None = None
    module: str | None = None
    screen: str | None = None
    objects: list[StepObject] = []
    attrs: dict[str, Any] = {}


class ClientSteps(BaseModel):
    session: str | None = None
    events: list[ClientStep]


@router.post("/api/activity")
def report_steps(session: Signed, steps: ClientSteps) -> Response:
    record_client(session, steps.session, [step.model_dump() for step in steps.events])
    return Response(status_code=204)


@router.get("/api/records/{module}/{entity}/{record_id}/timeline")
def record_timeline(session: Signed, module: str, entity: str, record_id: str) -> JSONResponse:
    info = session.setup.schema.entity(f"{module}.{entity}")
    return reply(timeline.timeline(session, info, record_id))


# What happened lately in what the person may see (the platform's chat reads it for them).
@router.get("/api/activity/recent")
def recent_activity(
    session: Signed, limit: Annotated[int | None, Query(ge=1)] = None
) -> JSONResponse:
    return reply(timeline.recent(session, limit))


@router.get("/api/admin/activity")
def admin_activity(
    session: Admin,
    person: str | None = None,
    type: str | None = None,
    module: str | None = None,
    before: str | None = None,
    limit: Annotated[int | None, Query(ge=1)] = None,
    quiet: bool = False,
) -> JSONResponse:
    listed = timeline.log(
        session, person=person, kind=type, module=module, before=before, limit=limit, quiet=quiet
    )
    return reply(listed)


@router.get("/api/admin/activity/ocel")
def admin_activity_ocel(session: Admin, since: datetime, until: datetime) -> JSONResponse:
    return reply(export_ocel(session, since, until))
