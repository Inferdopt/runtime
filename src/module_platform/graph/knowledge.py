from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any
from uuid import UUID, uuid4

from psycopg import sql
from psycopg.types.json import Jsonb

from module_platform.data import query
from module_platform.data.errors import Invalid, NotFound, Viewing
from module_platform.data.records import titles
from module_platform.data.schema import PLATFORM_TARGETS, EntityInfo
from module_platform.data.session import Session, Step
from module_platform.data.values import TEXT_TYPES, display, label
from module_platform.graph import access
from module_platform.settings import load_settings

KINDS = ("document", "note", "conversation", "insight")
# what holds text of its own and may name a record
TEXT_KINDS = ("passage", "note", "conversation", "insight")
EVERYONE = {"everyone": True}
# a document is attached to records; everything else is about them
_LINK = {"document": "attached_to"}
_NAMED = ("text", "email", "phone", "url")
# the kinds of fields whose words a record's node holds
_TOLD = TEXT_TYPES | {"ref", "person"}
_NODE = """
insert into graph.node (id, kind, layer, label, text, props, audience, owner)
values (%s, %s, 'knowledge', %s, %s, %s, %s, %s)
on conflict (id) do update set label = excluded.label, props = graph.node.props || excluded.props
"""
_RECORDS = """
with node as (
    insert into graph.node (id, kind, layer, label, text, props)
    select id, 'record', 'knowledge', label, text, props
    from jsonb_to_recordset(%s) as new (id text, label text, text text, props jsonb)
    on conflict (id) do update
    set label = excluded.label, text = excluded.text, props = graph.node.props || excluded.props
    returning id, props
)
insert into graph.bound (node, entity, record)
select id, props ->> 'entity', (props ->> 'record')::uuid from node
on conflict do nothing
"""
_PEOPLE = """
insert into graph.node (id, kind, layer, label, props)
select 'person:' || id, 'person', 'knowledge', name, jsonb_build_object('person', id)
from platform.person where active
on conflict (id) do update set label = excluded.label
"""
_INDEXED = (
    "select 1 from graph.node where kind = 'record' and props ->> 'entity' = %s and text <> ''"
)
_NEXT = """
select id::text from {} where %(after)s::uuid is null or id > %(after)s
order by id limit %(most)s
"""
_PARTS = """
select parent::text, id::text from (
    select {parent} as parent, id,
           row_number() over (partition by {parent} order by created_at, id) as place
    from {table} where {parent} = any(%s::uuid[])
) part where place <= %s
"""
_EDGES = """
insert into graph.edge (src, dst, kind)
select src, dst, kind from unnest(%s::text[], %s::text[], %s::text[]) as given (src, dst, kind)
on conflict do nothing
"""
_BOUND = """
insert into graph.bound (node, entity, record)
select node, entity, record
from unnest(%s::text[], %s::text[], %s::uuid[]) as given (node, entity, record)
on conflict do nothing
"""
_PASSAGES = """
with document as (select * from graph.node where id = %(document)s),
gone as (
    delete from graph.node
    where id in (select src from graph.edge where dst = %(document)s and kind = 'part_of')
      and id <> all(%(ids)s)
),
stale as (delete from graph.edge where kind = 'mentions' and src = any(%(ids)s)),
passage as (
    insert into graph.node (id, kind, layer, label, text, props, audience, owner)
    select new.id, 'passage', 'knowledge', document.label, new.text, new.props,
           document.audience, document.owner
    from jsonb_to_recordset(%(passages)s) as new (id text, text text, props jsonb), document
    on conflict (id) do update
    set label = excluded.label, text = excluded.text, props = excluded.props
    returning id
),
part as (
    insert into graph.edge (src, dst, kind) select id, %(document)s, 'part_of' from passage
    on conflict do nothing
)
insert into graph.bound (node, entity, record)
select passage.id, b.entity, b.record from passage, graph.bound b where b.node = %(document)s
on conflict do nothing
"""
_TASK = "insert into graph.task (kind, target) values (%s, %s)"
_GONE = """
update graph.node set props = props || '{"deleted": true}', text = '' where id = %s
"""
_TEXTS = """
select id, text from graph.visible_node
where kind = any(%s) and search @@ phraseto_tsquery('graph.german', %s) limit %s
"""


