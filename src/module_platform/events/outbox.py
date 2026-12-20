from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from psycopg.types.json import Jsonb

from module_platform.data.errors import Viewing
from module_platform.data.session import Session
from module_platform.data.values import to_json

# The event and one delivery per listener are written by the statement that is part of the
# causing transaction: an event without listeners has no delivery and so is done at once.
_EMIT = """
with new as (select uuidv7() as id),
event as (
    insert into platform.event (id, name, module, entity, record_id, actor, record, changes, moved)
    select id, %(name)s, %(module)s, %(entity)s, %(record_id)s, %(actor)s, %(record)s, %(changes)s,
           %(moved)s
    from new
)
insert into platform.delivery (event_id, listener)
select new.id, listener from new, unnest(%(listeners)s::text[]) as listener
"""


def emit(
    session: Session,
    module: str,
    entity: str,
    fact: str,
    record: Mapping[str, Any],
    changes: Mapping[str, Mapping[str, Any]] | None = None,
    moved: bool = False,
) -> None:
    if session.viewer:
        raise Viewing
    name = f"{module}.{entity}.{fact}"
    fields = {key: value for key, value in record.items() if not key.startswith("_")}
    session.execute(
        _EMIT,
        {
            "name": name,
            "module": module,
            "entity": entity,
            "record_id": record.get("id"),
            "actor": session.actor,
            "record": Jsonb(to_json(fields)),
            "changes": Jsonb(to_json(changes or {})),
            "moved": moved,
            "listeners": list(session.setup.listeners.get(name, ())),
        },
    )
