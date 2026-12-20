from __future__ import annotations

import hashlib
import json
import time
from collections.abc import Callable, Collection, Iterator, Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from functools import partial
from typing import Any, Literal

import psycopg
from psycopg import errors, sql
from psycopg.rows import tuple_row

from module_platform.database import rules
from module_platform.database.introspect import Column, Table, read_structure
from module_platform.manifest.entities import (
    RESERVED_FIELD_NAMES,
    SYSTEM_FIELD_TYPES,
    all_entities,
    entity_key,
    references,
)
from module_platform.manifest.expressions import (
    ExpressionError,
    condition_to_sql,
    fields_used,
    parse,
    to_sql,
)
from module_platform.manifest.models import (
    NUMERIC_TYPES,
    Entity,
    FieldSpec,
    Manifest,
    Rollup,
    Scalar,
    is_word,
)
from module_platform.rights import vocabulary
from module_platform.rights.policies import OPS, POLICIES, narrow, rights_statements, table_of
from module_platform.settings import load_settings

Kind = Literal["additive", "significant", "refused", "leftover"]

SQL_TYPES = {
    "text": "text",
    "longtext": "text",
    "email": "text",
    "phone": "text",
    "url": "text",
    "color": "text",
    "choice": "text",
    "int": "bigint",
    "decimal": "numeric(18,6)",
    "money": "numeric(14,2)",
    "percent": "numeric(7,2)",
    "bool": "boolean",
    "date": "date",
    "datetime": "timestamp with time zone",
    "ref": "uuid",
    "person": "uuid",
    "file": "uuid",
}
_SYSTEM_COLUMNS = sql.SQL(
    "id uuid primary key default uuidv7(), "
    "created_at timestamp with time zone not null default now(), "
    "created_by uuid references platform.person (id), "
    "updated_at timestamp with time zone not null default now(), "
    "updated_by uuid references platform.person (id), "
    "owner uuid references platform.person (id)"
)
_RETYPES = {("text", "longtext"), ("int", "decimal")}
_ROLLUP_TRIGGERS = {
    "rollup_insert": ("insert", "new table as new_rows"),
    "rollup_update": ("update", "old table as old_rows new table as new_rows"),
    "rollup_delete": ("delete", "old table as old_rows"),
}
_PERSON, _FILE = sql.Identifier("platform", "person"), sql.Identifier("platform", "file")


class SyncError(RuntimeError):
    pass


@dataclass(frozen=True)
class PlanItem:
    kind: Kind
    what: str
    reason: str = ""
    statements: tuple[sql.Composable, ...] = field(default=(), repr=False, compare=False)


@dataclass(frozen=True)
class SyncPlan:
    items: tuple[PlanItem, ...]

    def of(self, kind: Kind) -> tuple[PlanItem, ...]:
        return tuple(item for item in self.items if item.kind == kind)

    @property
    def refused(self) -> tuple[str, ...]:
        return tuple(item.reason for item in self.of("refused"))

    @property
    def leftovers(self) -> tuple[str, ...]:
        return tuple(item.what for item in self.of("leftover"))

    @property
    def significant(self) -> bool:
        return bool(self.of("significant"))


@dataclass(frozen=True)
class SyncReport:
    applied: tuple[str, ...]
    leftovers: tuple[str, ...]
    notes: tuple[str, ...]


class SyncRefused(SyncError):
    def __init__(self, plan: SyncPlan) -> None:
        super().__init__("\n".join(plan.refused))
        self.plan = plan


# `proposing`: the modules whose rights proposals may fill gaps, all of them when None. A module
# that stays as it was proposes nothing again, so a position an admin let go stays gone.
def plan(
    owner_conn: psycopg.Connection[Any],
    manifests: Mapping[str, Manifest],
    proposing: Collection[str] | None = None,
) -> SyncPlan:
    return patiently(
        owner_conn,
        "Reading the structure of the database.",
        lambda: SyncPlan(tuple(_Planner(owner_conn, manifests, proposing).items())),
    )


def sync(
    owner_conn: psycopg.Connection[Any],
    manifests: Mapping[str, Manifest],
    proposing: Collection[str] | None = None,
) -> SyncReport:
    planned = plan(owner_conn, manifests, proposing)
    if planned.refused:
        raise SyncRefused(planned)
    changes = [item for item in planned.items if item.statements]
    for item in changes:
        try:
            patiently(owner_conn, item.what, partial(_execute, owner_conn, item.statements))
        except psycopg.Error as error:
            raise SyncError(f"{item.what} The database refused it: {error}") from error
    return SyncReport(
        applied=tuple(item.what for item in changes),
        leftovers=planned.leftovers,
        notes=tuple(item.reason for item in changes if item.reason),
    )


