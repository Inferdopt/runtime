from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from psycopg import sql

from module_platform.data.query import Values
from module_platform.data.records import TITLE_DEPTH, titles
from module_platform.data.schema import EntityInfo
from module_platform.data.session import Session

_VISIBLE = sql.SQL("graph.visible_node")
_COVERED = """(n.layer <> 'structure' or (
            (n.props ->> 'module' is null or n.props ->> 'module' = any({modules}))
            and (n.props ->> 'entity' is null or n.props ->> 'entity' = any({entities}))
            and n.id <> all({hidden})))"""
_NARROWED = """(
    select n.* from graph.visible_node n
    where {covered}
      and (not exists (select 1 from graph.bound b where b.node = n.id)
           or exists (select 1 from graph.bound b where b.node = n.id and ({records})))
)"""
# The structure is never bound to records: asking each record table's row security about it
# would only make the query slow to plan (a third of a second for a person in the map).
_STRUCTURE = """(select n.* from graph.visible_node n where n.layer = 'structure' and {covered})"""
_RECORD = "(b.entity = {} and exists (select 1 from {} r where r.id = b.record))"


# The nodes this person may read, as something to select `from`. The audience is checked by the
# view. On top, for everyone but admins and the system: of the structure only the modules,
# entities and fields the person's rights cover, and of the knowledge that belongs to records
# only what belongs to a record the person may see. Row security on the record's own table
# answers that inside the same query.
def nodes(session: Session, values: Values) -> sql.Composable:
    if session.admin or session.system:
        return _VISIBLE
    readable = _readable(session)
    records = [
        sql.SQL(_RECORD).format(values.add(key), info.table) for key, info in readable.items()
    ]
    return sql.SQL(_NARROWED).format(
        covered=_covered(session, readable, values),
        records=sql.SQL(" or ").join(records) if records else sql.SQL("false"),
    )


# The structure nodes this person may read (the modules, entities and fields their rights cover).
def structure(session: Session, values: Values) -> sql.Composable:
    if session.admin or session.system:
        return sql.SQL("(select n.* from graph.visible_node n where n.layer = 'structure')")
    return sql.SQL(_STRUCTURE).format(covered=_covered(session, _readable(session), values))


def _readable(session: Session) -> dict[str, Any]:
    return {
        key: info
        for key, info in session.setup.schema.entities.items()
        if session.access(info).read
    }


def _covered(session: Session, readable: Mapping[str, Any], values: Values) -> sql.Composable:
    hidden = [
        f"field:{key}.{name}"
        for key, info in readable.items()
        for name in session.access(info).hidden
    ]
    return sql.SQL(_COVERED).format(
        modules=values.add(sorted({info.module for info in readable.values()})),
        entities=values.add(list(readable)),
        hidden=values.add(hidden),
    )


def visible(session: Session, ids: Iterable[str]) -> set[str]:
    values = Values()
    statement = sql.SQL("select n.id from {} n where n.id = any({})").format(
        nodes(session, values), values.add(list(ids))
    )
    return {row["id"] for row in session.execute(statement, values)}


# A record's node as this person may read it: labelled with the title the data layer gives
# them, and with its stored words only when nothing in them is veiled from them.
def seen(session: Session, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if session.admin or session.system:
        return rows
    wanted: dict[str, list[str]] = {}
    for row in rows:
        if _entity(row):
            wanted.setdefault(_entity(row), []).append(row["props"]["record"])
    found = {key: titles(session, key, ids) for key, ids in wanted.items()}
    hidden = veiled(session)
    return [
        row
        | {"label": found[_entity(row)].get(row["props"]["record"], row["label"])}
        | ({"text": ""} if "text" in row and _entity(row) in hidden else {})
        if _entity(row)
        else row
        for row in rows
    ]


# The entities whose records' words (graph/knowledge.py: their text fields, the titles of what
# they link to and of what belongs to them) hold something this person may not read: a field
# hidden from them, or the title of a record they may not see. Such records are found by their
# title and read through the data layer, never by the words the graph keeps.
def veiled(session: Session) -> frozenset[str]:
    if session.admin or session.system:
        return frozenset()
    entities = session.setup.schema.entities

    def links(info: EntityInfo, names: Iterable[str]) -> list[str]:
        return [
            spec.to
            for name in names
            if (spec := info.fields.get(name)) and spec.type == "ref" and name != info.spec.parent
        ]

    def readable(key: str, depth: int = TITLE_DEPTH) -> bool:
        info = entities.get(key)
        if info is None:
            return True
        held = session.access(info)
        return (
            held.whole
            and not held.hidden & set(info.title_fields)
            and (depth <= 1 or all(readable(t, depth - 1) for t in links(info, info.title_fields)))
        )

    def open_words(info: EntityInfo) -> bool:
        told = [name for name, spec in info.fields.items() if not spec.sensitivity]
        parts = [
            p for p in entities.values() if (p.module, p.spec.parent) == (info.module, info.name)
        ]
        linked = [*links(info, told), *(t for p in parts for t in links(p, p.title_fields))]
        return not session.access(info).hidden and all(map(readable, linked))

    return frozenset(
        key
        for key, info in entities.items()
        if not info.spec.parent and session.access(info).read and not open_words(info)
    )


def _entity(row: Mapping[str, Any]) -> str:
    return row["props"].get("entity", "") if row["kind"] == "record" else ""


# Titles of the records named by rows with `entity` and `id`, for those the person may see.
def record_titles(
    session: Session, rows: Sequence[Mapping[str, Any]]
) -> dict[tuple[str, str], str]:
    ids: dict[str, list[str]] = {}
    for row in rows:
        ids.setdefault(row["entity"], []).append(row["id"])
    return {
        (entity, record): title
        for entity, records in ids.items()
        if entity in session.setup.schema.entities
        for record, title in titles(session, entity, records).items()
    }
