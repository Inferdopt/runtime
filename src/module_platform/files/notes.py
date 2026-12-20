from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any

from module_platform.activity.recorder import NODE, Thing, record
from module_platform.data.errors import Invalid
from module_platform.data.session import Session
from module_platform.graph import knowledge
from module_platform.graph.knowledge import Ref


# A note in the knowledge graph about the given records. It shows in the timeline of each of
# them and in search, to whoever may see one of the records and belongs to the audience.
def add_note(
    session: Session, about: Sequence[Ref], text: str, audience: Any = None
) -> dict[str, Any]:
    if not isinstance(text, str) or not text.strip():
        raise Invalid("Schreib zuerst etwas in die Notiz.", field="text")
    author = session.person["name"] if session.person else None
    label = f"Notiz von {author}" if author else "Notiz"
    node = knowledge.add(session, "note", label, text.strip(), about=about, audience=audience)
    things = [*(Thing(ref.entity, ref.id) for ref in about), Thing(NODE, node, "result")]
    record(session, "note.added", objects=things, attrs={"node": node})
    return {
        "id": node,
        "text": text.strip(),
        "time": datetime.now(UTC),
        "person": session.person and {"id": session.person["id"], "name": author},
        "about": [{"entity": ref.entity, "id": ref.id} for ref in about],
    }