def _execute(conn: psycopg.Connection[Any], statements: tuple[sql.Composable, ...]) -> None:
    for statement in statements:
        conn.execute(statement)


# Reading waits for locks as well: looking at a table that someone alters blocks.
def patiently[T](conn: psycopg.Connection[Any], what: str, work: Callable[[], T]) -> T:
    settings = load_settings().database
    for attempt in range(settings.statement_retries + 1):
        try:
            with conn.transaction():
                conn.execute(
                    "select set_config('lock_timeout', %s, true)",
                    (f"{settings.lock_timeout_ms}ms",),
                )
                return work()
        except (errors.LockNotAvailable, errors.DeadlockDetected) as error:
            if attempt == settings.statement_retries:
                raise SyncError(f"{what} The table stayed locked by others.") from error
            time.sleep(settings.retry_wait_ms * (attempt + 1) / 1000)
    raise AssertionError("unreachable")


@dataclass(frozen=True)
class _Database:
    tables: dict[str, Table]
    schemas: frozenset[str]
    runtime: str
    has_files: bool
    positions: frozenset[str]
    # a module's name for a position, casefolded -> the position (platform.position_alias)
    aliases: dict[str, str]
    rules: frozenset[tuple[str, str]]
    # rule name -> digest of the statements that made it (platform.generated)
    generated: dict[str, str]


def _read(conn: psycopg.Connection[Any]) -> _Database:
    with conn.cursor(row_factory=tuple_row) as cursor:

        def values(query: str) -> list[Any]:
            return [row[0] for row in cursor.execute(query).fetchall()]

        return _Database(
            tables=read_structure(conn),
            schemas=frozenset(values("select nspname from pg_namespace where nspname ~ '^m_'")),
            runtime=values("select auth.runtime_role()")[0],
            has_files=values("select to_regclass('platform.file') is not null")[0],
            positions=frozenset(values("select name from platform.position")),
            aliases={
                name.casefold(): position
                for name, position in cursor.execute(
                    "select a.name, p.name from platform.position_alias a "
                    "join platform.position p on p.id = a.position_id"
                ).fetchall()
            },
            rules=frozenset(
                cursor.execute(
                    "select p.name, r.entity from platform.position_rule r "
                    "join platform.position p on p.id = r.position_id"
                ).fetchall()
            ),
            generated=dict(
                cursor.execute("select name, digest from platform.generated").fetchall()
            ),
        )


