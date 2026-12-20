from __future__ import annotations

import json
import re
from html import escape
from pathlib import Path
from typing import Annotated, Any

import yaml
from fastapi import APIRouter, Body, Query, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response
from starlette.concurrency import run_in_threadpool

from module_platform import sdk
from module_platform.connectors.registry import connectors_in_use
from module_platform.data.errors import (
    DataError,
    Forbidden,
    Invalid,
    ModuleMistake,
    NotFound,
    Unauthenticated,
    Unavailable,
)
from module_platform.data.people import people
from module_platform.data.records import Records, related
from module_platform.data.session import Session
from module_platform.data.values import to_json
from module_platform.manifest.models import IDENTIFIER
from module_platform.runtime import actions, start
from module_platform.runtime.http import Signed, admit, log, reply
from module_platform.runtime.meta import list_screen, meta
from module_platform.runtime.outside import answering
from module_platform.runtime.package_set import BUNDLES
from module_platform.runtime.state import Runtime

router = APIRouter()
Fields = Annotated[dict[str, Any], Body()]
# Whatever a module route answers runs without scripts and apart from the platform's own pages:
# a page, an image, JSON. Of its own headers a route sets only these.
_PAGE_HEADERS = {"Content-Security-Policy": "sandbox allow-forms; default-src 'none'; "
                 "style-src 'unsafe-inline'; img-src 'self' data:",
                 "X-Content-Type-Options": "nosniff"}  # fmt: skip
_ROUTE_HEADERS = frozenset({"location", "content-disposition", "cache-control"})
_PAGE = "<!doctype html><meta charset=utf-8><title>inferdopt</title>"
_FORMS = ("application/x-www-form-urlencoded", "multipart/form-data")
_SECRET_HEADERS = frozenset({"x-pass", "cookie", "authorization"})
IDENTIFIER_PATTERN = re.compile(IDENTIFIER)


def _runtime(request: Request) -> Runtime:
    return request.app.state.runtime


def _records(request: Request, session: Session, module: str, entity: str) -> Records:
    loaded = _runtime(request).registry.modules.get(module)
    if loaded and loaded.state != "ok":
        raise Unavailable
    moving = request.headers.get("x-move") == "1"
    if moving and (not session.admin or session.viewer):
        raise Forbidden("Daten übernehmen dürfen nur Admins in ihrer eigenen Ansicht.")
    schema = session.setup.schema
    info = schema.entity(f"{module}.{entity}")
    # with the rights on what its references point at, which name the records it shows
    session.know_access([info, *schema.linked(info)])
    return Records(session, info, moving=moving)


# The filter a list screen always applies; the person's own filter comes on top.
def _fixed(session: Session, module: str, entity: str, screen: str | None) -> dict[str, Any]:
    found = list_screen(session.setup.schema.manifests[module], screen) if screen else None
    if screen and (found is None or found.entity != entity):
        raise Invalid(f"Die Ansicht „{screen}“ gibt es für diese Liste nicht.")
    return dict(found.where) if found else {}


def _json(text: str | None, what: str) -> Any:
    try:
        return json.loads(text) if text else None
    except ValueError:
        raise Invalid(f"„{what}“ ist nicht richtig aufgebaut.") from None


# Kubernetes asks with `ready`: a pod takes requests only once every module loaded.
@router.get("/healthz")
def healthz(request: Request, ready: bool = False) -> JSONResponse:
    runtime = _runtime(request)
    with runtime.session(runtime.config.system_pass) as session:
        healthy = session.system
    body = {
        "status": "ok" if healthy else "system pass refused",
        "organization": runtime.config.organization,
        "slot": {"name": runtime.config.slot, "role": runtime.config.slot_role},
        "package": runtime.registry.package,
        "modules": runtime.registry.states,
    }
    loaded = all(state["state"] == "ok" for state in runtime.registry.states.values())
    return JSONResponse(body, 200 if healthy and (loaded or not ready) else 503)


