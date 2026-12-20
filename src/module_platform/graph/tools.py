from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from html import escape
from time import perf_counter
from typing import Any

from psycopg import sql
from psycopg.types.json import Jsonb

from module_platform.activity.recorder import NODE, Thing, record
from module_platform.data import query
from module_platform.data.errors import Invalid, NotFound
from module_platform.data.query import Values
from module_platform.data.records import Records
from module_platform.data.session import Session
from module_platform.graph import access
from module_platform.graph.knowledge import Ref
from module_platform.graph.structure import DEPENDS, FOLLOWS
from module_platform.settings import load_settings

CURATED = {"description": str, "synonyms": list, "rules": list}
# ts_headline marks the found words with these; they become <b> after the text is escaped
_MARKS = ("\x02", "\x03")
_SIMILAR = "select set_config('pg_trgm.word_similarity_threshold', %s, true)"
# One result per document: the document itself or its best passage. A text that holds the words
# scores in the upper half (by how well), a label that only looks like them in the lower half.
_SEARCH = """
with asked as (select to_tsquery('graph.german', {words}) as words),
found as (
    select distinct on (coalesce(n.props ->> 'document', n.id))
           n.id, n.kind, n.layer, n.label, n.text, n.props,
           case when n.search @@ asked.words then 0.5 + ts_rank_cd(n.search, asked.words, 32) / 2
                else word_similarity({q}, n.label) / 2 end as score
    from {nodes} n, asked
    where (n.search @@ asked.words or {q} <%% n.label) and {kinds}
      and not (n.kind = 'record' and (n.props ? 'deleted' or n.props ->> 'entity' = any({veiled})))
    order by coalesce(n.props ->> 'document', n.id), score desc
)
select found.id, found.kind, found.layer, found.label, found.props, found.score::float,
       ts_headline('graph.german', case when found.text = '' then found.label else found.text end,
                   asked.words, {options}) as snippet
from found, asked order by found.score desc, found.id limit {limit}
"""
_TITLES = "(select {}::text as entity, id::text from {} where {} limit {})"
_NODE = (
    "select n.id, n.kind, n.layer, n.label, n.text, n.props, n.curated from {} n where n.id = {}"
)
_LINKED = """
select e.kind as edge, n.id, n.kind, n.label, n.props, left(n.text, {excerpt}) as text
from graph.edge e join {nodes} n on n.id = e.{far}
where e.{near} = {id} order by e.kind, n.label, n.id limit {limit}
"""
_NEAR = """
with recursive walk (id, depth) as (
    select n.id, 0 from {nodes} n where n.id = {start}
    union
    select n.id, w.depth + 1
    from walk w
    join graph.edge e on e.src = w.id or e.dst = w.id
    join {nodes} n on n.id = case when e.src = w.id then e.dst else e.src end
    where w.depth < {depth}
)
select n.id, n.kind, n.label, n.props, min(w.depth) as depth
from walk w join {nodes} n on n.id = w.id
where w.depth = 0 or {kinds}
group by n.id, n.kind, n.label, n.props order by depth, n.kind, n.label, n.id limit {limit}
"""
_BETWEEN = "select src, dst, kind from graph.edge where src = any({ids}) and dst = any({ids})"
# Breadth first from one end, then back from the other along edges that lead one step closer:
# what comes out are the edges of the shortest paths.
_PATH = """
with recursive walk (id, depth) as (
    select n.id, 0 from {nodes} n where n.id = {a}
    union
    select n.id, w.depth + 1
    from walk w
    join graph.edge e on e.src = w.id or e.dst = w.id
    join {nodes} n on n.id = case when e.src = w.id then e.dst else e.src end
    where w.depth < {depth}
),
reached as (select id, min(depth) as depth from walk group by id),
back (id, depth, via, src, dst, kind) as (
    select r.id, r.depth, null::text, null::text, null::text, null::text
    from reached r where r.id = {b}
    union
    select closer.id, closer.depth, k.id, e.src, e.dst, e.kind
    from back k
    join graph.edge e on e.src = k.id or e.dst = k.id
    join reached closer on closer.depth = k.depth - 1
        and closer.id = case when e.src = k.id then e.dst else e.src end
)
select k.id, k.depth, k.via, k.src, k.dst, k.kind as edge, n.kind, n.label, n.props
from back k join {nodes} n on n.id = k.id order by k.depth desc, k.kind, k.id
"""
# Everything that stops working or changes its meaning when the node changes: what the node
# consists of and gives out (`part`), and whatever depends on any of that, and on those in turn.
# Then, for telling where each of them sits, the entities and modules that hold them, last.
_IMPACT = """
with recursive hit (id, depth, part) as (
    select n.id, 0, true from {nodes} n where n.id = {start}
    union
    select n.id, h.depth + 1, next.part
    from hit h
    join lateral (
        select e.src as id, false as part from graph.edge e
        where e.dst = h.id and e.kind = any({depends})
        union all
        select e.dst, true from graph.edge e
        where e.src = h.id and e.kind = any({follows}) and h.part
    ) next on true
    join {nodes} n on n.id = next.id
    where h.depth < {depth}
),
holder (id) as (
    select e.src from hit h join graph.edge e on e.dst = h.id and e.kind in ('has', 'owns')
    union
    select e.src from holder h join graph.edge e on e.dst = h.id and e.kind in ('has', 'owns')
)
select n.id, n.kind, n.label, n.props, min(found.depth) as depth
from (select id, depth from hit union all select id, null from holder) found
join {nodes} n on n.id = found.id
group by n.id, n.kind, n.label, n.props order by depth nulls last, n.kind, n.label, n.id
limit {limit}
"""
_MAP = """
select m.id as module, m.label as module_label, e.id, e.label, e.props ->> 'entity' as entity,
       (select count(*) from graph.edge f join {nodes} x on x.id = f.dst
        where f.src = e.id and f.kind = 'has') as fields
from {nodes} m
join graph.edge o on o.src = m.id and o.kind = 'owns'
join {nodes} e on e.id = o.dst and e.kind = 'entity'
where m.kind = 'module' order by m.label, m.id, e.label, e.id
"""
_MAP_LINKS = """
select 'entity:' || (f.props ->> 'entity') as src, t.id as dst, e.kind, f.label
from graph.edge e join {nodes} f on f.id = e.src join {nodes} t on t.id = e.dst
where e.kind = 'references'
union all
select p.id, c.id, e.kind, c.label
from graph.edge e join {nodes} p on p.id = e.src join {nodes} c on c.id = e.dst
where e.kind = 'owns' and p.kind = 'entity'
order by 1, 2
"""
_COUNT = "select {}::text as entity, count(*) as records from {}"
_CURATE = """
update graph.node set curated = %s where id = %s and layer = 'structure'
returning label, (select curated from graph.node where id = %s) as before
"""