class _Planner:
    def __init__(
        self,
        conn: psycopg.Connection[Any],
        manifests: Mapping[str, Manifest],
        proposing: Collection[str] | None,
    ) -> None:
        self.conn = conn
        self.manifests = manifests
        self.proposing = {
            name: manifest
            for name, manifest in manifests.items()
            if proposing is None or name in proposing
        }
        self.entities = all_entities(manifests)
        self.database = _read(conn)

    def items(self) -> Iterator[PlanItem]:
        broken = [_refused(reason) for key in self.entities for reason in self._broken(key)]
        if broken:
            yield from broken
            return
        yield from self._schemas()
        for key, entity in self.entities.items():
            table = self._table(key)
            yield from self._columns(key, entity, table) if table else [self._new(key, entity)]
        for key, entity in self.entities.items():
            yield from self._links(key, entity)
            yield from self._unique(key, entity)
            yield from self._declared_rules(key, entity)
        yield from self._rollups()
        for key in self.entities:
            yield from self._rights(key)
        yield from self._rules()
        yield from self._leftovers()

    def _table(self, key: str) -> Table | None:
        module, _, name = key.partition(".")
        return self.database.tables.get(f"m_{module}.{name}")

    # The manifest check says this in more detail; this keeps a wrong manifest out of the database.
    def _broken(self, key: str) -> Iterator[str]:
        entity, module = self.entities[key], key.partition(".")[0]
        ancestors, parent = [key], entity.parent
        while parent:
            parent_key = f"{module}.{parent}"
            if parent_key not in self.entities or parent_key in ancestors:
                yield f"`{key}` needs a parent `{entity.parent}` that exists and is not its child."
                break
            ancestors.append(parent_key)
            parent = self.entities[parent_key].parent
        for name, target in references(key, entity).items():
            if target not in self.entities:
                yield f"`{name}` of `{key}` references `{target}`, which no module declares."
        for name, spec in entity.fields.items():
            if name in RESERVED_FIELD_NAMES or name == entity.parent:
                yield f"`{name}` of `{key}` is a reserved name; give the field another name."
            child = self.entities.get(f"{module}.{spec.rollup.entity}") if spec.rollup else None
            link = child and (
                child.fields.get(spec.rollup.via or "")
                if spec.rollup.via
                else child.parent == key.partition(".")[2]
            )
            pointing = (
                not spec.rollup
                or not spec.rollup.via
                or (link and link.type == "ref" and entity_key(module, link.to) == key)
            )
            if spec.rollup and not (
                link
                and pointing
                and (spec.rollup.field in child.fields or spec.rollup.op == "count")
            ):
                yield (
                    f"`{name}` of `{key}` must sum up a field of one of its child entities, or "
                    "with `via` of an entity whose ref field points here."
                )
            try:
                if spec.formula:
                    to_sql(parse(spec.formula), sql.Identifier)
            except ExpressionError as error:
                yield f"The formula of `{name}` of `{key}` cannot be used: {error}"

    def _schemas(self) -> Iterator[PlanItem]:
        runtime = sql.Identifier(self.database.runtime)
        for module in sorted({key.partition(".")[0] for key in self.entities}):
            if f"m_{module}" not in self.database.schemas:
                schema = sql.Identifier(f"m_{module}")
                yield PlanItem(
                    "additive",
                    f"New schema m_{module}.",
                    statements=(
                        sql.SQL("create schema {}").format(schema),
                        sql.SQL("grant usage on schema {} to {}").format(schema, runtime),
                    ),
                )

    def _new(self, key: str, entity: Entity) -> PlanItem:
        table, name = table_of(key), key.partition(".")[2]
        parent = entity.parent
        columns = [
            _SYSTEM_COLUMNS,
            *([sql.SQL("{} uuid not null").format(sql.Identifier(parent))] if parent else []),
            *(
                _definition(name, field, spec, spec.required)
                for field, spec in entity.fields.items()
            ),
        ]
        indexes = (
            sql.SQL("create index {} on {} ({})").format(
                sql.Identifier(_name(name, column, "idx")), table, sql.Identifier(column)
            )
            for column in ("owner", "created_at")
        )
        return PlanItem(
            "additive",
            f"New table for {key}.",
            statements=(
                sql.SQL("create table {} ({})").format(table, sql.SQL(", ").join(columns)),
                *([_remember(table, parent, _parent_record(key, entity))] if parent else []),
                *(_remember(table, field, _record(key, s)) for field, s in entity.fields.items()),
                *indexes,
                sql.SQL(
                    "create trigger stamp before insert or update on {} "
                    "for each row execute function auth.stamp()"
                ).format(table),
                sql.SQL("alter table {} enable row level security").format(table),
            ),
        )

    def _columns(self, key: str, entity: Entity, table: Table) -> Iterator[PlanItem]:
        target = table_of(key)
        if entity.parent and _recorded(table.columns.get(entity.parent)).get("type") != "parent":
            yield _refused(
                f"`{key}` already has records without a parent; an entity cannot gain the parent "
                f"`{entity.parent}` later. Declare a new entity instead."
            )
        # formulas last: a new formula may use a field that is added in the same run
        for name, spec in sorted(entity.fields.items(), key=lambda item: bool(item[1].formula)):
            column = table.columns.get(name)
            if column:
                yield from self._changed(key, entity, name, spec, column)
                continue
            filled = spec.required and _constant(spec) is not None
            yield PlanItem(
                "additive",
                f"New field {key}.{name}.",
                reason=""
                if filled or not spec.required
                else f"`{name}` of `{key}` is required, but its column stays optional because "
                "existing records have no value; the data layer asks for it on every write.",
                statements=(
                    sql.SQL("alter table {} add column {}").format(
                        target, _definition(table.name, name, spec, filled)
                    ),
                    _remember(target, name, _record(key, spec)),
                ),
            )

    def _changed(
        self, key: str, entity: Entity, name: str, spec: FieldSpec, column: Column
    ) -> Iterator[PlanItem]:
        table, this, entity_name = table_of(key), sql.Identifier(name), key.partition(".")[2]
        old, new = _recorded(column), _record(key, spec)
        if not old:
            yield _refused(
                f"The table of `{key}` already has a column `{name}` that no module declared; "
                "give the field another name."
            )
            return
        alter = sql.SQL("alter table {} alter column {} ").format(table, this)
        steps: list[sql.Composable] = []
        refusals: list[str] = []
        kind: Kind = "additive"
        if (old["type"], old["to"]) != (new["type"], new["to"]):
            users = [n for n, s in entity.fields.items() if s.formula and name in _used(s.formula)]
            if (old["type"], new["type"]) not in _RETYPES:
                refusals.append(
                    f"`{name}` of `{key}` changes from {_shown(old)} to {_shown(new)}; a field's "
                    "type never changes (only text to longtext and int to decimal). "
                    "Add a new field instead."
                )
            elif new["type"] == "decimal" and (users or spec.computed):
                refusals.append(
                    f"`{name}` of `{key}` cannot become a decimal while it is computed or used by "
                    f"the formula of {', '.join(f'`{user}`' for user in users) or 'itself'}."
                )
            elif new["type"] == "decimal":
                steps.append(alter + sql.SQL("type " + SQL_TYPES["decimal"]))
        if any(bool(old[part]) != bool(new[part]) for part in ("formula", "rollup")):
            refusals.append(
                f"`{name}` of `{key}` cannot become or stop being a formula or rollup. "
                "Add a new field instead."
            )
        elif old["formula"] != new["formula"]:
            kind = "significant"
            steps.append(
                alter
                + sql.SQL("set expression as ({})").format(
                    to_sql(parse(spec.formula), sql.Identifier)
                )
            )
        lost = [option for option in old["options"] if option not in new["options"]]
        if lost:
            refusals.append(
                f"`{name}` of `{key}` loses the option {', '.join(f'`{o}`' for o in lost)}; "
                "options can only be added, because records may still hold the old value."
            )
        elif old["options"] != new["options"]:
            check = sql.Identifier(_name(entity_name, name, "options"))
            steps += [
                sql.SQL("alter table {} drop constraint if exists {}, add {} not valid").format(
                    table, check, _options_check(entity_name, name, spec)
                ),
                sql.SQL("alter table {} validate constraint {}").format(table, check),
            ]
        if old["default"] != new["default"]:
            default = _default(spec)
            steps.append(
                alter
                + (
                    sql.SQL("set default {}").format(default)
                    if default
                    else sql.SQL("drop default")
                )
            )
        if not column.nullable and not spec.required:
            steps.append(alter + sql.SQL("drop not null"))
        yield from map(_refused, refusals)
        if refusals:
            return
        if old != new and old["rollup"] == new["rollup"]:
            steps.append(_remember(table, name, new))
        elif old != new and {**new, "rollup": old["rollup"]} != old:
            # the rollup itself is renewed, and then remembered, with its trigger
            steps.append(_remember(table, name, {**new, "rollup": old["rollup"]}))
        if steps:
            yield PlanItem(kind, f"Change the field {key}.{name}.", statements=tuple(steps))

    def _links(self, key: str, entity: Entity) -> Iterator[PlanItem]:
        table, existing, name = table_of(key), self._table(key), key.partition(".")[2]
        module = key.partition(".")[0]
        typed = {
            "person": (_PERSON, "platform.person"),
            **({"file": (_FILE, "platform.file")} if self.database.has_files else {}),
        }
        targets = {
            **({entity.parent: (f"{module}.{entity.parent}", "cascade")} if entity.parent else {}),
            **{column: (target, "restrict") for column, target in references(key, entity).items()},
            **{c: (s.type, "restrict") for c, s in entity.fields.items() if s.type in typed},
        }
        for column, (target, on_delete) in targets.items():
            target_table, target_name = typed.get(target) or (table_of(target), target)
            constraint, index = _name(name, column, "fkey"), _name(name, column, "idx")
            link = existing.foreign_keys.get(constraint) if existing else None
            steps = [
                *(
                    []
                    if link
                    else [
                        sql.SQL(
                            "alter table {} add constraint {} foreign key ({}) references {} (id) "
                            "on delete {} not valid"
                        ).format(
                            table,
                            sql.Identifier(constraint),
                            sql.Identifier(column),
                            target_table,
                            sql.SQL(on_delete),
                        )
                    ]
                ),
                *(
                    []
                    if existing and index in existing.indexes
                    else [
                        sql.SQL("create index if not exists {} on {} ({})").format(
                            sql.Identifier(index), table, sql.Identifier(column)
                        )
                    ]
                ),
            ]
            if steps:
                yield PlanItem(
                    "additive", f"Link {key}.{column} to {target_name}.", statements=tuple(steps)
                )
            if not link or not link.validated:
                yield PlanItem(
                    "additive",
                    f"Check that every {key}.{column} names an existing record.",
                    statements=(
                        sql.SQL("alter table {} validate constraint {}").format(
                            table, sql.Identifier(constraint)
                        ),
                    ),
                )

    def _unique(self, key: str, entity: Entity) -> Iterator[PlanItem]:
        table, existing, name = table_of(key), self._table(key), key.partition(".")[2]
        for column, spec in entity.fields.items():
            index = _name(name, column, "key")
            in_place = bool(existing and index in existing.indexes)
            if spec.unique and not in_place:
                if existing and column in existing.columns and self._has_duplicates(table, column):
                    yield _refused(
                        f"`{column}` of `{key}` cannot become unique: "
                        "records already share a value."
                    )
                    continue
                yield PlanItem(
                    "additive",
                    f"Keep {key}.{column} unique.",
                    statements=(
                        sql.SQL("create unique index {} on {} ({})").format(
                            sql.Identifier(index), table, sql.Identifier(column)
                        ),
                    ),
                )
            if in_place and not spec.unique:
                yield PlanItem(
                    "additive",
                    f"{key}.{column} no longer has to be unique.",
                    statements=(
                        sql.SQL("drop index {}").format(
                            sql.Identifier(f"m_{key.partition('.')[0]}", index)
                        ),
                    ),
                )

    # Rules a manifest declares under `rules`, each kept by the database (database/rules.py). A
    # rule that is gone or changed loosens and is taken away; a new one must fit the records
    # that exist. A rule over a field this sync adds is asked only by the database as it is made,
    # after the field holds its default.
    def _declared_rules(self, key: str, entity: Entity) -> Iterator[PlanItem]:
        module, _, name = key.partition(".")
        table, existing = table_of(key), self._table(key)
        built = {
            made.name: (rule, made)
            for rule, made in (
                (rule, rules.build(self.manifests, key, rule)) for rule in entity.rules
            )
        }
        there = {*existing.indexes, *existing.checks, *existing.triggers} if existing else set()
        for rule, made in built.values():
            digest = rules.digest(made)
            kept = made.name in there
            if kept and self.database.generated.get(made.name) == digest:
                continue
            askable = existing and all(field in existing.columns for field in rule.fields)
            if askable and made.broken is not None and self._answers(made.broken):
                yield _refused(
                    f"A rule of `{key}` does not hold for records that exist already; "
                    "correct those records or change the rule."
                )
                continue
            # a rule an earlier platform wrote differently (or did not record) is written anew
            yield PlanItem(
                "additive",
                f"Renew a rule of {key}." if kept else f"Keep a rule of {key}.",
                statements=(
                    *(rules.drop(module, table, made.name) if kept else ()),
                    *made.create,
                    sql.SQL(
                        "insert into platform.generated (name, digest) values ({}, {}) "
                        "on conflict (name) do update set digest = excluded.digest"
                    ).format(made.name, digest),
                ),
            )
        for gone in sorted(n for n in there if n.startswith(rules.rule_stem(name))):
            if gone not in built:
                yield PlanItem(
                    "additive",
                    f"A rule of {key} is no longer kept.",
                    statements=(
                        *rules.drop(module, table, gone),
                        sql.SQL("delete from platform.generated where name = {}").format(gone),
                    ),
                )

    def _function_body(self, schema: str, name: str) -> str | None:
        with self.conn.cursor(row_factory=tuple_row) as cursor:
            found = cursor.execute(
                "select p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace "
                "where n.nspname = %s and p.proname = %s",
                (schema, name),
            ).fetchone()
        return found and found[0]

    def _answers(self, query: sql.Composable) -> bool:
        with self.conn.cursor(row_factory=tuple_row) as cursor:
            return cursor.execute(query).fetchone()[0]

    def _has_duplicates(self, table: sql.Identifier, column: str) -> bool:
        query = sql.SQL(
            "select exists (select 1 from {} where {} is not null group by {} having count(*) > 1)"
        ).format(table, sql.Identifier(column), sql.Identifier(column))
        with self.conn.cursor(row_factory=tuple_row) as cursor:
            return cursor.execute(query).fetchone()[0]

    def _rollups(self) -> Iterator[PlanItem]:
        for (key, link), (parent_key, rollups) in rollup_groups(self.entities).items():
            module, _, name = key.partition(".")
            # a child's rollup keeps the names it had before rollups could follow references
            suffix = "" if link == self.entities[key].parent else f"_{link}"
            triggers_named = {
                trigger.replace("rollup", f"rollup{suffix}"): event
                for trigger, event in _ROLLUP_TRIGGERS.items()
            }
            parent_table, child_table = self._table(parent_key), self._table(key)
            columns = parent_table.columns if parent_table else {}
            stale = [
                column
                for column, rollup in rollups.items()
                if _recorded(columns.get(column)).get("rollup") != rollup.noted()
            ]
            triggers = set(child_table.triggers) if child_table else set()
            parent, child = table_of(parent_key), table_of(key)
            function_name = rules.fitted(f"{name}__rollup{suffix}")
            function = sql.Identifier(f"m_{module}", function_name)
            body = _rollup_body(parent, child, link, rollups).as_string(self.conn)
            kept = self._function_body(f"m_{module}", function_name)
            # a function from an earlier platform is replaced, and what it summed is recomputed
            outdated = kept is not None and kept.strip() != body.strip()
            if not (stale or outdated or triggers_named.keys() - triggers):
                continue
            renewed = {column: rollups[column] for column in (rollups if outdated else stale)}
            fields = self.entities[parent_key].fields
            yield PlanItem(
                "significant" if any(column in columns for column in stale) else "additive",
                f"Keep {', '.join(rollups)} of {parent_key} up to date from {key}.",
                statements=(
                    sql.SQL(
                        "create or replace function {}() returns trigger language plpgsql "
                        "security definer set search_path = pg_catalog, pg_temp as {}"
                    ).format(function, sql.Literal(body)),
                    *(
                        sql.SQL(
                            "create or replace trigger {} after {} on {} referencing {} "
                            "for each statement execute function {}()"
                        ).format(
                            sql.Identifier(trigger),
                            sql.SQL(event),
                            child,
                            sql.SQL(tables),
                            function,
                        )
                        for trigger, (event, tables) in triggers_named.items()
                    ),
                    *([_refresh(parent, child, link, renewed, parent)] if renewed else []),
                    *(
                        _remember(parent, column, _record(parent_key, fields[column]))
                        for column in stale
                    ),
                ),
            )

    def _rights(self, key: str) -> Iterator[PlanItem]:
        table, existing = table_of(key), self._table(key)
        statements = rights_statements(self.manifests, key, self.database.runtime)
        text = "\n".join(statement.as_string(self.conn) for statement in statements)
        digest = f"rights:{hashlib.sha256(text.encode()).hexdigest()}"
        if (
            existing
            and existing.row_security
            and existing.comment == digest
            and set(existing.policies) == set(POLICIES)
        ):
            return
        yield PlanItem(
            "additive",
            f"Set who may read and write {key}.",
            statements=(
                sql.SQL("alter table {} enable row level security").format(table),
                *statements,
                sql.SQL("comment on table {} is {}").format(table, digest),
            ),
        )

    # Proposals only fill gaps: a rule that exists, whoever set it, is never touched. A module's
    # names stand for the organization's positions (rights/vocabulary.py); only a name that stands
    # for none and may become one is created. An entity none of the module's proposals names gets
    # its `default` for the positions the module names, never for positions it does not know: what
    # is new stays with the admins until a position is given it.
    def _rules(self) -> Iterator[PlanItem]:
        positions = self.database.positions
        standing = vocabulary.standing(self.proposing, positions, self.database.aliases)
        named = {position for names in standing.values() for position in names.values() if position}
        for position in sorted(named - positions):
            yield PlanItem(
                "additive",
                f"New position {position}.",
                statements=(
                    sql.SQL(
                        "insert into platform.position (name) values ({}) on conflict do nothing"
                    ).format(position),
                ),
            )
        for module, manifest in self.proposing.items():
            known = {position for position in standing[module].values() if position}
            for name, entity in manifest.entities.items():
                key = f"{module}.{name}"
                proposed = vocabulary.merged(
                    (position, rules[name])
                    for proposer, rules in manifest.rights.positions.items()
                    if name in rules and (position := standing[module][proposer])
                ) or dict.fromkeys(known, manifest.rights.default)
                for position, rights in sorted(proposed.items()):
                    if entity.parent or (position, key) in self.database.rules:
                        continue
                    yield PlanItem(
                        "additive"
                        if all(narrow(getattr(rights, op)) for op in OPS)
                        else "significant",
                        f"{position} on {key}: "
                        + ", ".join(
                            f"{op} {getattr(rights, op)}" for op in OPS if getattr(rights, op)
                        )
                        + ".",
                        statements=(
                            sql.SQL(
                                "insert into platform.position_rule "
                                '(position_id, entity, read, write, "create", "delete", '
                                "hidden_fields) "
                                "select id, {}, {}, {}, {}, {}, {}::text[] from platform.position "
                                "where name = {} on conflict do nothing"
                            ).format(
                                key,
                                *(getattr(rights, op) for op in OPS),
                                list(rights.hidden),
                                position,
                            ),
                        ),
                    )

    def _leftovers(self) -> Iterator[PlanItem]:
        declared = {f"m_{key}": key for key in self.entities}
        for table_key, table in self.database.tables.items():
            key = declared.get(table_key)
            if not key:
                yield PlanItem(
                    "leftover",
                    f"The table {table_key} is not declared any more; it stays as it is.",
                )
                continue
            entity = self.entities[key]
            known = {"id", *SYSTEM_FIELD_TYPES, entity.parent, *entity.fields}
            for name, column in table.columns.items():
                if name in known:
                    continue
                if _recorded(column).get("type") == "parent":
                    yield _refused(
                        f"`{key}` no longer names its parent `{name}`; an entity's parent never "
                        "changes. Declare a new entity instead."
                    )
                    continue
                yield PlanItem(
                    "leftover",
                    f"The column {table_key}.{name} is not declared any more; it stays as it is.",
                )
                if not column.nullable:
                    yield PlanItem(
                        "additive",
                        f"The undeclared column {table_key}.{name} no longer has to be filled.",
                        statements=(
                            sql.SQL("alter table {} alter column {} drop not null").format(
                                table_of(key), sql.Identifier(name)
                            ),
                        ),
                    )


