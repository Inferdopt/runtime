from __future__ import annotations

import json
from typing import Annotated, Any
from urllib.parse import quote

from fastapi import APIRouter, Body, Request
from fastapi.responses import JSONResponse, Response

from module_platform.data.errors import Invalid, Unavailable
from module_platform.data.session import Session
from module_platform.exchange import exports, imports
from module_platform.runtime.http import Signed, admit, reply
from module_platform.runtime.meta import list_screen

# Registered before the data routes (runtime/app.py), whose `/api/data/{module}/{entity}/{id}`
# would take `export` for an id.
router = APIRouter()
Fields = Annotated[dict[str, Any], Body()]


def _module(request: Request, module: str) -> None:
    loaded = request.app.state.runtime.registry.modules.get(module)
    if loaded and loaded.state != "ok":
        raise Unavailable


def _filters(session: Session, module: str, entity: str, screen: str | None) -> dict[str, Any]:
    found = list_screen(session.setup.schema.manifests[module], screen) if screen else None
    if screen and (found is None or found.entity != entity):
        raise Invalid(f"Die Ansicht „{screen}“ gibt es für diese Liste nicht.")
    return {"fixed": dict(found.where), "columns": found.columns} if found else {}


def _where(text: str | None) -> Any:
    try:
        return json.loads(text) if text else None
    except ValueError:
        raise Invalid("„where“ ist nicht richtig aufgebaut.") from None


def _file(made: exports.Made) -> Response:
    plain = made.name.encode("ascii", "ignore").decode().replace('"', "") or "Export"
    disposition = f"attachment; filename=\"{plain}\"; filename*=UTF-8''{quote(made.name)}"
    headers = {"Content-Disposition": disposition, "X-Content-Type-Options": "nosniff"}
    return Response(made.content, 200, headers, made.mime)


# The list as the person sees it, as a file: `format` csv or xlsx, with the list screen's own
# filter (`screen`) and the person's (`q`, `where`, `sort`).
@router.get("/api/data/{module}/{entity}/export")
def export_list(
    request: Request,
    session: Signed,
    module: str,
    entity: str,
    format: str = "xlsx",
    screen: str | None = None,
    q: str | None = None,
    where: str | None = None,
    sort: str = "-created_at",
) -> Response:
    _module(request, module)
    shown = (
        _filters(session, module, entity, screen)
        if module in session.setup.schema.manifests
        else {}
    )
    made = exports.list_file(
        session, module, entity, format, where=_where(where), q=q, sort=sort, **shown
    )
    return _file(made)


# A file in a layout the module declares (`exports:`): for a record (`record`), or for the list
# as filtered.
@router.get("/api/exports/{module}/{name}")
def export_layout(
    request: Request,
    session: Signed,
    module: str,
    name: str,
    record: str | None = None,
    screen: str | None = None,
    q: str | None = None,
    where: str | None = None,
) -> Response:
    _module(request, module)
    admit(session, module)
    layout = session.setup.schema.manifests.get(module)
    entity = layout.exports[name].entity if layout and name in layout.exports else ""
    shown = _filters(session, module, entity, screen) if entity else {}
    made = exports.layout_file(
        session, module, name, record_id=record, where=_where(where), q=q, fixed=shown.get("fixed")
    )
    return _file(made)


# What importing an uploaded file (`file`, its id) would do: the columns, the fields they fill
# (`mapping` as sent, else as suggested) and the rows tried as the person.
@router.post("/api/imports/{module}/{entity}/preview")
def import_preview(
    request: Request, session: Signed, module: str, entity: str, body: Fields
) -> JSONResponse:
    _module(request, module)
    found = imports.preview(
        session, module, entity, body.get("file"), body.get("mapping"), **_chosen(body)
    )
    return reply(found)


# What else a person chose for an import: a workbook's sheet, the key its rows are found again
# by (field names), or rows instead of a file (a connection's first reading).
def _chosen(body: dict[str, Any]) -> dict[str, Any]:
    sheet = body.get("sheet")
    return {
        "sheet": sheet if isinstance(sheet, str) and sheet else None,
        "key": body.get("key"),
        "rows": body.get("rows"),
    }


# Imports the file with the mapping the person confirmed: long work of the job process.
@router.post("/api/imports/{module}/{entity}")
def import_file(
    request: Request, session: Signed, module: str, entity: str, body: Fields
) -> JSONResponse:
    _module(request, module)
    job_pass = request.headers.get("x-job-pass") or None
    job = imports.start(
        session, module, entity, body.get("file"), body.get("mapping"), job_pass, **_chosen(body)
    )
    return reply(job, 201)


# Takes a finished import back as a whole: what it made goes, what it changed gets its values back.
@router.post("/api/jobs/{job_id}/undo")
def import_undo(session: Signed, job_id: str) -> JSONResponse:
    return reply(imports.undo(session, job_id))
