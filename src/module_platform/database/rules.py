from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from psycopg import sql

from module_platform.manifest.entities import entity_key
from module_platform.manifest.expressions import condition_to_sql, parse
from module_platform.manifest.models import Entity, Manifest, Rule, group_parts

PREFIX = "__rule_"
# PostgreSQL cuts every name after this many bytes
NAME_BYTES = 63
_SAID = 10
Columns = Callable[[str], sql.Composable]


# A name PostgreSQL keeps whole: a longer one keeps its start and a digest of all of it.
def fitted(name: str) -> str:
    if len(name) <= NAME_BYTES:
        return name
    return f"{name[: NAME_BYTES - 9]}_{hashlib.sha256(name.encode()).hexdigest()[:8]}"


# How the names of an entity's rules begin; a long entity name is cut and keeps a digest.
def rule_stem(entity: str) -> str:
    room = NAME_BYTES - len(PREFIX) - _SAID
    if len(entity) > room:
        entity = f"{entity[: room - 9]}_{hashlib.sha256(entity.encode()).hexdigest()[:8]}"
    return entity + PREFIX


# The name of a rule's constraint, index or trigger: the entity and what the rule says, so a new
# message keeps the name and a changed rule gets a new one.
def rule_name(entity: str, rule: Rule) -> str:
    said = json.dumps(rule.model_dump(exclude={"message", "field"}), sort_keys=True)
    return f"{rule_stem(entity)}{hashlib.sha256(said.encode()).hexdigest()[:_SAID]}"


@dataclass(frozen=True)
class Built:
    name: str
    create: tuple[sql.Composable, ...]
    # a query answering whether records that exist already break the rule; None when the rule
    # only holds for what is written from now on
    broken: sql.Composable | None


# What the platform's code made of a rule, as a digest: a platform that writes it differently
# renews it (database/sync.py).
def digest(made: Built) -> str:
    return hashlib.sha256(repr(made.create).encode()).hexdigest()


def _column(alias: str) -> Columns:
    return lambda name: sql.SQL(alias + ".{}").format(sql.Identifier(name))


def _where(rule: Rule, columns: Columns) -> sql.Composable:
    return condition_to_sql(parse(rule.where), columns) if rule.where else sql.SQL("true")


def build(manifests: Mapping[str, Manifest], key: str, rule: Rule) -> Built:
    module, _, name = key.partition(".")
    entity = manifests[module].entities[name]
    table = sql.Identifier(f"m_{module}", name)
    rule_id = rule_name(name, rule)
    return _BUILDERS[rule.kind](manifests, module, entity, table, rule_id, rule)


def _unique(
    manifests: Mapping[str, Manifest],
    module: str,
    entity: Entity,
    table: sql.Identifier,
    name: str,
    rule: Rule,
) -> Built:
    columns = sql.SQL(", ").join(map(sql.Identifier, rule.unique))
    filled = sql.SQL(" and ").join(
        sql.SQL("{} is not null").format(sql.Identifier(field)) for field in rule.unique
    )
    where = _where(rule, sql.Identifier)
    return Built(
        name,
        (
            sql.SQL("create unique index {} on {} ({}) where {}").format(
                sql.Identifier(name), table, columns, where
            ),
        ),
        sql.SQL(
            "select exists (select 1 from {} where {} and {} group by {} having count(*) > 1)"
        ).format(table, where, filled, columns),
    )


def _range(entity: Entity, rule: Rule, columns: Columns) -> sql.Composable:
    span = rule.no_overlap
    start = columns(span.start)
    end = columns(span.end) if span.end else start
    kind = "daterange" if _type(entity, span.start) == "date" else "tstzrange"
    bounds = "[]" if kind == "daterange" else "[)"
    return sql.SQL("{}({}, greatest(coalesce({}, {}), {}), {})").format(
        sql.SQL(kind), start, end, start, start, sql.Literal(bounds)
    )


def _no_overlap(
    manifests: Mapping[str, Manifest],
    module: str,
    entity: Entity,
    table: sql.Identifier,
    name: str,
    rule: Rule,
) -> Built:
    span = rule.no_overlap
    started = sql.SQL("{} is not null and {}")
    same = [sql.SQL("{} with =").format(sql.Identifier(field)) for field in span.per]
    pairs = [sql.SQL("a.{0} = b.{0}").format(sql.Identifier(field)) for field in span.per] + [
        sql.SQL("{} && {}").format(
            _range(entity, rule, _column("a")), _range(entity, rule, _column("b"))
        )
    ]
    return Built(
        name,
        (
            sql.SQL("alter table {} add constraint {} exclude using gist ({}) where ({})").format(
                table,
                sql.Identifier(name),
                sql.SQL(", ").join(
                    [*same, sql.SQL("{} with &&").format(_range(entity, rule, sql.Identifier))]
                ),
                started.format(sql.Identifier(span.start), _where(rule, sql.Identifier)),
            ),
        ),
        sql.SQL(
            "select exists (select 1 from {} a join {} b on a.id < b.id and {} where {} and {})"
        ).format(
            table,
            table,
            sql.SQL(" and ").join(pairs),
            started.format(
                sql.SQL("a.{}").format(sql.Identifier(span.start)), _where(rule, _column("a"))
            ),
            started.format(
                sql.SQL("b.{}").format(sql.Identifier(span.start)), _where(rule, _column("b"))
            ),
        ),
    )