def _refused(reason: str) -> PlanItem:
    return PlanItem("refused", reason, reason)


def _name(table: str, column: str, suffix: str) -> str:
    name = f"{table}__{column}_{suffix}"
    if len(name) <= 63:
        return name
    digest = hashlib.sha256(name.encode()).hexdigest()[:8]
    return f"{name[: 53 - len(suffix)]}_{digest}_{suffix}"


def _used(formula: str) -> set[str]:
    return fields_used(parse(formula))


def _shown(record: dict[str, Any]) -> str:
    return f"{record['type']} to {record['to']}" if record["to"] else record["type"]


# What sync notes on a column (as its comment) to tell later what changed and what is a leftover.
def _record(key: str, spec: FieldSpec) -> dict[str, Any]:
    return {
        "type": spec.type,
        "to": entity_key(key.partition(".")[0], spec.to) if spec.to else None,
        "formula": spec.formula,
        "rollup": spec.rollup.noted() if spec.rollup else None,
        "default": _constant(spec),
        "options": [option.value for option in spec.options],
    }


def _parent_record(key: str, entity: Entity) -> dict[str, Any]:
    return {"type": "parent", "to": f"{key.partition('.')[0]}.{entity.parent}"}


def _recorded(column: Column | None) -> dict[str, Any]:
    try:
        record = json.loads(column.comment) if column and column.comment else {}
    except ValueError:
        return {}
    return record if isinstance(record, dict) else {}