# A record something is about: `Ref("offers.offer", id)`.
@dataclass(frozen=True)
class Ref:
    entity: str
    id: str

    @property
    def node(self) -> str:
        return f"record:{self.entity}:{self.id}"

    @classmethod
    def of(cls, given: Any) -> Ref:
        try:
            return cls(given["entity"], str(UUID(given["id"])))
        except (KeyError, TypeError, ValueError, AttributeError):
            raise Invalid(
                "Ein Eintrag wird mit Bereich und Kennung genannt, zum Beispiel "
                '{"entity": "offers.offer", "id": "…"}.'
            ) from None

    @classmethod
    def parse(cls, text: str) -> Ref:
        entity, _, record = text.rpartition(":")
        return cls.of({"entity": entity, "id": record})


# Adds a piece of knowledge with where it comes from: who wrote it (`authored_by`), the records
# it belongs to (`about`, for a document `attached_to`), what it was made from (`derived_from`)
# and the records its text names (`mentions`). The asking person must be able to see every
# record and node it is tied to. Returns the node's id.
def add(
    session: Session,
    kind: str,
    label: str,
    text: str = "",
    *,
    about: Sequence[Ref] = (),
    audience: Any = None,
    derived_from: Sequence[str] = (),
    props: Mapping[str, Any] | None = None,
    key: str | None = None,
) -> str:
    if kind not in KINDS:
        raise ValueError(f"knowledge is one of {', '.join(KINDS)}, not `{kind}`")
    if session.viewer:
        raise Viewing
    seen = _seen(session, about)
    unknown = set(derived_from) - access.visible(session, derived_from)
    if unknown:
        raise NotFound("Eine der Quellen gibt es nicht (mehr) oder du darfst sie nicht sehen.")
    system, me = session.as_system(), f"{kind}:{key or uuid4()}"
    readers = Jsonb(normal_audience(session, audience))
    system.execute(_NODE, (me, kind, label, text, Jsonb(props or {}), readers, session.actor))
    author = [(me, person_node(system, session.actor), "authored_by")] if session.actor else []
    records = [(me, record_node(system, ref, seen[ref]), _LINK.get(kind, "about")) for ref in about]
    _link(system, [*author, *records, *((me, source, "derived_from") for source in derived_from)])
    columns = ([me] * len(about), [ref.entity for ref in about], [ref.id for ref in about])
    system.execute(_BOUND, columns)
    if text:
        mention(system, {me: text})
    return me


# Who reads something: None or "everyone", "me", or {"positions": [names], "people": [ids]}.
def normal_audience(session: Session, given: Any) -> dict[str, Any]:
    if given in (None, "everyone") or given == EVERYONE:
        return EVERYONE
    if given == "me":
        return {}
    if not isinstance(given, Mapping) or not given.keys() <= {"positions", "people"}:
        raise Invalid("Wer das sehen darf, passt nicht: alle, nur du, Rollen oder Personen.")
    names, people = given.get("positions") or [], given.get("people") or []
    found = {
        row["name"]: str(row["id"])
        for row in session.as_system().execute(
            "select id, name from platform.position where name = any(%s)", (list(names),)
        )
    }
    missing = [name for name in names if name not in found]
    if missing:
        raise Invalid(f"Die Rolle „{missing[0]}“ gibt es nicht.")
    try:
        return {"positions": list(found.values()), "people": [str(UUID(p)) for p in people]}
    except (ValueError, TypeError, AttributeError):
        raise Invalid("Eine der Personen gibt es nicht.") from None