def _check(
    manifests: Mapping[str, Manifest],
    module: str,
    entity: Entity,
    table: sql.Identifier,
    name: str,
    rule: Rule,
) -> Built:
    condition = condition_to_sql(parse(rule.check), sql.Identifier)
    return Built(
        name,
        (
            sql.SQL("alter table {} add constraint {} check ({}) not valid").format(
                table, sql.Identifier(name), condition
            ),
            sql.SQL("alter table {} validate constraint {}").format(table, sql.Identifier(name)),
        ),
        sql.SQL("select exists (select 1 from {} where not ({}))").format(table, condition),
    )


def _key(entity: Entity, key: str, columns: Columns) -> sql.Composable:
    period, field = group_parts(key)
    if period is None:
        return columns(field)
    return sql.SQL("date_trunc({}, {})::date").format(sql.Literal(period), columns(field))


def _limit(
    manifests: Mapping[str, Manifest], module: str, entity: Entity, rule: Rule
) -> sql.Composable:
    most = rule.capacity.max
    if not isinstance(most, str):
        return sql.Literal(Decimal(str(most)))
    head, _, tail = most.partition(".")
    if head == "settings":
        default = manifests[module].settings[tail].default
        return sql.SQL(
            "coalesce((select (s.value #>> '{{}}')::numeric from platform.setting s "
            "where s.scope = {} and s.key = {}), {})"
        ).format(
            sql.Literal(module),
            sql.Literal(tail),
            sql.Literal(None if default is None else Decimal(str(default))),
        )
    target = entity_key(module, entity.fields[head].to or "")
    target_module, _, target_name = target.partition(".")
    return sql.SQL("(select r.{} from {} r where r.id = new.{})").format(
        sql.Identifier(tail),
        sql.Identifier(f"m_{target_module}", target_name),
        sql.Identifier(head),
    )


# Kept by a trigger: within one group (the same machine on the same day) the records' values may
# add up to at most the limit. Writes into one group wait for each other, so two at the same
# moment cannot both slip under the limit.
def _capacity(
    manifests: Mapping[str, Manifest],
    module: str,
    entity: Entity,
    table: sql.Identifier,
    name: str,
    rule: Rule,
) -> Built:
    capacity = rule.capacity
    keys = {
        alias: [_key(entity, key, _column(alias)) for key in capacity.per]
        for alias in ("new", "old", "t")
    }

    def row(alias: str) -> sql.Composable:
        return sql.SQL("({})").format(sql.SQL(", ").join(keys[alias]))

    def part(alias: str) -> sql.Composable:
        if capacity.sum:
            return sql.SQL("coalesce({}.{}, 0)").format(
                sql.SQL(alias), sql.Identifier(capacity.sum)
            )
        return sql.SQL("1")

    total = (
        sql.SQL("coalesce(sum(t.{}), 0)").format(sql.Identifier(capacity.sum))
        if capacity.sum
        else sql.SQL("count(*)")
    )
    function = sql.Identifier(f"m_{module}", name)
    body = sql.SQL(
        "create or replace function {function}() returns trigger language plpgsql "
        "security definer set search_path = pg_catalog, pg_temp as $rule$\n"
        "declare total numeric; most numeric;\nbegin\n"
        "if not ({where_new}) or {empty} then return new; end if;\n"
        "if tg_op = 'UPDATE' and ({where_old}) and {row_old} is not distinct from {row_new} "
        "and {part_new} <= {part_old} then return new; end if;\n"
        "perform pg_advisory_xact_lock(hashtextextended({name} || chr(31) || "
        "concat_ws(chr(31), {texts}), 0));\n"
        "select {total} into total from {table} t "
        "where {row_t} = {row_new} and t.id <> new.id and ({where_t});\n"
        "total := total + {part_new};\nmost := {limit};\n"
        "if most is not null and total > most then raise exception using "
        "errcode = 'check_violation', constraint = {name}, message = {name}, "
        "detail = json_build_object('total', total, 'max', most)::text; end if;\n"
        "return new;\nend $rule$"
    ).format(
        function=function,
        where_new=_where(rule, _column("new")),
        where_old=_where(rule, _column("old")),
        where_t=_where(rule, _column("t")),
        empty=sql.SQL(" or ").join(sql.SQL("{} is null").format(k) for k in keys["new"]),
        row_old=row("old"),
        row_new=row("new"),
        row_t=row("t"),
        part_new=part("new"),
        part_old=part("old"),
        texts=sql.SQL(", ").join(sql.SQL("{}::text").format(k) for k in keys["new"]),
        name=sql.Literal(name),
        total=total,
        table=table,
        limit=_limit(manifests, module, entity, rule),
    )
    trigger = sql.SQL(
        "create or replace trigger {} before insert or update on {} "
        "for each row execute function {}()"
    ).format(sql.Identifier(name), table, function)
    return Built(name, (body, trigger), None)


_BUILDERS = {"unique": _unique, "no_overlap": _no_overlap, "check": _check, "capacity": _capacity}


# Takes away whatever a rule of that name built: an index, a constraint, or a trigger.
def drop(module: str, table: sql.Identifier, name: str) -> tuple[sql.Composable, ...]:
    named, schema = sql.Identifier(name), f"m_{module}"
    return (
        sql.SQL("alter table {} drop constraint if exists {}").format(table, named),
        sql.SQL("drop index if exists {}").format(sql.Identifier(schema, name)),
        sql.SQL("drop trigger if exists {} on {}").format(named, table),
        sql.SQL("drop function if exists {}()").format(sql.Identifier(schema, name)),
    )


def _type(entity: Entity, field: str) -> str:
    spec = entity.fields.get(field)
    return spec.type if spec else "ref"


def detail(text: str | None) -> dict[str, Any]:
    try:
        found = json.loads(text or "{}")
    except ValueError:
        return {}
    return found if isinstance(found, dict) else {}