def _remember(table: sql.Identifier, column: str, record: dict[str, Any]) -> sql.Composable:
    return sql.SQL("comment on column {}.{} is {}").format(
        table, sql.Identifier(column), json.dumps(record, sort_keys=True)
    )


def _definition(table: str, name: str, spec: FieldSpec, not_null: bool) -> sql.Composable:
    default = _default(spec)
    return sql.SQL(" ").join(
        [
            sql.Identifier(name),
            sql.SQL(SQL_TYPES[spec.type]),
            *(
                [
                    sql.SQL("generated always as ({}) stored").format(
                        to_sql(parse(spec.formula), sql.Identifier)
                    )
                ]
                if spec.formula
                else []
            ),
            *([sql.SQL("default {}").format(default)] if default else []),
            *([sql.SQL("not null")] if not_null else []),
            *([_options_check(table, name, spec)] if spec.options else []),
        ]
    )


def _default(spec: FieldSpec) -> sql.Composable | None:
    if spec.rollup:
        return sql.SQL("0") if spec.rollup.op in ("sum", "count") else None
    constant = _constant(spec)
    if constant is None:
        return None
    is_number = spec.type in NUMERIC_TYPES and not isinstance(constant, bool)
    return sql.Literal(Decimal(str(constant)) if is_number else constant)