def _seen(session: Session, refs: Iterable[Ref]) -> dict[Ref, str]:
    by_entity: dict[str, list[Ref]] = {}
    for ref in refs:
        by_entity.setdefault(ref.entity, []).append(ref)
    found = {
        entity: titles(session, entity, [ref.id for ref in group])
        for entity, group in by_entity.items()
        if entity in session.setup.schema.entities
    }
    seen = {
        ref: found[entity][ref.id]
        for entity, group in by_entity.items()
        for ref in group
        if ref.id in found.get(entity, {})
    }
    if len(seen) < sum(map(len, by_entity.values())):
        raise NotFound("Einen der Einträge gibt es nicht (mehr) oder du darfst ihn nicht sehen.")
    return seen


def _link(system: Session, edges: Sequence[tuple[str, str, str]]) -> None:
    if edges:
        system.execute(_EDGES, tuple(list(column) for column in zip(*edges, strict=True)))


# The node of a record, made the first time something points at the record. It is bound to its
# record, so it shows only to people who may see the record.
def record_node(system: Session, ref: Ref, title: str) -> str:
    props = Jsonb({"entity": ref.entity, "record": ref.id})
    system.execute(_NODE, (ref.node, "record", title, "", props, Jsonb(EVERYONE), None))
    system.execute(_BOUND, ([ref.node], [ref.entity], [ref.id]))
    return ref.node


def person_node(system: Session, person: str) -> str:
    system.execute(
        "insert into graph.node (id, kind, layer, label, props) "
        "select 'person:' || id, 'person', 'knowledge', name, jsonb_build_object('person', id) "
        "from platform.person where id = %s "
        "on conflict (id) do update set label = excluded.label",
        (person,),
    )
    return f"person:{person}"


# A text cut into passages at paragraph ends: about `size` characters each, in order. A
# paragraph longer than `most` is cut after a sentence, or else between two words.
def split(text: str, size: int, most: int) -> list[str]:
    passages: list[str] = []
    for paragraph in filter(None, (p.strip() for p in re.split(r"\n\s*\n", text))):
        for piece in _pieces(paragraph, most):
            if passages and len(passages[-1]) + len(piece) + 2 <= size:
                passages[-1] += "\n\n" + piece
            else:
                passages.append(piece)
    return passages


def _pieces(paragraph: str, most: int) -> list[str]:
    pieces = []
    while len(paragraph) > most:
        ends = [found.end() for found in re.finditer(r"[.!?]\s|\s", paragraph[:most])]
        sentences = [found.end() for found in re.finditer(r"[.!?]\s", paragraph[:most])]
        cut = (sentences or ends or [most])[-1]
        pieces.append(paragraph[:cut].strip())
        paragraph = paragraph[cut:].strip()
    return [*pieces, paragraph] if paragraph else pieces


# The text of a document as passages, replacing the ones it had: `sections` are (page, text)
# pairs in reading order, the page is None where the file has none. Returns how many there are.
def store_passages(
    system: Session, document: str, sections: Iterable[tuple[int | None, str]]
) -> int:
    tunables = load_settings().graph
    texts = [
        (page, passage)
        for page, text in sections
        for passage in split(text, tunables.passage_chars, tunables.passage_max_chars)
    ]
    key = document.partition(":")[2]
    passages = [
        {"id": f"passage:{key}:{n}", "text": text, "props": {"document": document, "n": n}
         | ({"page": page} if page else {})}
        for n, (page, text) in enumerate(texts, start=1)
    ]  # fmt: skip
    ids = [passage["id"] for passage in passages]
    system.execute(_PASSAGES, {"document": document, "ids": ids, "passages": Jsonb(passages)})
    mention(system, {passage["id"]: passage["text"] for passage in passages})
    return len(passages)


