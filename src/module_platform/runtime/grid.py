from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from itertools import pairwise
from typing import Any, Literal

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from module_platform.data.errors import NotFound
from module_platform.data.records import Records
from module_platform.data.session import Session
from module_platform.data.values import label
from module_platform.manifest.entities import entity_key
from module_platform.manifest.models import GridScreen, Manifest
from module_platform.runtime.http import Signed, admit, reply
from module_platform.runtime.meta import _grid, visible_fields
from module_platform.runtime.start import NOBODY_SAYS, _number

router = APIRouter()
GridPeriod = Literal["week", "month"]
WEEK = timedelta(days=7)


def first_day(period: GridPeriod, day: date) -> date:
    return day - timedelta(days=day.weekday()) if period == "week" else day.replace(day=1)


def next_day(period: GridPeriod, first: date) -> date:
    return first + WEEK if period == "week" else (first + timedelta(days=32)).replace(day=1)


# How many weeks a period holds for a limit per week: a month counts the weeks that begin in it.
def weeks(period: GridPeriod, first: date) -> int:
    if period == "week":
        return 1
    days = (next_day(period, first) - first).days
    return sum((first + timedelta(n)).weekday() == 0 for n in range(days))


# A grid screen's sums as the person may read them (row security decides which records count):
# from the period `start` falls in, `grid.weeks` or `grid.months` columns; one row per value of
# `rows`, each cell the value, how many records make it and, with a limit, the period's limit.
@router.get("/api/grid/{module}/{screen}")
def grid(
    request: Request,
    session: Signed,
    module: str,
    screen: str,
    period: GridPeriod | None = None,
    start: date | None = None,
) -> JSONResponse:
    admit(session, module)
    runtime = request.app.state.runtime
    manifest = runtime.registry.manifests.get(module)
    shown = manifest.screens.get(screen) if manifest else None
    if not isinstance(shown, GridScreen) or not _grid(
        manifest, shown.model_dump(), visible_fields(session, manifest)
    ):
        raise NotFound
    tunables = runtime.settings.grid
    kind = period or shown.period
    starts = [first_day(kind, start or session.today())]
    for _ in range(tunables.weeks if kind == "week" else tunables.months):
        starts.append(next_day(kind, starts[-1]))
    info = session.setup.schema.entity(f"{module}.{shown.entity}")
    value = shown.value.field
    metrics = [{"op": "count"}, *([{"op": "sum", "field": value}] if value else [])]
    records = Records(session, info)
    sums = [
        {
            row["group"]: row
            for row in records.aggregate(
                metrics,
                shown.rows,
                {shown.date: {"gte": first.isoformat(), "lt": after.isoformat()}},
                fixed=shown.where,
            )
        }
        for first, after in pairwise(starts)
    ]
    lines = _lines(session, manifest, shown, sums, tunables.rows)
    named = f"sum_{value}" if value else "count"

    def cell(found: dict[str, Any] | None, limit: Any, first: date) -> dict[str, Any]:
        return {
            "value": _number((found or {}).get(named) or 0),
            "count": (found or {}).get("count", 0),
            "limit": None if limit is None else _number(Decimal(limit) * weeks(kind, first)),
        }

    rows = [
        {
            "key": key,
            "title": title,
            "limit": _number(None if limit is None else Decimal(limit)),
            "cells": [
                cell(held.get(key), limit, first)
                for held, first in zip(sums, starts[:-1], strict=True)
            ],
        }
        for key, title, limit in lines
    ]
    return reply({"period": kind, "periods": starts[:-1], "rows": rows})


# The rows: a ref's records the person may read (also those without records in the periods), a
# choice's options, then every other value that has records (a person, a record not readable, none
# at all), each with its limit per week.
def _lines(
    session: Session,
    manifest: Manifest,
    screen: GridScreen,
    sums: list[dict[Any, dict[str, Any]]],
    most: int,
) -> list[tuple[Any, str, Any]]:
    spec = session.setup.schema.entity(f"{manifest.module}.{screen.entity}").fields[screen.rows]
    head, _, tail = screen.limit.partition(".") if isinstance(screen.limit, str) else ("", "", "")
    # one limit for every row, unless each row's record holds its own
    fixed = None if head else screen.limit
    if head == "settings":
        fixed = session.module_settings(manifest.module).get(tail)
    lines: list[tuple[Any, str, Any]] = []
    if spec.type == "choice":
        lines = [(option.value, option.label, fixed) for option in spec.options]
    if spec.type == "ref":
        target = session.setup.schema.entity(entity_key(manifest.module, spec.to or ""))
        found = (
            Records(session, target).every(sort="created_at", most=most)
            if session.access(target).read
            else []
        )
        lines = sorted(
            ((r["id"], r["_title"], r.get(tail) if head == screen.rows else fixed) for r in found),
            key=lambda line: line[1].casefold(),
        )
    known = {key for key, _, _ in lines}
    others = {
        key: row.get("title") or NOBODY_SAYS.format(label(screen.rows, spec))
        for held in sums
        for key, row in held.items()
        if key not in known
    }
    rest = sorted(others.items(), key=lambda item: (item[0] is None, item[1].casefold()))
    return lines + [(key, title, fixed) for key, title in rest]
