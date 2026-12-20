from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from psycopg import sql

from module_platform.data.query import Values
from module_platform.data.records import Record, Records
from module_platform.data.session import Session
from module_platform.data.values import display, figure_text, label
from module_platform.manifest.models import Hint, Manifest, Tile
from module_platform.runtime.meta import (
    Visible,
    _calendar,
    _first,
    _screens,
    readable,
    visible_fields,
)

# The start page's week: today and the six days after it.
WEEK_DAYS = 7
NOBODY_SAYS = "Ohne {}"


# Per module with a figure in its `start` block that the person opens: its figure and its hint,
# computed like dashboard tiles with the person's rights, all in one statement. A hint of zero
# says nothing and is left out. A module with widgets only is no station.
def stations(session: Session, manifests: Mapping[str, Manifest]) -> list[dict[str, Any]]:
    shown = {
        name: manifest
        for name, manifest in manifests.items()
        if manifest.start and manifest.start.figure and session.opens(name)
    }
    schema = session.setup.schema
    session.know_access(
        schema.entity(f"{name}.{entity}")
        for name, manifest in shown.items()
        for entity in manifest.entities
    )
    tiles = {
        (name, part): tile
        for name, manifest in shown.items()
        for part, tile in (("figure", manifest.start.figure), ("hint", manifest.start.hint))
        if tile
    }
    visible = {name: visible_fields(session, manifest) for name, manifest in shown.items()}
    values = Values()
    asked = {
        key: statement
        for key, tile in tiles.items()
        if (statement := _asked(session, key[0], tile, visible[key[0]], values)) is not None
    }
    counted = _counted(session, asked, values)
    told = {key: _told(session, key[0], tiles[key], value) for key, value in counted.items()}
    found = []
    for name in shown:
        hint, said = tiles.get((name, "hint")), told.get((name, "hint"))
        found.append(
            {
                "module": name,
                "figure": told.get((name, "figure")),
                "hint": _hint(hint, said) if hint and said and said["value"] else None,
            }
        )
    return found


def _hint(hint: Hint, said: dict[str, Any]) -> dict[str, Any]:
    return said | {"attention": hint.attention and said["value"] > 0}


# The statement that counts a tile as the dashboard's tile does; None for someone who may read
# none of the records it counts or not every field it counts by.
def _asked(
    session: Session, module: str, tile: Tile, visible: Visible, values: Values
) -> sql.Composable | None:
    info = session.setup.schema.entity(f"{module}.{tile.entity}")
    if not readable(tile.model_dump(), visible) or not session.access(info).read:
        return None
    metric = {"op": tile.metric, **({"field": tile.field} if tile.field else {})}
    return Records(session, info).figure(metric, tile.where, values)


# Each statement's value, asked in one round trip.
def _counted[K](
    session: Session, asked: Mapping[K, sql.Composable], values: Values
) -> dict[K, Any]:
    if not asked:
        return {}
    columns = sql.SQL(", ").join(
        sql.SQL("({}) AS {}").format(statement, sql.Identifier(str(n)))
        for n, statement in enumerate(asked.values())
    )
    row = session.execute(sql.SQL("SELECT {}").format(columns), values).fetchone()
    return dict(zip(asked, row.values(), strict=True))


def _told(session: Session, module: str, tile: Tile, value: Any) -> dict[str, Any]:
    if value is None and tile.metric in ("count", "sum"):
        value = 0
    info = session.setup.schema.entity(f"{module}.{tile.entity}")
    kind = info.fields[tile.field].type if tile.field else "int"
    return {"value": _number(value), "text": figure_text(kind, value), "label": tile.label}


def _number(value: Decimal | int | None) -> int | float | None:
    if value is None or isinstance(value, int):
        return value
    return int(value) if value == value.to_integral_value() else float(value)


# The module's first calendar as the week from today: what starts in it first, then what began
# before and still runs, at most `rows` rows (one per record, or with `group_by` one per value),
# and how many records of the week are not shown. None without a calendar; without rows for
# someone who may read none of its records.
# A bar's `path` opens its record where the person may see one.
def week(session: Session, manifest: Manifest, rows: int) -> dict[str, Any] | None:
    found = next(((n, s) for n, s in manifest.screens.items() if s.kind == "calendar"), None)
    visible = visible_fields(session, manifest)
    shown = found and _calendar(manifest, found[1].model_dump(), visible)
    if not shown:
        return None
    name, screen = found
    opened = _first(_screens(manifest, visible), "record", screen.entity)
    info = session.setup.schema.entity(f"{manifest.module}.{screen.entity}")
    zone, today = session.setup.zone, session.today()
    days = [today + timedelta(days=n) for n in range(WEEK_DAYS)]

    # a day as a date field compares it, or its first moment for a datetime field
    def moment(field: str, day: date) -> str:
        datetimes = info.fields[field].type == "datetime"
        return (datetime.combine(day, time(), zone) if datetimes else day).isoformat()

    after = days[-1] + timedelta(days=1)
    windows = [
        {screen.start: {"gte": moment(screen.start, today), "lt": moment(screen.start, after)}}
    ]
    if screen.end:
        windows.append(
            {
                screen.start: {"lt": moment(screen.start, today)},
                screen.end: {"gte": moment(screen.end, today)},
            }
        )
    records = Records(session, info)
    limit = session.setup.tunables.max_limit
    dated = [
        record
        for where in windows
        for record in records.list(where, sort=screen.start, limit=limit, fixed=screen.where)
    ]
    total = sum(records.count(where, fixed=screen.where) for where in windows)

    def day(record: Record, field: str | None) -> date:
        value = record[field] if field and record[field] else record[screen.start]
        return value.astimezone(zone).date() if isinstance(value, datetime) else value

    def bar(record: Record) -> dict[str, Any]:
        return {
            "label": record["_title"],
            "start": day(record, screen.start),
            "end": max(day(record, screen.end), day(record, screen.start)),
            "record": record["id"],
            "path": f"/m/{manifest.module}/{opened}/{record['id']}" if opened else None,
            "tone": record[shown["color_by"]] if shown["color_by"] else None,
        }

    def rank(record: Record) -> tuple[bool, date, str]:
        begins = day(record, screen.start)
        return begins < today, begins, record["_title"]

    ordered = sorted(dated, key=rank)
    lines = _lines(ordered, shown["group_by"], info.fields, zone)[:rows]
    return {
        "module": manifest.module,
        "title": shown["title"],
        "path": f"/m/{manifest.module}/{name}",
        "days": days,
        "rows": [{"label": line, "bars": [bar(record) for record in held]} for line, held in lines],
        "more": total - sum(len(held) for _, held in lines),
    }


# Rows in the order of their first record: one per record, or one per value of `group_by`.
def _lines(
    ordered: Sequence[Record], group_by: str | None, fields: Mapping[str, Any], zone: ZoneInfo
) -> list[tuple[str, list[Record]]]:
    if not group_by:
        return [(record["_title"], [record]) for record in ordered]
    spec = fields[group_by]
    groups: dict[Any, tuple[str, list[Record]]] = {}
    for record in ordered:
        linked = record["_refs"].get(group_by)
        named = linked["title"] if linked else display(spec, record[group_by], zone)
        line = groups.setdefault(
            record[group_by], (named or NOBODY_SAYS.format(label(group_by, spec)), [])
        )
        line[1].append(record)
    return list(groups.values())
