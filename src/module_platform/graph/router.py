from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Body, Query
from fastapi.responses import JSONResponse

from module_platform.data.errors import Invalid
from module_platform.graph import tools
from module_platform.rights.api import Admin
from module_platform.runtime.http import Signed, reply

router = APIRouter(prefix="/api/graph")


def _kinds(kinds: str) -> list[str]:
    return [kind for kind in kinds.split(",") if kind]


@router.get("/search")
def search(
    session: Signed, q: str, kinds: str = "", limit: Annotated[int | None, Query(ge=1)] = None
) -> JSONResponse:
    return reply(tools.search(session, q, _kinds(kinds), limit))


@router.get("/describe")
def describe(session: Signed, id: str) -> JSONResponse:
    return reply(tools.describe(session, id))


@router.get("/neighbours")
def neighbours(session: Signed, id: str, kinds: str = "", depth: int = 1) -> JSONResponse:
    return reply(tools.neighbours(session, id, _kinds(kinds), depth))


@router.get("/path")
def path(session: Signed, start: Annotated[str, Query(alias="from")], to: str) -> JSONResponse:
    return reply(tools.path(session, start, to))


@router.get("/impact")
def impact(session: Signed, id: str) -> JSONResponse:
    return reply(tools.impact(session, id))


@router.get("/map")
def structure_map(session: Signed) -> JSONResponse:
    return reply(tools.map(session))


@router.patch("/nodes/{node_id}")
def curate(session: Admin, node_id: str, body: Annotated[dict[str, Any], Body()]) -> JSONResponse:
    curated = body.get("curated")
    if not isinstance(curated, dict):
        raise Invalid("Es fehlt, was zu dem Modul gehört (curated).")
    return reply(tools.curate(session, node_id, curated))