@router.get("/api/meta")
def get_meta(request: Request, session: Signed) -> JSONResponse:
    return reply(meta(_runtime(request), session))


EXAMPLES_FILE = "examples.json"


# A module nobody has put records in yet shows examples instead of empty pages: its manifest as
# written and the rows the workshop drew it with, from which the shell grows a believable set
# (shell live/store.ts). A module without examples gets rows made up from its fields alone.
@router.get("/api/preview/{module}")
def get_preview(request: Request, session: Signed, module: str) -> JSONResponse:
    runtime = _runtime(request)
    loaded = runtime.registry.modules.get(module)
    if loaded is None or loaded.state != "ok":
        raise NotFound("Diese Adresse gibt es nicht.")
    folder = Path(runtime.config.package) / "modules" / module
    drawn = folder / EXAMPLES_FILE
    examples = json.loads(drawn.read_text(encoding="utf-8")) if drawn.is_file() else {}
    manifest = yaml.safe_load((folder / "module.yaml").read_text(encoding="utf-8"))
    return reply({"manifest": manifest, "examples": examples})


# The platform's start page: each module's figure and hint, and with `week` the first calendar
# of that module from today, all as this person sees it.
@router.get("/api/start")
def get_start(
    request: Request,
    session: Signed,
    week: str | None = None,
    rows: Annotated[int | None, Query(ge=1)] = None,
) -> JSONResponse:
    loaded = _runtime(request).registry.modules.values()
    manifests = {m.name: m.manifest for m in loaded if m.state == "ok" and m.manifest}
    shown = rows or session.setup.tunables.week_rows
    session.know_access(session.setup.schema.entities.values())
    calendar = start.week(session, manifests[week], shown) if week in manifests else None
    return reply({"stations": start.stations(session, manifests), "week": calendar})


@router.get("/api/data/{module}/{entity}")
def list_records(
    request: Request,
    session: Signed,
    module: str,
    entity: str,
    q: str | None = None,
    where: str | None = None,
    sort: str = "-created_at",
    limit: Annotated[int | None, Query(ge=0)] = None,
    offset: Annotated[int, Query(ge=0)] = 0,
    expand: str = "",
    screen: str | None = None,
) -> JSONResponse:
    records = _records(request, session, module, entity)
    fixed, own = _fixed(session, module, entity, screen), _json(where, "where")
    expanded = [name for name in expand.split(",") if name]
    items, total = records.page(own, q, sort, limit, offset, expanded, fixed)
    return reply({"items": items, "total": total})


@router.post("/api/data/{module}/{entity}/aggregate")
def aggregate_records(
    request: Request, session: Signed, module: str, entity: str, body: Fields
) -> JSONResponse:
    records = _records(request, session, module, entity)
    metrics = body.get("metrics")
    if not isinstance(metrics, list) or not all(isinstance(metric, dict) for metric in metrics):
        raise Invalid("Es fehlt, was gezählt oder gerechnet werden soll.")
    grouped = (body.get("group_by"), body.get("where"), body.get("period"))
    ranges = bool(body.get("ranges"))
    shaped = {"sort": body.get("sort"), "limit": body.get("limit"), "ranges": ranges}
    return reply({"rows": records.aggregate(metrics, *grouped, **shaped)})


@router.post("/api/data/{module}/{entity}")
def create_record(
    request: Request, session: Signed, module: str, entity: str, body: Fields
) -> JSONResponse:
    return reply(_records(request, session, module, entity).create(body), 201)


# One record per week or month of a snapped date field (`snap`), all made or none.
@router.post("/api/data/{module}/{entity}/series")
def create_series(
    request: Request, session: Signed, module: str, entity: str, body: Fields
) -> JSONResponse:
    records = _records(request, session, module, entity)
    values, field, until = body.get("values") or {}, body.get("field", ""), body.get("until")
    return reply({"items": records.create_series(values, field, until)}, 201)


