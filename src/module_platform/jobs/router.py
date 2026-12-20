from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse

from module_platform.data.errors import NotFound
from module_platform.graph.knowledge import Ref
from module_platform.jobs import work
from module_platform.runtime.http import Signed, reply
from module_platform.settings import load_settings

router = APIRouter()


# Long work the person started (and admins: everyone's), newest first: about one record
# (`about=offers.offer:<id>`), of one module, `open` only what still runs.
@router.get("/api/jobs")
def list_jobs(
    session: Signed,
    about: str | None = None,
    module: str | None = None,
    open: bool = False,
    limit: Annotated[int | None, Query(ge=1)] = None,
) -> JSONResponse:
    most = load_settings().events.jobs_listed
    ref = Ref.parse(about) if about else None
    found = work.listed(
        session,
        about=(ref.entity, ref.id) if ref else None,
        module=module,
        open_only=open,
        limit=min(limit or most, most),
    )
    return reply(found)


@router.get("/api/jobs/{job_id}")
def get_job(session: Signed, job_id: str) -> JSONResponse:
    return reply(work.shown(session, _id(job_id)))


# „Abbrechen“: the work stops before its next step.
@router.post("/api/jobs/{job_id}/cancel")
def cancel_job(session: Signed, job_id: str) -> JSONResponse:
    return reply(work.cancel(session, _id(job_id)))


def _id(job_id: str) -> str:
    try:
        return str(UUID(job_id))
    except ValueError:
        raise NotFound from None
