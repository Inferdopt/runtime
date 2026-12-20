from __future__ import annotations

import json
from collections.abc import Callable, Iterable, Iterator, Mapping
from dataclasses import asdict, dataclass, field
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from module_platform.data.schema import PLATFORM_TARGETS
from module_platform.data.values import label
from module_platform.database.introspect import Column, Table, read_structure
from module_platform.database.sync import SQL_TYPES
from module_platform.manifest import expressions
from module_platform.manifest.contracts import Contracts
from module_platform.manifest.entities import SYSTEM_FIELD_TYPES, entity_key
from module_platform.manifest.models import Action, Capability, Entity, FieldSpec, Manifest

# src depends on dst along the first group; along the second, what is owned or emitted follows.
# A module `promises` what other modules may rely on of it and `uses` what it relies on of others
# (manifest/contracts.py), so `impact` of a field names who promises and who uses it.
DEPENDS = ("references", "depends_on", "uses", "writes", "listens", "requires", "promises")
FOLLOWS = ("owns", "has", "emits", "provides")
EDGE_KINDS = (*DEPENDS, *FOLLOWS, "can")
# only admins see who holds which rights
ADMIN_KINDS = frozenset({"position"})


@dataclass(frozen=True)
class Node:
    id: str
    kind: str
    label: str
    text: str = ""
    props: Mapping[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Edge:
    src: str
    dst: str
    kind: str
    props: Mapping[str, Any] = field(default_factory=dict)

    def __str__(self) -> str:
        return f"{self.src} {self.kind} {self.dst}"


@dataclass(frozen=True)
class Structure:
    nodes: Mapping[str, Node]
    edges: Mapping[str, Edge]

    # An edge whose end does not exist (a reference to a module that is not there) is left out.
    @classmethod
    def of(cls, parts: Iterable[Node | Edge]) -> Structure:
        parts = list(parts)
        nodes = {part.id: part for part in parts if isinstance(part, Node)}
        edges = (part for part in parts if isinstance(part, Edge))
        return cls(nodes, {str(e): e for e in edges if e.src in nodes and e.dst in nodes})

    def document(self) -> dict[str, list[dict[str, Any]]]:
        return {
            "nodes": [asdict(node) for node in self.nodes.values()],
            "edges": [asdict(edge) for edge in self.edges.values()],
        }

    @classmethod
    def read(cls, document: Mapping[str, Any]) -> Structure:
        return cls.of(
            [*(Node(**n) for n in document["nodes"]), *(Edge(**e) for e in document["edges"])]
        )


@dataclass(frozen=True)
class Rebuilt:
    structure: Structure
    diff: dict[str, Any]
    lost_meaning: list[dict[str, Any]]


# The database does not hold what the manifests declare; `problems` are sentences for a person.
class Drift(Exception):
    def __init__(self, problems: list[str]) -> None:
        super().__init__("\n".join(problems))
        self.problems = problems


def build(
    manifests: Mapping[str, Manifest], capabilities: Mapping[str, Capability] | None = None
) -> Structure:
    return Structure.of(
        [
            *(part for manifest in manifests.values() for part in _module(manifest)),
            *_capabilities(manifests, capabilities or {}),
            *_contracts(manifests),
        ]
    )


def _contracts(manifests: Mapping[str, Manifest]) -> Iterator[Edge]:
    contracts = Contracts(manifests)
    for name in sorted(manifests):
        me = f"module:{name}"
        yield from (Edge(me, item, "promises") for item in sorted(contracts.promise(name).items))
        for use in contracts.uses(name).values():
            yield from (Edge(me, item, "uses") for item in sorted(use.items))


def _props(**values: Any) -> dict[str, Any]:
    return {key: value for key, value in values.items() if value not in (None, False, "", [], {})}


def _module(manifest: Manifest) -> Iterator[Node | Edge]:
    module, me = manifest.module, f"module:{manifest.module}"
    origin = manifest.origin.model_dump() if manifest.origin else None
    props = _props(module=module, version=manifest.version, origin=origin)
    yield Node(me, "module", manifest.title, manifest.description, props)
    for name, entity in manifest.entities.items():
        yield from _entity(module, name, entity)
    for name, action in manifest.actions.items():
        yield from _action(module, name, action)
    for name in manifest.screens:
        yield from _screen(manifest, name)
    for name, layout in manifest.exports.items():
        export, about = f"export:{module}.{name}", f"entity:{module}.{layout.entity}"
        props = _props(module=module, entity=f"{module}.{layout.entity}", format=layout.format)
        yield Node(export, "export", layout.label, layout.file, props)
        yield Edge(me, export, "owns")
        yield Edge(export, about, "depends_on")
    for event in manifest.events.emits:
        yield from _event(f"{module}.{event}")
        yield Edge(me, f"event:{module}.{event}", "emits")
    for listener in manifest.events.listens:
        yield from _event(listener.event)
        yield Edge(me, f"event:{listener.event}", "listens", {"handler": listener.handler})
    for name, use in manifest.connectors.items():
        yield Node(f"connector:{name}", "connector", name)
        yield Edge(me, f"connector:{name}", "uses", use.model_dump(mode="json"))
    # the outside systems that stay beside the modules: the public web and mail leaving the
    # organization, drawn like connectors (read: the module takes from it, write: sends to it)
    reaches = (
        (manifest.web, "web", "Öffentliches Internet", "read"),
        (manifest.mail and manifest.mail.outside, "mail", "E-Mail nach außen", "write"),
    )
    for use, name, title, access in reaches:
        if use:
            yield Node(f"connector:{name}", "connector", title)
            yield Edge(me, f"connector:{name}", "uses", {"access": access, "purpose": use.purpose})
    for kind, names in (("provides", manifest.provides), ("requires", manifest.requires)):
        for name in names:
            yield Edge(me, f"capability:{name}", kind)


def _entity(module: str, name: str, entity: Entity) -> Iterator[Node | Edge]:
    key = f"{module}.{name}"
    me = f"entity:{key}"
    props = _props(
        module=module,
        entity=key,
        one=entity.label.one,
        title=entity.title,
        mentionable=entity.mentionable,
        parent=f"{module}.{entity.parent}" if entity.parent else None,
        # what a file brings in: the named fields, or every field a person types (True)
        imported=(list(entity.importing.fields) or True) if entity.importing else None,
    )
    yield Node(me, "entity", entity.label.many, entity.description, props)
    yield Edge(f"module:{module}", me, "owns")
    if entity.parent:
        yield Edge(f"entity:{module}.{entity.parent}", me, "owns")
    for field_name, spec in entity.fields.items():
        yield from _field(module, key, field_name, spec)


def _field(module: str, key: str, name: str, spec: FieldSpec) -> Iterator[Node | Edge]:
    me = f"field:{key}.{name}"
    target = PLATFORM_TARGETS.get(spec.type) or (entity_key(module, spec.to) if spec.to else None)
    props = _props(
        module=module,
        entity=key,
        type=spec.type,
        sql_type=SQL_TYPES[spec.type],
        to=target,
        required=spec.required,
        unique=spec.unique,
        sensitivity=spec.sensitivity,
        formula=spec.formula,
        rollup=spec.rollup.model_dump(mode="json") if spec.rollup else None,
        options=[option.value for option in spec.options],
        images=spec.images,
    )
    yield Node(me, "field", label(name, spec), spec.help or "", props)
    yield Edge(f"entity:{key}", me, "has")
    if spec.type == "ref":
        yield Edge(me, f"entity:{target}", "references")
    if spec.formula:
        for used in sorted(expressions.fields_used(expressions.parse(spec.formula))):
            yield Edge(me, f"field:{key}.{used}", "depends_on")
    if spec.rollup:
        child = f"{module}.{spec.rollup.entity}"
        source = f"field:{child}.{spec.rollup.field}" if spec.rollup.field else f"entity:{child}"
        yield Edge(me, source, "depends_on")


def _action(module: str, name: str, action: Action) -> Iterator[Node | Edge]:
    me = f"action:{module}.{name}"
    key = f"{module}.{action.entity}" if action.entity else None
    props = _props(
        module=module,
        entity=key,
        when=action.when,
        params=list(action.params),
        long=action.long,
        mails=list(action.mail.to) if action.mail else None,
    )
    yield Node(me, "action", action.label, action.confirm or "", props)
    yield Edge(f"module:{module}", me, "owns")
    # a watch keeps what the web finds as records
    if action.watch:
        yield Edge(me, "connector:web", "uses", {"access": "read"})
        yield Edge(me, f"entity:{module}.{action.watch.entity}", "writes")
    if key:
        yield Edge(me, f"entity:{key}", "depends_on")
        read = expressions.fields_used(expressions.parse(action.when)) if action.when else ()
        yield from (Edge(me, f"field:{key}.{used}", "depends_on") for used in sorted(read))
        yield from (Edge(me, f"field:{key}.{written}", "writes") for written in action.set)
    if action.emits:
        yield from _event(f"{module}.{action.emits}")
        yield Edge(me, f"event:{module}.{action.emits}", "emits")


# `name` is '<module>.<entity>.<fact>'; the entity it is about emits it.
def _event(name: str) -> Iterator[Node | Edge]:
    key = name.rpartition(".")[0]
    yield Node(f"event:{name}", "event", name, "", {"module": key.partition(".")[0], "entity": key})
    yield Edge(f"entity:{key}", f"event:{name}", "emits")


# What a screen shows, by kind: (entity, fields) pairs.
_SHOWN: dict[str, Callable[[Any], Iterable[tuple[str, Iterable[str]]]]] = {
    "list": lambda s: [
        (s.entity, (*s.columns, *s.search, *s.filters, *s.where, *filter(None, [s.group_by])))
    ],
    "record": lambda s: [
        (
            s.entity,
            [
                *(name for section in s.sections for name in section.fields),
                *(s.header.fields if s.header else ()),
                *filter(None, [s.header and s.header.stages]),
            ],
        ),
        *(
            (section.children, (*section.columns, *filter(None, [section.check])))
            for section in s.sections
            if section.children
        ),
    ],
    "board": lambda s: [
        (s.entity, filter(None, (s.group_by, s.card.title, s.card.subtitle, s.card.value)))
    ],
    "dashboard": lambda s: [
        used
        for section in s.parts
        for used in (
            *((t.entity, (*t.where, *filter(None, [t.field]))) for t in section.tiles),
            *(
                (chart.entity, (chart.by, *chart.where, *filter(None, [chart.field])))
                for chart in section.charts
            ),
            *((part.entity, (*part.columns, *part.where)) for part in section.lists),
        )
    ],
    "calendar": lambda s: [
        (s.entity, (s.start, *filter(None, (s.end, s.group_by, s.color_by)), *s.where))
    ],
    "grid": lambda s: [(s.entity, (s.rows, s.date, *filter(None, [s.value.field]), *s.where))],
    "tree": lambda s: [(s.entity, (s.parent, *s.columns, *s.where))],
    "map": lambda s: [
        (s.entity, (s.lat, s.lng, *filter(None, [s.label, s.color_by]), *s.fields, *s.where))
    ],
    # rows that code works out: no field of an entity stands on it as such
    "table": lambda s: [],
    "custom": lambda s: [],
    "canvas": lambda s: [
        (
            p.data.source,
            (
                *p.data.fields,
                *p.data.filter,
                *filter(None, [p.data.group_by, p.data.metric and p.data.metric.field]),
            ),
        )
        for p in s.places
        if p.data
    ],
}


# The fields of an entity a person sees on the module's screens. An entity without a record
# screen of its own gets one that shows every field, and so does a child no screen lists.
def shown_fields(manifest: Manifest, entity: str) -> set[str]:
    screens = manifest.screens.values()
    named = {
        field
        for screen in screens
        for shown, fields in _SHOWN[screen.kind](screen)
        if shown == entity
        for field in fields
    }
    own_page = any(s.kind == "record" and s.entity == entity for s in screens)
    part = bool(manifest.entities[entity].parent)
    return named if named and (own_page or part) else set(manifest.entities[entity].fields)


def _screen(manifest: Manifest, name: str) -> Iterator[Node | Edge]:
    module, screen = manifest.module, manifest.screens[name]
    me = f"screen:{module}.{name}"
    entity = getattr(screen, "entity", None)
    labels = manifest.entities[entity].label if entity in manifest.entities else None
    fallback = (labels.one if screen.kind == "record" else labels.many) if labels else name
    key = f"{module}.{entity}" if entity else None
    props = _props(module=module, kind=screen.kind, entity=key)
    yield Node(me, "screen", getattr(screen, "title", None) or fallback, "", props)
    yield Edge(f"module:{module}", me, "owns")
    for shown, names in _SHOWN[screen.kind](screen):
        yield Edge(me, f"entity:{module}.{shown}", "uses")
        yield from (Edge(me, f"field:{module}.{shown}.{field}", "uses") for field in names)


# A capability and, when its contract is at hand, everything the contract guarantees: the
# contract depends on those entities, fields, actions and events staying as they are.
def _capabilities(
    manifests: Mapping[str, Manifest], contracts: Mapping[str, Capability]
) -> Iterator[Node | Edge]:
    providers = {name: m.module for m in manifests.values() for name in m.provides}
    for name in sorted({n for m in manifests.values() for n in (*m.provides, *m.requires)}):
        contract = contracts.get(name)
        module = providers.get(name) or (contract.module if contract else None)
        me = f"capability:{name}"
        described = contract.description if contract else ""
        yield Node(me, "capability", name, described, _props(module=module))
        if not contract or not module:
            continue
        for entity, guaranteed in contract.entities.items():
            yield Edge(me, f"entity:{module}.{entity}", "depends_on")
            for field_name in guaranteed.fields:
                yield Edge(me, f"field:{module}.{entity}.{field_name}", "depends_on")
        yield from (Edge(me, f"action:{module}.{a}", "depends_on") for a in contract.actions)
        for event in contract.events:
            yield from _event(f"{module}.{event}")
            yield Edge(me, f"event:{module}.{event}", "depends_on")


# Entities, fields and their links as the database really holds them. `declared` tells what
# schema sync built (it leaves a note on each table and column) from what someone added by hand.
def from_database(owner_conn: psycopg.Connection[Any]) -> Structure:
    tables = read_structure(owner_conn)
    return Structure.of([part for key, table in tables.items() for part in _table(key, table)])


def _table(table_key: str, table: Table) -> Iterator[Node | Edge]:
    key = table_key.removeprefix("m_")
    me = f"entity:{key}"
    declared = (table.comment or "").startswith("rights:")
    yield Node(me, "entity", table_key, "", _props(entity=key, declared=declared))
    targets = {link.column: link.target.removeprefix("m_") for link in table.foreign_keys.values()}
    for name, column in table.columns.items():
        if name == "id" or name in SYSTEM_FIELD_TYPES:
            continue
        noted, target = _noted(column), targets.get(name)
        if noted.get("type") == "parent":
            yield Edge(f"entity:{target}", me, "owns")
            continue
        props = _props(
            entity=key,
            sql_type=column.type,
            to=target,
            generated=column.generated is not None,
            declared=bool(noted),
        )
        yield Node(f"field:{key}.{name}", "field", f"{table_key}.{name}", "", props)
        yield Edge(me, f"field:{key}.{name}", "has")
        yield Edge(f"field:{key}.{name}", f"entity:{target}", "references")


def _noted(column: Column) -> dict[str, Any]:
    try:
        noted = json.loads(column.comment or "{}")
    except ValueError:
        return {}
    return noted if isinstance(noted, dict) else {}


# Sentences for everything the manifests declare and the database does not hold as declared,
# and for what sits in a module's schema without schema sync having put it there. Leftovers
# (what an earlier manifest declared) are fine.
def drift(declared: Structure, actual: Structure) -> list[str]:
    return [*_missing(declared, actual), *_by_hand(declared, actual)]


def _missing(declared: Structure, actual: Structure) -> Iterator[str]:
    for node in declared.nodes.values():
        name = f"„{node.label}“ ({node.id.partition(':')[2]})"
        real = actual.nodes.get(node.id)
        if node.kind == "entity" and real is None:
            yield f"Für {name} gibt es in der Datenbank keine Tabelle."
        if node.kind != "field" or f"entity:{node.props['entity']}" not in actual.nodes:
            continue
        if real is None:
            yield f"Das Feld {name} fehlt in der Datenbank."
            continue
        wanted, found = node.props["sql_type"], real.props["sql_type"]
        if wanted != found:
            yield f"Das Feld {name} hat in der Datenbank den Typ {found} statt {wanted}."
        if node.props.get("to") != real.props.get("to"):
            linked = real.props.get("to") or "nichts"
            yield (
                f"Das Feld {name} ist in der Datenbank mit {linked} verknüpft "
                f"statt mit {node.props.get('to') or 'nichts'}."
            )
        if bool(node.props.get("formula")) != bool(real.props.get("generated")):
            yield f"Das Feld {name} wird in der Datenbank anders berechnet als beschrieben."
    for edge in declared.edges.values():
        both = edge.src in actual.nodes and edge.dst in actual.nodes
        parent_link = edge.kind == "owns" and edge.src.startswith("entity:") and both
        if parent_link and str(edge) not in actual.edges:
            child, parent = edge.dst.partition(":")[2], edge.src.partition(":")[2]
            yield f"In der Datenbank gehört {child} nicht zu {parent}."


def _by_hand(declared: Structure, actual: Structure) -> Iterator[str]:
    for node in actual.nodes.values():
        if node.id in declared.nodes or node.props.get("declared"):
            continue
        what = "die Tabelle" if node.kind == "entity" else "die Spalte"
        yield (
            f"In der Datenbank gibt es {what} {node.label}, die kein Modul beschreibt "
            "und die nicht von der Plattform angelegt wurde."
        )


def diff(before: Structure | None, after: Structure) -> dict[str, dict[str, list[str]]]:
    return {
        "nodes": _changes(before.nodes if before else {}, after.nodes),
        "edges": _changes(before.edges if before else {}, after.edges),
    }


def _changes(before: Mapping[str, Any], after: Mapping[str, Any]) -> dict[str, list[str]]:
    return {
        "added": sorted(after.keys() - before.keys()),
        "removed": sorted(before.keys() - after.keys()),
        "changed": sorted(key for key in after.keys() & before.keys() if after[key] != before[key]),
    }


_POSITIONS = "select id::text, name, description from platform.position order by name"
_RULES = """
select position_id::text, entity, read::text, write::text, "create"::text, "delete"::text,
       hidden_fields
from platform.position_rule order by 1, 2
"""
_LATEST = "select structure from graph.version order by number desc limit 1"
_NODES = """
insert into graph.node (id, kind, layer, label, text, props, audience)
select id, kind, 'structure', label, text, props, audience
from jsonb_to_recordset(%s)
    as new (id text, kind text, label text, text text, props jsonb, audience jsonb)
on conflict (id) do update
set kind = excluded.kind, label = excluded.label, text = excluded.text, props = excluded.props,
    audience = excluded.audience
where (graph.node.kind, graph.node.label, graph.node.text, graph.node.props, graph.node.audience)
    is distinct from
      (excluded.kind, excluded.label, excluded.text, excluded.props, excluded.audience)
"""
_VANISHED = """
delete from graph.node where layer = 'structure' and id <> all(%s)
returning id, label, curated
"""
_EDGES = """
insert into graph.edge (src, dst, kind, props)
select src, dst, kind, props
from jsonb_to_recordset(%s) as new (src text, dst text, kind text, props jsonb)
"""
_VERSION = """
insert into graph.version (publish_id, structure, diff) values (%s, %s, %s)
on conflict (publish_id) do update set structure = excluded.structure, diff = excluded.diff
"""


# Replaces the structure layer by what `manifests` declare, after checking that the database
# holds it. The meaning people wrote stays with its node; where the node is gone the meaning
# is kept in the version's difference, so nothing is lost silently.
def rebuild(
    owner_conn: psycopg.Connection[Any],
    manifests: Mapping[str, Manifest],
    publish_id: str,
    capabilities: Mapping[str, Capability] | None = None,
) -> Rebuilt:
    declared = build(manifests, capabilities)
    problems = drift(declared, from_database(owner_conn))
    if problems:
        raise Drift(problems)
    with owner_conn.transaction(), owner_conn.cursor(row_factory=dict_row) as cursor:
        structure = Structure.of(
            [*declared.nodes.values(), *declared.edges.values(), *_positions(cursor)]
        )
        latest = cursor.execute(_LATEST).fetchone()
        difference = diff(Structure.read(latest["structure"]) if latest else None, structure)
        nodes = [
            asdict(node) | {"audience": {} if node.kind in ADMIN_KINDS else {"everyone": True}}
            for node in structure.nodes.values()
        ]
        cursor.execute(_NODES, (Jsonb(nodes),))
        vanished = cursor.execute(_VANISHED, (list(structure.nodes),)).fetchall()
        lost = [dict(row) for row in vanished if row["curated"]]
        cursor.execute("delete from graph.edge where kind = any(%s)", (list(EDGE_KINDS),))
        cursor.execute(_EDGES, (Jsonb(structure.document()["edges"]),))
        difference["lost_meaning"] = lost
        cursor.execute(_VERSION, (publish_id, Jsonb(structure.document()), Jsonb(difference)))
    return Rebuilt(structure, difference, lost)


def _positions(cursor: psycopg.Cursor[dict[str, Any]]) -> Iterator[Node | Edge]:
    for row in cursor.execute(_POSITIONS).fetchall():
        yield Node(f"position:{row['id']}", "position", row["name"], row["description"])
    for row in cursor.execute(_RULES).fetchall():
        rule = _props(
            read=row["read"],
            write=row["write"],
            create=row["create"],
            delete=row["delete"],
            hidden=row["hidden_fields"],
        )
        yield Edge(f"position:{row['position_id']}", f"entity:{row['entity']}", "can", rule)
