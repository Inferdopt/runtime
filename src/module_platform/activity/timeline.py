from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from psycopg import sql

from module_platform.activity.recorder import FILE
from module_platform.activity.types import ASKED, COMPARISONS, TYPES, WORDS
from module_platform.data.errors import Invalid, NotFound
from module_platform.data.query import ID_TYPES, Values
from module_platform.data.records import titles
from module_platform.data.schema import PLATFORM_TARGETS, EntityInfo, Schema
from module_platform.data.session import Session
from module_platform.data.values import display, label, parse
from module_platform.graph import access
from module_platform.graph.knowledge import Ref
from module_platform.graph.structure import shown_fields
from module_platform.manifest.entities import entity_key
from module_platform.manifest.models import FieldSpec
from module_platform.settings import load_settings

NOBODY = "Die Plattform"
_EVENTS = """
select e.id::text, e.time, e.seq, e.type, e.person::text, p.name as person_name, e.module,
       e.entity, e.screen, e.source, e.status, e.attrs,
       coalesce((
           select jsonb_agg(
               jsonb_build_object('entity', o.object_type, 'id', o.object_id, 'role', o.role)
               order by o.role desc, o.object_type, o.object_id)
           from activity.event_object o where o.event_id = e.id
       ), '[]') as objects
from activity.event e left join platform.person p on p.id = e.person
where {wanted} order by e.time desc, e.seq desc limit {limit}
"""
_ABOUT = """e.type = any({types}) and e.id in (
    select event_id from activity.event_object where object_type = {entity} and object_id = {record}
)"""
_MAILS = """
select m.id::text, m.created_at as time, 0 as seq, 'mail.sent' as type,
       m.actor::text as person, p.name as person_name,
       jsonb_build_object('subject', m.subject, 'recipient', m.recipient) as attrs
from platform.mail m left join platform.person p on p.id = m.actor
where m.about_entity = %s and m.about_id = %s and m.status = 'delivered'
order by 2 desc limit %s
"""
# What a module announced about the record, except what an action announces by itself: that
# action's run is in the log already, written in the same transaction and so at the same time.
_FACTS = r"""
select e.id::text, e.time, 0 as seq, 'event.announced' as type, e.actor::text as person,
       p.name as person_name, jsonb_build_object('fact', split_part(e.name, '.', 3)) as attrs
from platform.event e left join platform.person p on p.id = e.actor
where e.module = %s and e.entity = %s and e.record_id = %s
  and e.name !~ '\.(created|updated|deleted)$'
  and not exists (
      select 1 from activity.event run
      where run.type = 'action.run' and run.time = e.time and run.attrs ->> 'emits' = e.name
  )
order by e.time desc limit %s
"""
_TEXTS = "select n.id, n.text from {} n where n.id = any({})"
# What people did: not what the recorder marked as on the way, and not what an action read
# while it ran (its run is in the log, written in the same transaction).
_DONE = """not e.quiet and not (e.type = 'record.viewed' and exists (
    select 1 from activity.event run
    where run.type = 'action.run' and run.time = e.time and run.transaction = e.transaction
))"""


# The story of one record, newest first, for someone who may see the record: what was done to
# it and to what belongs to it, notes, files, mails and what modules announced about it. The
# log itself is read by the system; everything named in it is checked against what the
# person may see, and changes to fields hidden from them are left out.
def timeline(session: Session, info: EntityInfo, record_id: str) -> list[dict[str, Any]]:
    limit = load_settings().activity.timeline_limit
    home = Ref.of({"entity": info.key, "id": record_id})
    if home.id not in titles(session, info.key, [home.id]):
        raise NotFound
    system, values = session.as_system(), Values()
    about = sql.SQL(_ABOUT).format(
        types=values.add([name for name, kind in TYPES.items() if kind.timeline]),
        entity=values.add(home.entity),
        record=values.add(home.id),
    )
    listed = sql.SQL(_EVENTS).format(wanted=about, limit=values.add(limit))
    told = [
        *system.execute(_MAILS, (home.entity, home.id, limit)),
        *system.execute(_FACTS, (info.module, info.name, home.id, limit)),
    ]
    subject = [{"entity": home.entity, "id": home.id, "role": "subject"}]
    rows = [*system.execute(listed, values), *(row | {"objects": subject} for row in told)]
    rows.sort(key=lambda row: (row["time"], row["seq"]), reverse=True)
    return [_public(entry) for entry in _entries(session, rows[:limit], home, checked=True)]