# A word (`today`, `now`, `me`) is never a column default: what it stands for depends on who asks
# and on the organization's time zone, so the data layer puts the value in when it creates a record.
def _constant(spec: FieldSpec) -> Scalar | None:
    return None if is_word(spec.type, spec.default) else spec.default


def _options_check(table: str, name: str, spec: FieldSpec) -> sql.Composable:
    return sql.SQL("constraint {} check ({} in ({}))").format(
        sql.Identifier(_name(table, name, "options")),
        sql.Identifier(name),
        sql.SQL(", ").join(sql.Literal(option.value) for option in spec.options),
    )


# Rollups grouped by the entity they sum up and the link they follow: a child's link to its
# parent, or a ref field named by `via`.
def rollup_groups(
    entities: Mapping[str, Entity],
) -> dict[tuple[str, str], tuple[str, dict[str, Rollup]]]:
    groups: dict[tuple[str, str], tuple[str, dict[str, Rollup]]] = {}
    for target_key, target in entities.items():
        module = target_key.partition(".")[0]
        for column, spec in target.fields.items():
            if not spec.rollup:
                continue
            source_key = f"{module}.{spec.rollup.entity}"
            link = spec.rollup.via or entities[source_key].parent
            groups.setdefault((source_key, link), (target_key, {}))[1][column] = spec.rollup
    return groups