# One search over everything the person may see: what the graph holds as text (documents and
# their passages, notes, conversations, insights, the structure with its meaning) and the titles
# of records, ranked together. `kinds` narrows it to kinds of nodes; `document` covers passages.
def search(
    session: Session, q: str, kinds: Sequence[str] | None = None, limit: int | None = None
) -> dict[str, Any]:
    tunables, started = load_settings().graph, perf_counter()
    words = re.findall(r"[^\W_]+", q)[: tunables.search_words]
    wanted = {*(kinds or ()), *(("passage",) if "document" in (kinds or ()) else ())}
    most = min(limit or tunables.search_limit, tunables.search_max_limit)
    found: dict[str, dict[str, Any]] = {}
    # a record found by its title and by its words is one hit: the better score, the words
    for hit in (*_titled(session, q, words, wanted), *_texts(session, q, words, wanted, most)):
        known = found.get(hit["id"], hit)
        found[hit["id"]] = hit | {"score": max(hit["score"], known["score"])}
    # the best first; of two alike, what the organization knows before how it is built
    best = sorted(found.values(), key=lambda hit: (-hit["score"], hit["layer"] == "structure"))
    results = best[:most]
    attrs = {"q": q, "kinds": sorted(kinds or ()), "results": len(results)}
    record(session, "search", attrs=attrs, duration_ms=_since(started))
    return {"results": results}