# What happened lately in the records the person may see, newest first: what was done to them
# and to what belongs to them, notes and files. The log is read by the system, as for a
# timeline, and every entry is checked against what the person may see, so of the newest
# steps (`recent_scan`) only theirs are left.
def recent(session: Session, limit: int | None = None) -> list[dict[str, Any]]:
    tunables = load_settings().activity
    values = Values()
    told = [name for name, kind in TYPES.items() if kind.timeline]
    wanted = sql.SQL(f"e.type = any({{}}) and {_DONE}").format(values.add(told))
    listed = sql.SQL(_EVENTS).format(wanted=wanted, limit=values.add(tunables.recent_scan))
    rows = session.as_system().execute(listed, values).fetchall()
    entries = [
        entry
        for entry in _entries(session, rows, None, checked=True)
        if _about(entry) or (entry["person"] and _sees_module(session, entry["module"]))
    ]
    most = min(limit or tunables.recent_limit, tunables.recent_limit)
    return [_public(entry) | {"about": _about(entry)} for entry in entries[:most]]


# A step about no record (a module's action, run by hand) is told to whoever may read something
# of its module; what the system ran on its own about no record tells nobody anything.
def _sees_module(session: Session, module: str | None) -> bool:
    entities = session.setup.schema.entities.values()
    return any(info.module == module and session.access(info).read for info in entities)


def _about(entry: Mapping[str, Any]) -> dict[str, Any] | None:
    subject = next((t for t in entry["objects"] if t["role"] == "subject"), None)
    if subject is None:
        return None
    return {key: subject[key] for key in ("entity", "id", "title")}


# The log for admins, newest first: what people did. `quiet` adds what happened on the way
# (lists loading, clicks, looks into the graph, what module code read). `before` is the id of
# the last entry of the page before, so pages follow each other without a gap even inside one
# request's steps.
def log(
    session: Session,
    *,
    person: str | None = None,
    kind: str | None = None,
    module: str | None = None,
    before: str | None = None,
    limit: int | None = None,
    quiet: bool = False,
) -> list[dict[str, Any]]:
    tunables = load_settings().activity
    values = Values()
    filters = {
        "e.person::text = {}": person,
        "e.type = {}": kind,
        "e.module = {}": module,
        "(e.time, e.seq) < (select time, seq from activity.event where id::text = {})": before,
    }
    wanted = sql.SQL(" and ").join(
        [
            sql.SQL("true" if quiet else _DONE),
            *(sql.SQL(test).format(values.add(v)) for test, v in filters.items() if v),
        ]
    )
    most = values.add(min(limit or tunables.admin_limit, tunables.admin_max_limit))
    listed = sql.SQL(_EVENTS).format(wanted=wanted, limit=most)
    return _entries(session, session.execute(listed, values).fetchall(), None, checked=False)


def _public(entry: Mapping[str, Any]) -> dict[str, Any]:
    return {key: entry[key] for key in ("id", "time", "type", "person", "text")}


# Entries with their sentence. `checked`: an entry is left out when it names something the
# person may not see (a record's timeline, what happened lately); `home` is the record whose
# timeline it is.
def _entries(
    session: Session, rows: Sequence[Mapping[str, Any]], home: Ref | None, *, checked: bool
) -> list[dict[str, Any]]:
    schema = session.setup.schema
    things = [thing for row in rows for thing in row["objects"]]
    known = access.record_titles(session, [t for t in things if t["entity"] in schema.entities])
    values = Values()
    nodes = [
        *(row["attrs"]["node"] for row in rows if row["type"] == "note.added"),
        *(f"document:{thing['id']}" for thing in things if thing["entity"] == FILE),
    ]
    texts = sql.SQL(_TEXTS).format(access.nodes(session, values), values.add(nodes))
    seen = {row["id"]: row["text"] for row in session.execute(texts, values)}
    entries = []
    for row in rows:
        subject = next((t for t in row["objects"] if t["role"] == "subject"), None)
        named = _named(session, row, subject, home, known, seen, checked)
        if named is None:
            continue
        who = {"id": row["person"], "name": row["person_name"]} if row["person"] else None
        named |= {"person": row["person_name"] or NOBODY}
        entries.append(
            {
                "id": row["id"],
                "time": row["time"],
                "type": row["type"],
                "person": who,
                "module": row.get("module"),
                "screen": row.get("screen"),
                "source": row.get("source"),
                "status": row.get("status"),
                "text": TYPES[row["type"]].sentence.format_map(named),
                "objects": [
                    thing | {"title": known.get((thing["entity"], thing["id"]))}
                    for thing in row["objects"]
                ],
            }
        )
    return entries


