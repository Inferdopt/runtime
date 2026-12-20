from __future__ import annotations

from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from psycopg import sql
from psycopg.types.json import Jsonb

from module_platform.activity import context
from module_platform.activity.types import TYPES
from module_platform.data.errors import Invalid
from module_platform.data.schema import EntityInfo
from module_platform.data.session import Session, Step
from module_platform.data.values import display, to_json
from module_platform.settings import load_settings

FILE, NODE = "platform.file", "graph.node"
_EVENT = """
insert into activity.event
    (type, person, session, source, module, entity, screen, request_id, duration_ms, status, attrs,
     quiet, time)
values (%(type)s, %(person)s, %(session)s, %(source)s, %(module)s, %(entity)s, %(screen)s,
        %(request_id)s, %(duration_ms)s, %(status)s, %(attrs)s, %(quiet)s,
        coalesce(%(time)s, now()))
returning id
"""
_OBJECTS = """
insert into activity.event_object (event_id, object_type, object_id, role)
select %s, object_type, object_id, role
from unnest(%s::text[], %s::text[], %s::text[]) as given (object_type, object_id, role)
on conflict do nothing
"""
# what this transaction created while the action ran is the action's result
_RESULTS = """
insert into activity.event_object (event_id, object_type, object_id, role)
select run.id, made.object_type, made.object_id, 'result'
from activity.event run
join activity.event step on step.time = run.time and step.transaction = run.transaction
    and step.type = 'record.created'
    and step.recorded_at >= run.recorded_at - make_interval(secs => %(seconds)s)
join activity.event_object made on made.event_id = step.id and made.role = 'subject'
where run.id = %(event)s
on conflict do nothing
"""


# One object an event is about: a record ('offers.offer'), a file or a graph node, with its role.
@dataclass(frozen=True)
class Thing:
    type: str
    id: str
    role: str = "subject"


# Writes one step into the log, inside the caller's transaction and under the caller's name.
def record(
    session: Session,
    kind: str,
    *,
    module: str | None = None,
    entity: str | None = None,
    objects: Iterable[Thing] = (),
    attrs: Mapping[str, Any] | None = None,
    duration_ms: int | None = None,
    status: str = "ok",
    time: datetime | None = None,
    screen: str | None = None,
    client_session: str | None = None,
    source: str | None = None,
    quiet: bool = False,
) -> str:
    if kind not in TYPES:
        raise ValueError(f"`{kind}` is not a type of step; they are listed in activity/types.py")
    asking = context.current.get()
    viewed = session.person["id"] if session.viewer and session.person else None
    kept = {**(attrs or {}), "view_as": viewed}
    event = session.execute(
        _EVENT,
        {
            "type": kind,
            "person": session.viewer or session.actor,
            "session": client_session or (asking and asking.session) or session.client_session,
            "source": source
            or (asking.source if asking else "system" if session.system else "api"),
            "module": module,
            "entity": entity,
            "screen": screen or (asking and asking.screen),
            "request_id": asking and asking.request_id,
            "duration_ms": duration_ms,
            "status": status,
            "attrs": Jsonb(_short({k: v for k, v in kept.items() if v is not None})),
            "quiet": quiet or TYPES[kind].quiet,
            "time": time,
        },
    ).fetchone()["id"]
    things = set(objects)
    if things:
        columns = ([t.type for t in things], [str(t.id) for t in things], [t.role for t in things])
        session.execute(_OBJECTS, (event, *columns))
    return str(event)


# The runtime's hook: every step of the data layer, with the records it touched. What the shell
# read ahead stays in the log but in no timeline: the person has not looked at it yet.
def record_step(session: Session, step: Step) -> None:
    asking = context.current.get()
    ahead = bool(asking and asking.ahead) and step.type in _READS
    key = f"{step.module}.{step.entity}" if step.entity else None
    info = session.setup.schema.entities.get(key or "")
    attrs = {**step.attrs, "ahead": True} if ahead else dict(step.attrs)
    if step.changes is not None:
        attrs["changes"] = step.changes
    if step.type in _TITLED and info:
        attrs["title"] = _title(session, info, step.changes or {}, _TITLED[step.type])
    if step.type == "action.run":
        action = session.setup.schema.manifests[step.module].actions[attrs["action"]]
        attrs["emits"] = f"{step.module}.{action.emits}" if action.emits else None
    subject = [Thing(key, step.record_id)] if key and step.record_id else []
    linked = _linked(session, info, step) if info and step.record_id else ()
    event = record(
        session,
        step.type,
        module=step.module,
        entity=key,
        objects=[*subject, *linked],
        attrs=attrs,
        duration_ms=step.duration_ms,
        quiet=ahead or _on_the_way(info, step),
    )
    if step.type == "action.run":
        slack = load_settings().activity.result_slack_ms
        session.execute(_RESULTS, {"event": event, "seconds": (step.duration_ms + slack) / 1000})