@router.post("/api/data/{module}/{entity}/preview")
def preview_record(
    request: Request, session: Signed, module: str, entity: str, body: Fields
) -> JSONResponse:
    records = _records(request, session, module, entity)
    return reply(records.preview(body.get("values") or {}, body.get("id")))


@router.get("/api/data/{module}/{entity}/{record_id}")
def get_record(
    request: Request, session: Signed, module: str, entity: str, record_id: str, expand: str = ""
) -> JSONResponse:
    expanded = [name for name in expand.split(",") if name]
    return reply(_records(request, session, module, entity).get(record_id, expanded))


@router.patch("/api/data/{module}/{entity}/{record_id}")
def update_record(
    request: Request, session: Signed, module: str, entity: str, record_id: str, body: Fields
) -> JSONResponse:
    return reply(_records(request, session, module, entity).update(record_id, body))


@router.delete("/api/data/{module}/{entity}/{record_id}")
def delete_record(
    request: Request, session: Signed, module: str, entity: str, record_id: str
) -> Response:
    _records(request, session, module, entity).delete(record_id)
    return Response(status_code=204)


# One transaction like every request, run again when the action's code asks the model. An
# action declared `long` goes on in the job process with the pass core sent for it.
@router.post("/api/actions/{module}/{action}")
def run_action(request: Request, module: str, action: str, body: Fields) -> JSONResponse:
    runtime, token = _runtime(request), request.headers.get("x-pass", "")
    job_pass = request.headers.get("x-job-pass") or None

    def step() -> dict[str, Any]:
        with runtime.session(token) as session:
            if not session.signed_in:
                raise Unauthenticated
            admit(session, module)
            record_id, params = body.get("record_id"), body.get("params")
            return runtime.run_action(
                session, module, action, record_id, params, direct=True, job_pass=job_pass
            )

    return reply(answering(runtime, token, step))


@router.post("/api/actions/{module}/{action}/preview")
def preview_action(request: Request, module: str, action: str, body: Fields) -> JSONResponse:
    runtime, token = _runtime(request), request.headers.get("x-pass", "")

    def step() -> dict[str, Any]:
        with runtime.session(token) as session:
            if not session.signed_in:
                raise Unauthenticated
            admit(session, module)
            return actions.preview(
                runtime, session, module, action, body.get("record_id"), body.get("params")
            )

    return reply(answering(runtime, token, step))


@router.get("/api/records/{module}/{entity}/{record_id}/related")
def related_records(
    request: Request, session: Signed, module: str, entity: str, record_id: str
) -> JSONResponse:
    _records(request, session, module, entity)
    return reply(related(session, session.setup.schema.entity(f"{module}.{entity}"), record_id))


