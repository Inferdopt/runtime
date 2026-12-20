from __future__ import annotations

from datetime import datetime
from typing import Any

from module_platform.data.session import Session
from module_platform.database.pool import RuntimeConnection

# What every event carries besides its time and its objects, with the OCEL type of each.
ATTRIBUTES = {
    "seq": "integer",
    "session": "string",
    "source": "string",
    "module": "string",
    "entity": "string",
    "screen": "string",
    "request_id": "string",
    "duration_ms": "integer",
    "status": "string",
    "attrs": "string",
}
PERSON = "platform.person"
_EVENTS = """
select e.id::text, e.time, e.type, e.person::text, e.seq, e.session, e.source, e.module, e.entity,
       e.screen, e.request_id, e.duration_ms, e.status, e.attrs::text,
       coalesce((
           select jsonb_agg(
               jsonb_build_object('type', o.object_type, 'id', o.object_id, 'role', o.role)
               order by o.role desc, o.object_type, o.object_id)
           from activity.event_object o where o.event_id = e.id
       ), '[]') as objects
from activity.event e where e.time >= %s and e.time < %s order by e.time, e.seq
"""


# The log between two moments as an object-centric event log (OCEL 2.0, JSON), which process
# mining tools read. Objects are the records, files and nodes the steps were about and the
# people who took them (qualifier `actor`); an object that a step's subject belongs to, points
# at or brought about is related to that subject with the same word as in the event.
def export_ocel(
    conn: RuntimeConnection | Session, since: datetime, until: datetime
) -> dict[str, Any]:
    rows = conn.execute(_EVENTS, (since, until)).fetchall()
    events, relations = [], {}
    for row in rows:
        things = [(f"{t['type']}:{t['id']}", t["type"], t["role"]) for t in row["objects"]]
        if row["person"]:
            things.append((f"{PERSON}:{row['person']}", PERSON, "actor"))
        for thing, kind, _ in things:
            relations.setdefault((thing, kind), {})
        subject = next(((t, kind) for t, kind, role in things if role == "subject"), None)
        for thing, _, role in things if subject else ():
            if role not in ("subject", "actor"):
                relations[subject][thing] = role
        events.append(
            {
                "id": row["id"],
                "type": row["type"],
                "time": row["time"].isoformat(),
                "attributes": [
                    {"name": name, "value": row[name]}
                    for name in ATTRIBUTES
                    if row[name] is not None
                ],
                "relationships": [
                    {"objectId": thing, "qualifier": role} for thing, _, role in things
                ],
            }
        )
    declared = [{"name": name, "type": kind} for name, kind in ATTRIBUTES.items()]
    return {
        "eventTypes": [
            {"name": kind, "attributes": declared} for kind in sorted({e["type"] for e in events})
        ],
        "objectTypes": [
            {"name": kind, "attributes": []} for kind in sorted({kind for _, kind in relations})
        ],
        "events": events,
        "objects": [
            {
                "id": thing,
                "type": kind,
                "attributes": [],
                "relationships": [
                    {"objectId": other, "qualifier": role} for other, role in related.items()
                ],
            }
            for (thing, kind), related in relations.items()
        ],
    }