# Everything the platform's code writes into a database for these manifests, as one digest: each
# entity's rights, each declared rule, each rollup's function. It changes with the manifests, and
# with a platform that writes any of them differently (database/bootstrap.py `upgrade`).
def generated(manifests: Mapping[str, Manifest], runtime_role: str) -> str:
    entities = all_entities(manifests)
    parts = [
        *(repr(rights_statements(manifests, key, runtime_role)) for key in sorted(entities)),
        *(
            repr(rules.build(manifests, key, rule).create)
            for key in sorted(entities)
            for rule in entities[key].rules
        ),
        *(
            repr(_rollup_body(table_of(parent), table_of(key), link, rollups))
            for (key, link), (parent, rollups) in sorted(rollup_groups(entities).items())
        ),
    ]
    return hashlib.sha256("\n".join(parts).encode()).hexdigest()


# What keeps a group of rollups: for the parents a statement touched, first their rows are
# locked (in order, so two writers cannot wait for each other), then summed by a statement of
# its own, which sees what writers before it committed while it waited. Summing within the
# locking statement would count from before the wait and lose their lines.
def _rollup_body(
    parent: sql.Identifier, child: sql.Identifier, link: str, rollups: dict[str, Rollup]
) -> sql.Composable:
    column = sql.Identifier(link)
    touched = {
        "INSERT": sql.SQL("(select distinct {} as id from new_rows)").format(column),
        "DELETE": sql.SQL("(select distinct {} as id from old_rows)").format(column),
        "UPDATE": sql.SQL("(select {0} as id from new_rows union select {0} from old_rows)").format(
            column
        ),
    }

    def kept(rows: sql.Composable) -> sql.Composable:
        lock = sql.SQL(
            "perform 1 from {} p where p.id in (select id from {} touched) "
            "order by p.id for no key update"
        ).format(parent, rows)
        return sql.SQL("{};\n{}").format(lock, _refresh(parent, child, link, rollups, rows))

    return sql.SQL(
        "\nbegin\nif tg_op = 'INSERT' then {};\nelsif tg_op = 'DELETE' then {};\nelse {};\n"
        "end if;\nreturn null;\nend "
    ).format(*(kept(touched[event]) for event in ("INSERT", "DELETE", "UPDATE")))