@router.get("/api/people")
def list_people(
    session: Signed,
    q: str = "",
    limit: Annotated[int | None, Query(ge=0)] = None,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> JSONResponse:
    return reply(people(session, q, limit, offset))


@router.get("/api/connectors")
def connectors(request: Request, session: Signed) -> JSONResponse:
    runtime = _runtime(request)
    return reply(connectors_in_use(runtime.registry.manifests, runtime.connectors))


# A module's own screens as the platform built them into the package set (docs/SCREENS.md), for
# people who are signed in: code, no data; what the screens read goes through this API.
# An address that names the package set it was built from answers the same for as long as that
# package set lives, so the browser keeps it and a module opened again draws without asking.
@router.get("/api/ui/{module}")
def module_screens(
    request: Request, _signed: Signed, module: str, package: str | None = None
) -> Response:
    runtime = _runtime(request)
    bundle = runtime.config.package / BUNDLES / f"{module}.js"
    if not IDENTIFIER_PATTERN.fullmatch(module) or not bundle.is_file():
        raise NotFound("Diese Adresse gibt es nicht.")
    kept = package == runtime.registry.package
    caching = "private, max-age=31536000, immutable" if kept else "no-cache"
    return Response(bundle.read_bytes(), 200, {"Cache-Control": caching}, "text/javascript")


_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"]


@router.api_route("/api/m/{module}/{path:path}", methods=_METHODS)
async def signed_in_module_route(request: Request, module: str, path: str) -> Response:
    return await _module_route(request, module, path, public=False)


@router.api_route("/public/{module}/{path:path}", methods=_METHODS)
async def public_module_route(request: Request, module: str, path: str) -> Response:
    return await _module_route(request, module, path, public=True)


async def _module_route(request: Request, module: str, path: str, *, public: bool) -> Response:
    runtime = _runtime(request)
    # a module's own route may write, even on GET: only what the person opens runs it
    if request.headers.get("x-purpose") == "prefetch":
        refused = Invalid("Eigene Routen von Modulen werden nicht vorausgeladen.")
        return JSONResponse(refused.body(), 400)
    body = await request.body()
    if len(body) > runtime.settings.runtime.max_body_bytes:
        return JSONResponse(Invalid("Das ist zu groß zum Hochladen.").body(), 413)
    is_form = request.headers.get("content-type", "").startswith(_FORMS)
    form = await request.form() if is_form else {}
    asked = sdk.Request(
        method=request.method,
        path=f"/{path}",
        query=dict(request.query_params),
        headers={k: v for k, v in request.headers.items() if k not in _SECRET_HEADERS},
        body=body,
        fields={key: value for key, value in form.items() if isinstance(value, str)},
    )
    token = "" if public else request.headers.get("x-pass", "")
    try:
        return await run_in_threadpool(_serve, runtime, module, public, asked, token)
    except Exception as error:
        # someone who followed a link in a mail reads a sentence, not JSON
        if not public or "text/html" not in request.headers.get("accept", ""):
            raise
        if not isinstance(error, DataError):
            log.error("unhandled error on %s %s", request.method, request.url.path, exc_info=error)
            error = DataError()
        page = f"{_PAGE}<p>{escape(error.message)}</p>"
        return HTMLResponse(page, error.status, _PAGE_HEADERS)


def _serve(runtime: Runtime, module: str, public: bool, asked: sdk.Request, token: str) -> Response:
    loaded = runtime.registry.modules.get(module)
    if loaded is None:
        raise NotFound("Diese Adresse gibt es nicht.")
    if loaded.state != "ok":
        raise Unavailable
    matches = (
        (route, found)
        for route in loaded.routes
        if route.public == public
        and route.method == asked.method
        and (found := route.pattern.fullmatch(asked.path))
    )
    route, found = next(matches, (None, None))
    if route is None:
        raise NotFound("Diese Adresse gibt es nicht.")

    def step() -> Response:
        with runtime.session(token) as session:
            if not public and not session.signed_in:
                raise Unauthenticated
            if not public:
                admit(session, module)
            answer = route.handler(runtime.context(session, module), asked, **found.groupdict())
            return _response(answer)

    return answering(runtime, token or runtime.config.system_pass, step)


def _response(answer: Any) -> Response:
    if answer is None:
        return Response(status_code=204, headers=_PAGE_HEADERS)
    if isinstance(answer, str):
        answer = sdk.Response.html(answer)
    if not isinstance(answer, sdk.Response):
        answer = sdk.Response.json(answer)
    refused = sorted(name for name in answer.headers if name.lower() not in _ROUTE_HEADERS)
    if refused:
        raise ModuleMistake(
            f"A module route sets only the headers {', '.join(sorted(_ROUTE_HEADERS))}; "
            f"leave out {', '.join(refused)}."
        )
    headers = answer.headers | _PAGE_HEADERS
    if answer.media == "application/json":
        return JSONResponse(to_json(answer.content), answer.status, headers)
    return Response(answer.content, answer.status, headers, answer.media)