def _texts(
    session: Session, q: str, words: Sequence[str], kinds: set[str], limit: int
) -> list[dict[str, Any]]:
    tunables = load_settings().graph
    if not words:
        return []
    values = Values()
    # a record whose words hold something veiled from the person is found by its title only
    options = (
        f"MaxFragments=1, MaxWords={tunables.snippet_words}, "
        f"MinWords={max(tunables.snippet_words // 3, 1)}, "
        f'StartSel="{_MARKS[0]}", StopSel="{_MARKS[1]}"'
    )
    statement = sql.SQL(_SEARCH).format(
        nodes=access.nodes(session, values),
        words=values.add(" & ".join(f"{word}:*" for word in words)),
        q=values.add(q),
        kinds=sql.SQL("n.kind = any({})").format(values.add(sorted(kinds)))
        if kinds
        else query.TRUE,
        options=values.add(options),
        veiled=values.add(sorted(access.veiled(session))),
        limit=values.add(limit),
    )
    session.execute(_SIMILAR, (str(tunables.word_similarity),))
    rows = access.seen(session, session.execute(statement, values).fetchall())
    links = _links(session, rows)
    return [
        {
            "id": row["id"],
            "kind": row["kind"],
            "layer": row["layer"],
            "label": row["label"],
            "snippet": escape(row["snippet"]).replace(_MARKS[0], "<b>").replace(_MARKS[1], "</b>"),
            "score": round(row["score"], 3),
            "link": links[row["id"]],
        }
        for row in rows
    ]


# Records by title and search fields, through the data layer's own search: its rights, its
# hidden fields, and a word found inside a longer one. They hold the words, so they score in
# the upper half: by the share of the title that was typed. A record is also in the graph
# with the words of its fields; of the two hits the better one is kept.
def _titled(
    session: Session, q: str, words: Sequence[str], kinds: set[str]
) -> list[dict[str, Any]]:
    tunables, schema = load_settings().graph, session.setup.schema
    if not words or (kinds and "record" not in kinds):
        return []
    values = Values()
    per_entity = values.add(tunables.search_per_entity)
    parts = []
    for key, info in schema.entities.items():
        held = session.access(info)
        fields = {name: spec for name, spec in info.fields.items() if name not in held.hidden}
        # what belongs to a record (an offer's lines) is found with the record
        whole = held.read and not info.spec.parent
        if whole and any(name in fields for name in schema.search_fields(info)):
            matching = query.search(
                schema, info, fields, q, tunables.search_words, values, session.access
            )
            parts.append(sql.SQL(_TITLES).format(values.add(key), info.table, matching, per_entity))
    if not parts:
        return []
    rows = session.execute(sql.SQL(" union all ").join(parts), values).fetchall()
    known = access.record_titles(session, rows)
    typed = [word.casefold() for word in words]
    return [
        {
            "id": Ref(entity, record).node,
            "kind": "record",
            "layer": "knowledge",
            "label": title,
            "snippet": escape(schema.entities[entity].spec.label.one),
            "score": round(0.5 + _share(typed, title) / 2, 3),
            "link": _opened(session, _record_link(entity, record)),
        }
        for (entity, record), title in known.items()
    ]


def _share(words: Sequence[str], title: str) -> float:
    name = title.casefold()
    return min(1.0, sum(len(w) for w in words if w in name) / max(len(name.replace(" ", "")), 1))


# A link into a module the person does not open leads nowhere: the chat names the place as text.
def _opened(session: Session, link: dict[str, str] | None) -> dict[str, str] | None:
    return None if link and "module" in link and not session.opens(link["module"]) else link


def _record_link(entity: str, record: str) -> dict[str, str]:
    module, _, name = entity.partition(".")
    return {"kind": "record", "module": module, "entity": name, "id": record}