# Looks for the titles of records of mentionable entities in the given texts (node id -> text)
# and links each text to the records it names: the whole title, any case, as whole words.
def mention(system: Session, texts: Mapping[str, str]) -> None:
    tunables = load_settings().graph
    # a title may run over a line break in the text; the first look is at the words alone
    whole = " ".join(" ".join(texts.values()).lower().split())
    edges = []
    for info in system.setup.schema.entities.values():
        if not info.spec.mentionable:
            continue
        for record, title in _candidates(system, info, whole, tunables.mention_candidates).items():
            if len(title) < tunables.mention_min_chars:
                continue
            named = _names(title)
            sources = [node for node, text in texts.items() if named.search(text)]
            if sources:
                target = record_node(system, Ref(info.key, record), title)
                edges += [(source, target, "mentions") for source in sources]
    _link(system, edges)


def _names(title: str) -> re.Pattern[str]:
    words = r"\s+".join(map(re.escape, title.split()))
    return re.compile(rf"(?<!\w){words}(?!\w)", re.IGNORECASE)


# Records whose title could stand in the text: every text part of the title occurs in it.
def _candidates(system: Session, info: EntityInfo, text: str, limit: int) -> dict[str, str]:
    parts = [name for name in info.title_fields if info.columns[name].type in _NAMED]
    if not parts:
        return {}
    occurs = sql.SQL("({field} is null or strpos(%(text)s, lower({field})) > 0)")
    statement = sql.SQL("select id from {} where {} <> '' and {} limit %(limit)s").format(
        info.table,
        sql.Identifier(parts[0]),
        sql.SQL(" and ").join(occurs.format(field=sql.Identifier(name)) for name in parts),
    )
    found = system.execute(statement, {"text": text, "limit": limit}).fetchall()
    return titles(system, info.key, [row["id"] for row in found])


# The other direction, for a record that is new or renamed (`target` is '<entity>:<id>'): the
# texts already known that name it. The job process runs it.
def find_mentions(system: Session, target: str) -> None:
    tunables = load_settings().graph
    ref = Ref.parse(target)
    title = titles(system, ref.entity, [ref.id]).get(ref.id, "")
    if len(title) < tunables.mention_min_chars:
        return
    named = _names(title)
    texts = system.execute(_TEXTS, (list(TEXT_KINDS), title, tunables.mention_passages)).fetchall()
    sources = [row["id"] for row in texts if named.search(row["text"])]
    if sources:
        node = record_node(system, ref, title)
        _link(system, [(source, node, "mentions") for source in sources])


# The runtime's hook for every data step: the job process reads a record that is new or changed
# into the graph (what belongs to a record is read with the record), a deleted record's node
# says so, and a new or renamed record of a mentionable entity is looked for in what is known.
def follow(session: Session, step: Step) -> None:
    info = session.setup.schema.entities.get(f"{step.module}.{step.entity}")
    changes = step.changes
    if info is None or not step.record_id or changes is None:
        return
    ref, parent = Ref(info.key, step.record_id), info.spec.parent
    if step.type == "record.deleted" and not parent:
        session.as_system().execute(_GONE, (ref.node,))
        return
    held = changes.get(parent, {}) if parent else {}
    above = held.get("after") or held.get("before")
    whole = Ref(info.fields[parent].to, str(above)) if above else ref
    queue(session, "read_record", f"{whole.entity}:{whole.id}")
    renamed = step.type == "record.updated" and changes.keys() & set(info.title_fields)
    if info.spec.mentionable and (renamed or step.type == "record.created"):
        queue(session, "find_mentions", f"{info.key}:{ref.id}")


# A record's node holds what the record says in words: its title as label, and as text its
# text fields, the titles of what it links to and of what belongs to it. So a record is found
# by its content. Numbers, dates and fields marked sensitive stay in the tables.
def read_record(system: Session, target: str) -> None:
    schema, ref = system.setup.schema, Ref.parse(target)
    info = schema.entities.get(ref.entity)
    while info and info.spec.parent:
        above = sql.SQL("select {} as parent from {} where id = %s").format(
            sql.Identifier(info.spec.parent), info.table
        )
        row = system.execute(above, (ref.id,)).fetchone()
        if row is None:
            return
        ref = Ref(info.fields[info.spec.parent].to, str(row["parent"]))
        info = schema.entities.get(ref.entity)
    if info:
        _index(system, info, [ref.id])