_READS = ("record.viewed", "list.viewed", "list.filtered", "search")
_TITLED = {"record.created": "after", "record.deleted": "before"}


# Not what the person did, but what came with it: what module code read while it worked, and
# the lines of a record loading with the record (a list filtered by nothing but its parent).
def _on_the_way(info: EntityInfo | None, step: Step) -> bool:
    if step.type not in _READS:
        return False
    parent = info.spec.parent if info else None
    return bool(step.attrs.get("reader")) or bool(
        parent and (step.attrs.get("where") or {}).keys() == {parent}
    )


# The record a child belongs to, and the records a new or changed reference points at.
def _linked(session: Session, info: EntityInfo, step: Step) -> Iterator[Thing]:
    changes = step.changes or {}
    parent = info.spec.parent
    if parent:
        change = changes.get(parent, {})
        held = change.get("after") or change.get("before") or _parent(session, info, step)
        if held:
            yield Thing(info.fields[parent].to, str(held), "parent")
    if step.type not in ("record.created", "record.updated"):
        return
    for name, change in changes.items():
        spec = info.fields.get(name)
        if spec and spec.type == "ref" and name != parent and change.get("after"):
            yield Thing(spec.to, str(change["after"]), "reference")


def _parent(session: Session, info: EntityInfo, step: Step) -> Any:
    if step.type != "record.updated":
        return None
    statement = sql.SQL("select {} as parent from {} where id = %s").format(
        sql.Identifier(info.spec.parent), info.table
    )
    row = session.execute(statement, (step.record_id,)).fetchone()
    return row and row["parent"]


# What a record was called when it came or went, from the values it held (a linked record's
# name is left out): the log can still name it when the record is gone.
def _title(session: Session, info: EntityInfo, changes: Mapping[str, Any], moment: str) -> str:
    zone = session.setup.zone
    shown = {
        name: display(info.fields[name], changes.get(name, {}).get(moment), zone)
        for name in info.title_fields
        if info.fields[name].type != "ref"
    }
    return info.title(shown)


# The log keeps values as JSON and cuts a very long text.
def _short(value: Any) -> Any:
    limit = load_settings().activity.value_max_chars
    if isinstance(value, Mapping):
        return {str(key): _short(item) for key, item in value.items()}
    if isinstance(value, list | tuple | set | frozenset):
        return [_short(item) for item in value]
    if isinstance(value, str) and len(value) > limit:
        return value[:limit] + "…"
    return to_json(value)


# What the browser reports: screens opened, filters changed, forms opened and closed. Only
# the types marked for it in activity/types.py; a time outside the allowed span counts as now.
def record_client(
    session: Session, client_session: str | None, steps: Sequence[Mapping[str, Any]]
) -> None:
    tunables = load_settings().activity
    if len(steps) > tunables.batch_max:
        raise Invalid(f"Mehr als {tunables.batch_max} Schritte auf einmal gehen nicht.")
    unknown = next(
        (s["type"] for s in steps if not (s["type"] in TYPES and TYPES[s["type"]].client)), None
    )
    if unknown is not None:
        raise Invalid(f"Den Schritt „{unknown}“ kennt die Plattform nicht.")
    now = datetime.now(UTC)
    oldest = now - timedelta(hours=tunables.client_max_age_hours)
    for step in steps:
        if step["type"] == "session.started" and _open(session, client_session):
            continue
        happened = step.get("time")
        happened = happened and (happened if happened.tzinfo else happened.replace(tzinfo=UTC))
        record(
            session,
            step["type"],
            module=step.get("module"),
            objects=[
                Thing(o["entity"], o["id"], o.get("role", "subject")) for o in step["objects"]
            ],
            attrs=(step.get("attrs") or {}) | _signed_in(session, step["type"], client_session),
            time=happened if happened and oldest <= happened <= now else None,
            screen="/".join(filter(None, (step.get("module"), step.get("screen")))) or None,
            client_session=client_session,
            source="ui",
            # the list call that follows a changed filter says what was shown, and the record
            # that a screen shows is in the log as looked at
            quiet=step["type"] == "list.filtered" or bool(step["objects"]),
        )


# The shell reports that it started with every page it loads; the log keeps the first of a
# person's sign-in (without one: of the browser's own session).
def _signed_in(session: Session, kind: str, client_session: str | None) -> dict[str, Any]:
    if kind != "session.started":
        return {}
    return {"sign_in": session.client_session or client_session}


def _open(session: Session, client_session: str | None) -> bool:
    known = session.execute(
        "select 1 from activity.event where type = 'session.started' and person = %s "
        "and attrs ->> 'sign_in' = %s limit 1",
        (session.viewer or session.actor, session.client_session or client_session),
    )
    return known.fetchone() is not None