def _entity_link(session: Session, row: Mapping[str, Any]) -> dict[str, str] | None:
    module, _, name = row["props"].get("entity", "").partition(".")
    return {"kind": "entity", "module": module, "entity": name} if name else None


def _module_link(session: Session, row: Mapping[str, Any]) -> dict[str, str] | None:
    manifest = session.setup.schema.manifests.get(row["props"].get("module", ""))
    if manifest is None or manifest.navigation is None:
        return None
    return {
        "kind": "screen",
        "module": manifest.module,
        "screen": manifest.navigation.items[0].screen,
    }


def _screen_link(session: Session, row: Mapping[str, Any]) -> dict[str, str]:
    module, _, screen = row["id"].partition(":")[2].partition(".")
    return {"kind": "screen", "module": module, "screen": screen}


# Where a click on a node of the structure leads.
_STRUCTURE_LINKS: dict[str, Callable[[Session, Mapping[str, Any]], dict[str, str] | None]] = {
    "module": _module_link,
    "entity": _entity_link,
    "field": _entity_link,
    "action": _entity_link,
    "screen": _screen_link,
}


# Knowledge leads to the first record it belongs to that the person may see, a document
# without one to its file.
def _links(session: Session, rows: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    holders = {row["id"]: row["props"].get("document", row["id"]) for row in rows}
    bound = session.execute(
        "select node, entity, record::text as id from graph.bound where node = any(%s) "
        "order by node, entity, record",
        (list(holders.values()),),
    ).fetchall()
    known = access.record_titles(session, bound)
    first: dict[str, dict[str, str]] = {}
    for row in bound:
        if (row["entity"], row["id"]) in known:
            first.setdefault(row["node"], _record_link(row["entity"], row["id"]))
    links = {}
    for row in rows:
        holder = holders[row["id"]]
        file = (
            {"kind": "file", "id": holder.partition(":")[2]}
            if holder.startswith("document:")
            else None
        )
        structure = _STRUCTURE_LINKS.get(row["kind"], lambda session, row: None)
        links[row["id"]] = _opened(session, first.get(holder) or file or structure(session, row))
    return links


# One node with everything tied to it. For a record (`record:offers.offer:<id>`) that is the
# whole of what is known about it: the record itself, what refers to it in other modules, and
# the files, notes and passages attached to it, about it or naming it.
def describe(session: Session, node_id: str) -> dict[str, Any]:
    started = perf_counter()
    told = _described(session, node_id)
    found = len(told["out"]) + len(told["in"])
    _asked(session, "describe", started, node_id, found, label=told["node"]["label"])
    return told


def _described(session: Session, node_id: str) -> dict[str, Any]:
    tunables = load_settings().graph
    values = Values()
    nodes = access.nodes(session, values)
    node = session.execute(sql.SQL(_NODE).format(nodes, values.add(node_id)), values).fetchone()
    known = _record(session, node_id) if node_id.startswith("record:") else {}
    if node is None and not known:
        raise NotFound("Das gibt es im Wissen nicht (mehr) oder du darfst es nicht sehen.")
    node = (node and access.seen(session, [node])[0]) or {
        "id": node_id,
        "kind": "record",
        "layer": "knowledge",
        "label": known["record"]["_title"],
        "text": "",
        "props": {"entity": known["record"].entity, "record": known["record"]["id"]},
        "curated": {},
    }
    sides = {}
    for side, near, far in (("out", "src", "dst"), ("in", "dst", "src")):
        statement = sql.SQL(_LINKED).format(
            nodes=nodes,
            near=sql.Identifier(near),
            far=sql.Identifier(far),
            id=values.add(node_id),
            excerpt=values.add(tunables.excerpt_chars),
            limit=values.add(tunables.max_nodes),
        )
        rows = access.seen(session, session.execute(statement, values).fetchall())
        sides[side] = [
            {
                "kind": row["edge"],
                "node": _brief(row) | ({"text": row["text"]} if row["text"] else {}),
            }
            for row in rows
        ]
    return {"node": node, **sides, **known, **_counted(session, node)}


# How many records of an entity the person sees.
def _counted(session: Session, node: Mapping[str, Any]) -> dict[str, int]:
    info = session.setup.schema.entities.get(node["props"].get("entity", ""))
    if node["kind"] != "entity" or info is None or not session.access(info).read:
        return {}
    return {"records": Records(session, info).count()}


# The record as the data layer gives it to this person, and how many records of other
# entities point at it.
def _record(session: Session, node_id: str) -> dict[str, Any]:
    schema = session.setup.schema
    ref = Ref.parse(node_id.partition(":")[2])
    info = schema.entities.get(ref.entity)
    if info is None or not session.access(info).read:
        return {}
    try:
        found = Records(session, info).get(ref.id)
    except NotFound:
        return {}
    related = [
        {
            "module": user.module,
            "entity": user.name,
            "via": field,
            "label": user.spec.label.many,
            "total": Records(session, user).count({field: ref.id}),
        }
        for user, field in schema.referencing.get(info.key, ())
        if session.access(user).read and field not in session.access(user).hidden
    ]
    return {"record": found, "related": related}


def _brief(row: Mapping[str, Any]) -> dict[str, Any]:
    return {"id": row["id"], "kind": row["kind"], "label": row["label"]}


def _asked(
    session: Session, tool: str, started: float, node_id: str, results: int, **told: Any
) -> None:
    record(
        session,
        "graph.asked",
        objects=[Thing(NODE, node_id)],
        attrs={"tool": tool, "id": node_id, "results": results, **told},
        duration_ms=_since(started),
    )


# The log names a node the way people do, so its label goes in with the step.
def _label(rows: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    return {"label": rows[0]["label"]} if rows else {}


def _since(started: float) -> int:
    return round((perf_counter() - started) * 1000)


def _graph(
    session: Session, rows: Sequence[dict[str, Any]], edges: Iterable[Mapping[str, Any]]
) -> dict[str, Any]:
    return {
        "nodes": [_brief(row) for row in access.seen(session, list(rows))],
        "edges": [{"src": e["src"], "dst": e["dst"], "kind": e["kind"]} for e in edges],
    }


# What lies around a node, in both directions, up to `depth` steps away; `kinds` keeps only
# those kinds of nodes (and the node itself).
def neighbours(
    session: Session, node_id: str, kinds: Sequence[str] | None = None, depth: int = 1
) -> dict[str, Any]:
    tunables, started = load_settings().graph, perf_counter()
    if not 1 <= depth <= tunables.neighbour_depth:
        raise Invalid(f"Die Tiefe liegt zwischen 1 und {tunables.neighbour_depth}.")
    values = Values()
    statement = sql.SQL(_NEAR).format(
        nodes=access.nodes(session, values),
        start=values.add(node_id),
        depth=values.add(depth),
        kinds=sql.SQL("n.kind = any({})").format(values.add(list(kinds))) if kinds else query.TRUE,
        limit=values.add(tunables.max_nodes),
    )
    rows = session.execute(statement, values).fetchall()
    ids = [row["id"] for row in rows]
    edges = session.execute(sql.SQL(_BETWEEN).format(ids=sql.Placeholder()), (ids, ids)).fetchall()
    _asked(session, "neighbours", started, node_id, len(rows), depth=depth, **_label(rows[:1]))
    return _graph(session, rows, edges)


# The shortest way from one node to another, whatever the direction of the edges.
def path(session: Session, a: str, b: str) -> dict[str, Any]:
    tunables, started = load_settings().graph, perf_counter()
    values = Values()
    statement = sql.SQL(_PATH).format(
        nodes=access.nodes(session, values),
        a=values.add(a),
        b=values.add(b),
        depth=values.add(tunables.path_depth),
    )
    steps = session.execute(statement, values).fetchall()
    here, rows, edges = b, [], []
    for step in steps:
        if step["id"] == here and not step["via"]:
            rows.append(step)
        elif step["via"] == here:
            rows.append(step)
            edges.append(step | {"kind": step["edge"]})
            here = step["id"]
    ends = _label(rows[-1:]) | {"to_label": rows[0]["label"] if rows else None}
    _asked(session, "path", started, a, len(rows), to=b, **ends)
    return _graph(session, rows[::-1], edges[::-1])


def impact(session: Session, node_id: str) -> dict[str, Any]:
    tunables, started = load_settings().graph, perf_counter()
    values = Values()
    statement = sql.SQL(_IMPACT).format(
        nodes=access.nodes(session, values),
        start=values.add(node_id),
        depends=values.add(list(DEPENDS)),
        follows=values.add(list(FOLLOWS)),
        depth=values.add(tunables.impact_depth),
        limit=values.add(tunables.max_nodes),
    )
    rows = session.execute(statement, values).fetchall()
    if not rows:
        raise NotFound("Das gibt es im Wissen nicht (mehr) oder du darfst es nicht sehen.")
    ids = [row["id"] for row in rows]
    kinds = sql.SQL(" and kind = any({})").format(sql.Placeholder())
    between = sql.SQL(_BETWEEN).format(ids=sql.Placeholder()) + kinds
    edges = session.execute(between, (ids, ids, [*DEPENDS, *FOLLOWS])).fetchall()
    _asked(session, "impact", started, node_id, len(rows), **_label(rows[:1]))
    return _graph(session, rows, edges)


# The structure as a map: modules with their entities and the links between entities. An admin
# also reads how many records each entity holds.
def map(session: Session) -> dict[str, Any]:
    started = perf_counter()
    values = Values()
    nodes = access.structure(session, values)
    entities = session.execute(sql.SQL(_MAP).format(nodes=nodes), values).fetchall()
    links = session.execute(sql.SQL(_MAP_LINKS).format(nodes=nodes), values).fetchall()
    counts = _counts(session, [row["entity"] for row in entities]) if session.admin else {}
    modules: dict[str, dict[str, Any]] = {}
    for row in entities:
        module = modules.setdefault(
            row["module"], {"id": row["module"], "label": row["module_label"], "entities": []}
        )
        counted = {"records": counts[row["entity"]]} if row["entity"] in counts else {}
        module["entities"].append(
            {"id": row["id"], "label": row["label"], "fields": row["fields"]} | counted
        )
    record(session, "graph.asked", attrs={"tool": "map", "results": len(entities)},
           duration_ms=_since(started))  # fmt: skip
    return {"modules": list(modules.values()), "links": links}


def _counts(session: Session, keys: Sequence[str]) -> dict[str, int]:
    schema = session.setup.schema
    parts = [
        sql.SQL(_COUNT).format(sql.Literal(key), schema.entities[key].table)
        for key in keys
        if key in schema.entities
    ]
    if not parts:
        return {}
    counted = session.execute(sql.SQL(" union all ").join(parts)).fetchall()
    return {row["entity"]: row["records"] for row in counted}


# The meaning layer: an admin's description, the organization's own words and its rules for a
# node of the structure.
def curate(session: Session, node_id: str, curated: Mapping[str, Any]) -> dict[str, Any]:
    wrong = [
        key
        for key, value in curated.items()
        if not isinstance(value, CURATED.get(key, ()))
        or (isinstance(value, list) and not all(isinstance(item, str) for item in value))
    ]
    if wrong:
        raise Invalid(
            "Zu einem Modul gehören eine Beschreibung (description), eigene Wörter "
            f"(synonyms) und Regeln (rules) als Listen von Texten; „{wrong[0]}“ passt nicht."
        )
    changed = session.execute(_CURATE, (Jsonb(dict(curated)), node_id, node_id)).fetchone()
    if changed is None:
        raise NotFound("Dieses Modul gibt es nicht.")
    record(
        session,
        "meaning.changed",
        objects=[Thing(NODE, node_id)],
        attrs={"label": changed["label"], "before": changed["before"], "after": dict(curated)},
    )
    return _described(session, node_id)