# What the sentence of one entry names, or None when the person may not read the entry.
def _named(
    session: Session,
    row: Mapping[str, Any],
    subject: Mapping[str, str] | None,
    home: Ref | None,
    known: Mapping[tuple[str, str], str],
    seen: Mapping[str, str],
    checked: bool,
) -> dict[str, str] | None:
    schema, attrs = session.setup.schema, row["attrs"]
    info = schema.entities.get(subject["entity"]) if subject else None
    at_home = bool(
        home and subject and (subject["entity"], subject["id"]) == (home.entity, home.id)
    )
    title = known.get((subject["entity"], subject["id"])) if subject else None
    # what belongs to the record is seen with it, also once it is gone
    child = any(
        home and thing["role"] == "parent" and thing["id"] == home.id for thing in row["objects"]
    )
    file = next((thing["id"] for thing in row["objects"] if thing["entity"] == FILE), None)
    if checked and (
        (row["type"] == "note.added" and attrs["node"] not in seen)
        or (file and f"document:{file}" not in seen)
        or (info and not at_home and title is None and not child)
    ):
        return None
    record = " ".join(
        filter(
            None, [info.spec.label.one if info else "Eintrag", _quoted(title or attrs.get("title"))]
        )
    )
    changes = _changes(session, info, attrs.get("changes", {})) if info else ""
    if row["type"] == "record.updated" and not changes:
        return None
    manifest = schema.manifests.get(row.get("module") or "")
    action = manifest.actions.get(attrs.get("action", "")) if manifest else None
    entity = schema.entities.get(row.get("entity") or "")
    asked = ASKED.get(attrs.get("tool"), ASKED["describe"])
    results = attrs.get("results")
    return {
        "record": record,
        "at": "" if at_home or not subject else f"bei {record} ",
        "changes": changes,
        "action": action.label if action else "etwas",
        "given": _given(session, row.get("module"), action, attrs.get("params")),
        "note": seen.get(attrs.get("node"), ""),
        "file": attrs.get("name", ""),
        "entities": entity.spec.label.many if entity else "eine Liste",
        "within": f"in „{entity.spec.label.many}“ " if entity else "",
        "filter": _filter(session, entity, attrs.get("where")),
        "count": _counted(results, "Eintrag", "Einträge"),
        "hits": _counted(results, "Treffer", "Treffer"),
        "screen": _screen(schema, row.get("screen")),
        "asked": asked.format(
            node=_quoted(attrs.get("label")) or "etwas",
            other=_quoted(attrs.get("to_label")) or "etwas anderes",
        ),
        "node": _quoted(attrs.get("label")) or "einem Modul",
        "job": str(attrs.get("job", "")),
        **{name: str(attrs.get(name, "")) for name in ("q", "message", "subject", "said")},
        # an address may come from a field hidden from the reader: who sent it and admins read it
        "to": f" an {attrs['recipient']}"
        if attrs.get("recipient") and (session.admin or row["person"] == session.actor)
        else "",
        "fact": _fact(schema, info, str(attrs.get("fact", ""))),
    }


def _counted(number: Any, one: str, many: str) -> str:
    return "" if number is None else f" ({number} {one if number == 1 else many})"


# The screen a step names, in the organization's words: its title, else what it shows.
def _screen(schema: Schema, named: str | None) -> str:
    module, _, name = (named or "").partition("/")
    manifest = schema.manifests.get(module)
    if manifest is None:
        return "eine Seite"
    shown = manifest.screens.get(name)
    entity = manifest.entities.get(getattr(shown, "entity", None) or name.rpartition("_")[0])
    single = getattr(shown, "kind", name.rpartition("_")[2]) == "record"
    labelled = entity and (entity.label.one if single else entity.label.many)
    return _quoted(getattr(shown, "title", None) or labelled or manifest.title)


