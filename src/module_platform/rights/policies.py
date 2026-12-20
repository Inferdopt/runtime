from __future__ import annotations

import itertools
from collections.abc import Mapping

from psycopg import sql

from module_platform.manifest.entities import all_entities, references
from module_platform.manifest.models import Entity, Manifest

POLICIES = ("can_read", "can_insert", "can_update", "can_delete")
# What a rule decides: seeing, changing, adding and deleting records. A rule without its own
# `create` or `delete` holds its `write` there (auth.scopes).
OPS = ("read", "write", "create", "delete")
_WRITABLE_SYSTEM_COLUMNS = ("owner", "created_by", "updated_by")
# Rules that reach no further than the person themself: a module may propose them without an admin.
_NARROW = ("none", "own")


def narrow(rule: str | None) -> bool:
    return rule is None or rule in _NARROW or rule.startswith(("named:", "assigned:"))


def table_of(key: str) -> sql.Identifier:
    module, _, entity = key.partition(".")
    return sql.Identifier(f"m_{module}", entity)


# A reference on a circle (a → b → a, or onto itself) is left out: its policy would ask itself.
def followable(manifests: Mapping[str, Manifest]) -> dict[str, dict[str, str]]:
    entities = all_entities(manifests)
    links = {
        key: {*references(key, entity).values(), *_parent(key, entity)} & entities.keys()
        for key, entity in entities.items()
    }

    def reached(start: str) -> set[str]:
        seen: set[str] = set()
        todo = [start]
        while todo:
            for target in links[todo.pop()] - seen:
                seen.add(target)
                todo.append(target)
        return seen

    return {
        key: {
            name: target
            for name, target in references(key, entity).items()
            if target in entities and key not in reached(target)
        }
        for key, entity in entities.items()
        if not entity.parent
    }


# Policies and grants of one entity table, to run in one transaction.
def rights_statements(
    manifests: Mapping[str, Manifest], key: str, runtime_role: str
) -> list[sql.Composable]:
    entity = all_entities(manifests)[key]
    table, runtime = table_of(key), sql.Identifier(runtime_role)
    rows = _Rows(manifests)
    row = sql.Identifier(key.partition(".")[2])
    read, write, create, delete = (rows.allowed(key, op, row) for op in OPS)
    writable = [
        *([entity.parent] if entity.parent else []),
        *(name for name, spec in entity.fields.items() if not spec.computed),
        *_WRITABLE_SYSTEM_COLUMNS,
    ]
    columns = sql.SQL(", ").join(map(sql.Identifier, writable))
    policies = (
        ("can_read", "select using ({})", read),
        ("can_insert", "insert with check ({})", create),
        ("can_update", "update using ({0}) with check ({0})", write),
        ("can_delete", "delete using ({})", delete),
    )
    # the follows checks the policies call: this entity's, and its parent's for a child
    checked = [name for name in (key, *_parent(key, entity)) if rows.followable.get(name)]
    return [
        *(rows.function(name) for name in checked),
        *(
            sql.SQL("drop policy if exists {} on {}").format(sql.Identifier(n), table)
            for n in POLICIES
        ),
        *(
            sql.SQL("create policy {} on {} for {}").format(
                sql.Identifier(name), table, sql.SQL(clause).format(allowed)
            )
            for name, clause, allowed in policies
        ),
        sql.SQL("revoke all on {} from {}").format(table, runtime),
        sql.SQL("grant select, delete on {} to {}").format(table, runtime),
        sql.SQL("grant insert ({0}), update ({0}) on {1} to {2}").format(columns, table, runtime),
    ]


# The person fields of each entity with rules of its own: `named:<field>` holds the rows that name
# the asking person there (the jobs on which they are the fitter).
def nameable(manifests: Mapping[str, Manifest]) -> dict[str, tuple[str, ...]]:
    return {
        key: tuple(name for name, spec in entity.fields.items() if spec.type == "person")
        for key, entity in all_entities(manifests).items()
        if not entity.parent
    }


# The assignment records of each entity with rules of its own: `assigned:<entity>.<person field>`
# holds the rows a record of that entity of the same module points at (its parent, or its one
# reference here) while its person field names the asking person (the sites whose crew I am in).
# Maps the rule to (assignment table key, its column that points here, the person field).
def assignable(manifests: Mapping[str, Manifest]) -> dict[str, dict[str, tuple[str, str, str]]]:
    entities = all_entities(manifests)
    found: dict[str, dict[str, tuple[str, str, str]]] = {}
    for key, entity in entities.items():
        if entity.parent:
            continue
        module = key.partition(".")[0]
        found[key] = {
            f"assigned:{name}.{field}": (other, link, field)
            for other, assignment in entities.items()
            if other.partition(".")[0] == module and other != key
            for name in [other.partition(".")[2]]
            if (link := _link(key, other, assignment))
            for field, spec in assignment.fields.items()
            if spec.type == "person"
        }
    return found


# The one column of `assignment` that points at `key`: its parent link, or its only reference there.
def _link(key: str, other: str, assignment: Entity) -> str | None:
    if _parent(other, assignment) == [key]:
        return assignment.parent
    pointing = [name for name, target in references(other, assignment).items() if target == key]
    return pointing[0] if len(pointing) == 1 else None