# Sets the rollup columns of the parents named by `touched` (rows with an `id`) from their children.
def _refresh(
    parent: sql.Identifier,
    child: sql.Identifier,
    link: str,
    rollups: dict[str, Rollup],
    touched: sql.Composable,
) -> sql.Composable:
    names = [sql.Identifier(name) for name in rollups]

    def listed(alias: str) -> sql.Composable:
        return sql.SQL(", ").join(sql.SQL(alias + ".{}").format(name) for name in names)

    return sql.SQL(
        "update {parent} p set {assignments} from {touched} touched "
        "cross join lateral (select {aggregates} from {child} c where c.{link} = touched.id) fresh "
        "where p.id = touched.id and ({current}) is distinct from ({fresh})"
    ).format(
        parent=parent,
        child=child,
        touched=touched,
        link=sql.Identifier(link),
        assignments=sql.SQL(", ").join(sql.SQL("{0} = fresh.{0}").format(name) for name in names),
        aggregates=sql.SQL(", ").join(
            sql.SQL("{} as {}").format(_aggregate(rollup), sql.Identifier(name))
            for name, rollup in rollups.items()
        ),
        current=listed("p"),
        fresh=listed("fresh"),
    )


# `sum(c.hours) filter (where …)`: sums and counts of nothing are 0, min and max stay empty.
def _aggregate(rollup: Rollup) -> sql.Composable:
    def column(name: str) -> sql.Composable:
        return sql.SQL("c.{}").format(sql.Identifier(name))

    value = column(rollup.field) if rollup.field else sql.SQL("*")
    call = sql.SQL("{}({})").format(sql.SQL(rollup.op), value)
    if rollup.where:
        call = sql.SQL("{} filter (where {})").format(
            call, condition_to_sql(parse(rollup.where), column)
        )
    return sql.SQL("coalesce({}, 0)").format(call) if rollup.op in ("sum", "count") else call