# ": Status Gesendet, Summe ab 100" for a filter as the data API takes it.
def _filter(session: Session, info: EntityInfo | None, where: Any) -> str:
    if not info or not isinstance(where, Mapping):
        return ""
    clauses = []
    for name in _ordered(info, where):
        spec, test = info.columns.get(name), where[name]
        named = label(name, spec) if spec else "ein Feld"
        for comparison, value in (test if isinstance(test, Mapping) else {"eq": test}).items():
            said = COMPARISONS.get(comparison, COMPARISONS["eq"])
            given = value if isinstance(value, list) else [value]
            shown = [_compared(session, comparison, name, spec, v, info.module) for v in given]
            clauses.append(said.format(field=named, value=" oder ".join(shown)))
    return f": {', '.join(clauses)}" if clauses else ""


# What a filter compares with: nothing ("leer"), a word such as `today`, or a value.
def _compared(
    session: Session, comparison: str, name: str, spec: FieldSpec | None, value: Any, module: str
) -> str:
    if comparison == "null" or value is None:
        return "nicht leer" if value is False else "leer"
    return WORDS.get(value) or _shown(session, name, spec, value, module)


# " (Nachricht: Bitte bis Freitag)" for what a person filled in when running an action.
def _given(session: Session, module: str | None, action: Any, params: Any) -> str:
    if not action or not isinstance(params, Mapping):
        return ""
    filled = [
        f"{label(name, spec)}: {_shown(session, name, spec, value, module or '')}"
        for name, value in params.items()
        if (spec := action.params.get(name))
    ]
    return f" ({'; '.join(filled)})" if filled else ""


def _fact(schema: Any, info: EntityInfo | None, fact: str) -> str:
    if not info:
        return fact
    return schema.manifests[info.module].events.labels.get(f"{info.name}.{fact}", fact)


def _quoted(title: str | None) -> str:
    return f"„{title}“" if title else ""


# "„Status“ von Entwurf auf Gesendet gestellt und „Gültig bis“ auf 31.12.2026 gesetzt". Only
# fields the module shows on a screen are told (a key the platform writes for a link is not),
# and none that is hidden from this person; the log itself keeps every change.
def _changes(session: Session, info: EntityInfo, changes: Mapping[str, Mapping[str, Any]]) -> str:
    hidden = session.access(info).hidden
    shown = shown_fields(session.setup.schema.manifests[info.module], info.name) | {"owner"}
    clauses = [
        _change(session, info, name, changes[name])
        for name in _ordered(info, changes)
        if name in shown and name not in hidden
    ]
    if len(clauses) < 2:
        return "".join(clauses)
    return f"{', '.join(clauses[:-1])} und {clauses[-1]}"


# In the order of the entity's fields; the log itself keeps no order.
def _ordered(info: EntityInfo, named: Mapping[str, Any]) -> list[str]:
    return [
        *(name for name in info.columns if name in named),
        *(named.keys() - info.columns.keys()),
    ]


def _change(session: Session, info: EntityInfo, name: str, change: Mapping[str, Any]) -> str:
    spec = info.columns.get(name)
    named = f"„{label(name, spec) if spec else name}“"
    before, after = (
        _shown(session, name, spec, change.get(moment), info.module)
        for moment in ("before", "after")
    )
    if spec and spec.type == "longtext":
        return f"{named} geändert"
    if not after:
        return f"{named} geleert"
    return (
        f"{named} von {before} auf {after} gestellt" if before else f"{named} auf {after} gesetzt"
    )


# A stored value as a person reads it: a choice by its label, a linked record by its title.
def _shown(session: Session, name: str, spec: FieldSpec | None, value: Any, module: str) -> str:
    if value is None or spec is None:
        return "" if value is None else str(value)
    if spec.type in ID_TYPES:
        target = PLATFORM_TARGETS.get(spec.type) or entity_key(module, spec.to)
        return titles(session, target, [value]).get(str(value), "etwas, das du nicht sehen darfst")
    try:
        return display(spec, parse(name, spec, value), session.setup.zone)
    except Invalid:
        return str(value)