def _function(key: str) -> sql.Identifier:
    module, _, entity = key.partition(".")
    return sql.Identifier(f"m_{module}", f"{entity}__follows")


def _parent(key: str, entity: Entity) -> list[str]:
    return [f"{key.partition('.')[0]}.{entity.parent}"] if entity.parent else []


# The connectors whose records each entity holds (`connectors.<name>.fills`).
def filled(manifests: Mapping[str, Manifest]) -> dict[str, tuple[str, ...]]:
    found: dict[str, list[str]] = {}
    for module, manifest in manifests.items():
        for name, use in manifest.connectors.items():
            for entity in use.fills:
                found.setdefault(f"{module}.{entity}", []).append(name)
    return {key: tuple(sorted(names)) for key, names in found.items()}


class _Rows:
    def __init__(self, manifests: Mapping[str, Manifest]) -> None:
        self.entities = all_entities(manifests)
        self.filled = filled(manifests)
        self.followable = followable(manifests)
        self.nameable = nameable(manifests)
        self.assignable = assignable(manifests)
        self.aliases = itertools.count(1)

    # The condition under which the asking person may read, write, create or delete the row named
    # `row`. A child is added, changed and deleted by whoever may change its parent.
    def allowed(self, key: str, op: str, row: sql.Composable) -> sql.Composable:
        entity = self.entities[key]
        if entity.parent:
            parent_op = "read" if op == "read" else "write"
            return self._exists(_parent(key, entity)[0], parent_op, row, entity.parent)
        scopes = sql.SQL("(select auth.scopes({}, {}))::text[]").format(key, op)

        def held(rule: str, condition: str, *parts: sql.Composable) -> sql.Composable:
            return sql.SQL("({} = any ({}) and " + condition + ")").format(rule, scopes, *parts)

        granted = sql.SQL("({})").format(
            sql.SQL(" or ").join(
                [
                    sql.SQL("{} = any ({})").format("all", scopes),
                    held("own", "{}.owner = (select auth.person())", row),
                    held("team", "{}.owner = any ((select auth.team_people())::uuid[])", row),
                    held(
                        "selected",
                        "{}.id = any ((select auth.selected({}))::uuid[])",
                        row,
                        sql.Literal(key),
                    ),
                    *(
                        held(
                            f"named:{name}",
                            "{}.{} = (select auth.person())",
                            row,
                            sql.Identifier(name),
                        )
                        for name in self.nameable[key]
                    ),
                    *(
                        held(
                            rule,
                            "{}.id = any ((select auth.assigned({}, {}, {}))::uuid[])",
                            row,
                            sql.Literal(f"m_{table}"),
                            sql.Literal(link),
                            sql.Literal(field),
                        )
                        for rule, (table, link, field) in self.assignable[key].items()
                    ),
                    *([self._follows(key, op, row)] if self.followable[key] else []),
                ]
            )
        )
        # what a connector brought is only for the people the organization lets use it, whatever
        # else a rule grants; its children follow it through the parent
        connectors = [
            sql.SQL("(select auth.may_use_connector({}))").format(name)
            for name in self.filled.get(key, ())
        ]
        return sql.SQL(" and ").join([granted, *connectors])

    # Every `follows:` rule of an entity in one check: the policy calls the entity's function only
    # while the person holds such a rule, and the function tries only the rules they hold. So a
    # reference no rule follows costs nothing when a statement is planned or run, and someone who
    # may see or change all records needs no subquery at all.
    def _follows(self, key: str, op: str, row: sql.Composable) -> sql.Composable:
        return sql.SQL("((select auth.follows_held({}, {})) and {}({}, {}.*))").format(
            key, op, _function(key), op, row
        )

    # The function behind `_follows`: plpgsql, so the planner never opens it, run as the person
    # (the targets' own policies answer for reading; changing spells the target's write rule).
    def function(self, key: str) -> sql.Composable:
        checks = [
            sql.SQL(
                "if {} = any (_held) and exists (select 1 from {} {} where {}.id = _row.{} "
                "and (_op = 'read' or {})) then return true; end if;"
            ).format(
                f"follows:{name}",
                table_of(target),
                alias := sql.Identifier(f"_{next(self.aliases)}"),
                alias,
                sql.Identifier(name),
                self.allowed(target, "write", alias),
            )
            for name, target in self.followable[key].items()
        ]
        return sql.SQL(
            "create or replace function {}(_op text, _row {}) returns boolean language plpgsql "
            "stable set search_path = pg_catalog, pg_temp as $follows$ declare _held text[] := "
            "auth.scopes({}, _op); begin {} return false; end $follows$"
        ).format(_function(key), table_of(key), key, sql.SQL(" ").join(checks))

    # Reading relies on the target's own policy in the subquery; writing, adding and deleting spell
    # the target's write rule out (what follows a record may be changed by who may change that one).
    def _exists(self, target: str, op: str, row: sql.Composable, column: str) -> sql.Composable:
        alias = sql.Identifier(f"_{next(self.aliases)}")
        condition = sql.SQL("{}.id = {}.{}").format(alias, row, sql.Identifier(column))
        if op != "read":
            condition = sql.SQL("{} and {}").format(condition, self.allowed(target, "write", alias))
        return sql.SQL("exists (select 1 from {} {} where {})").format(
            table_of(target), alias, condition
        )