# All records of an entity, a batch at a time; `target` is the entity, then '|' and the last
# record of the batch before.
def read_records(system: Session, target: str) -> None:
    entity, _, after = target.partition("|")
    info = system.setup.schema.entities.get(entity)
    if info is None:
        return
    most = load_settings().graph.index_batch
    batch = system.execute(
        sql.SQL(_NEXT).format(info.table), {"after": after or None, "most": most}
    )
    ids = [row["id"] for row in batch]
    _index(system, info, ids)
    if len(ids) == most:
        queue(system, "read_records", f"{entity}|{ids[-1]}")


# When the job process starts: everyone in the organization gets their node, and entities
# whose records the graph has not read yet (a module that is new, an organization from before
# records were read) are queued.
def catch_up(system: Session) -> None:
    system.execute(_PEOPLE)
    for key, info in system.setup.schema.entities.items():
        if not info.spec.parent and system.execute(_INDEXED, (key,)).fetchone() is None:
            queue(system, "read_records", key)


def _index(system: Session, info: EntityInfo, ids: Sequence[str]) -> None:
    named = titles(system, info.key, ids)
    told = _contents(system, info, list(named))
    nodes = [
        {
            "id": Ref(info.key, record).node,
            "label": title,
            "text": told.get(record, ""),
            "props": {"entity": info.key, "record": record},
        }
        for record, title in named.items()
    ]
    system.execute(_RECORDS, (Jsonb(nodes),))


def _contents(system: Session, info: EntityInfo, ids: Sequence[str]) -> dict[str, str]:
    schema, zone = system.setup.schema, system.setup.zone
    names = [
        name
        for name in (*info.fields, "owner")
        if info.columns[name].type in _TOLD and not info.columns[name].sensitivity
    ]
    chosen = query.select(info, ("id", *names), sql.SQL("id = any(%s::uuid[])"))
    rows = system.execute(chosen, (list(ids),)).fetchall()
    targets = {
        name: PLATFORM_TARGETS.get(info.columns[name].type) or info.columns[name].to
        for name in names
        if info.columns[name].type in query.ID_TYPES
    }
    linked = {
        target: titles(
            system, target, [row[n] for row in rows for n, t in targets.items() if t == target]
        )
        for target in set(targets.values())
    }
    lines: dict[str, list[str]] = {}
    for row in rows:
        values = {
            name: linked[targets[name]].get(str(row[name]), "")
            if name in targets
            else display(info.columns[name], row[name], zone)
            for name in names
        }
        lines[str(row["id"])] = [
            f"{label(name, info.columns[name])}: {value}" for name, value in values.items() if value
        ]
    for part in schema.entities.values():
        if part.module == info.module and part.spec.parent == info.name:
            for record, parts in _parts(system, part, list(ids)).items():
                lines[record].append(f"{part.spec.label.many}: {'; '.join(parts)}")
    return {record: "\n".join(told) for record, told in lines.items()}


# The titles of what belongs to each record (an offer's lines), in the order it was added.
def _parts(system: Session, part: EntityInfo, ids: list[str]) -> dict[str, list[str]]:
    most = load_settings().graph.index_children
    listed = sql.SQL(_PARTS).format(parent=sql.Identifier(part.spec.parent), table=part.table)
    rows = system.execute(listed, (ids, most)).fetchall()
    named = titles(system, part.key, [row["id"] for row in rows])
    parts: dict[str, list[str]] = {}
    for row in rows:
        parts.setdefault(row["parent"], []).append(named.get(row["id"], ""))
    return parts


# Leaves work for the job process (graph/tasks.py names what each kind does).
def queue(session: Session, kind: str, target: str) -> None:
    session.execute(_TASK, (kind, target))
