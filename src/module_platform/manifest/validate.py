from __future__ import annotations

import ast
import re
from collections.abc import Callable, Iterable, Iterator, Mapping
from dataclasses import dataclass
from datetime import date, datetime
from functools import cached_property
from pathlib import Path
from typing import Any

from psycopg import sql

from module_platform.data.query import metric_name
from module_platform.manifest.contracts import Contracts, absent
from module_platform.manifest.entities import (
    AUTOMATIC_FACTS,
    RESERVED_FIELD_NAMES,
    SYSTEM_FIELD_TYPES,
    all_entities,
    entity_key,
    references,
)
from module_platform.manifest.expressions import (
    ExpressionError,
    Name,
    Operation,
    Value,
    a_kind,
    answers,
    condition_to_sql,
    fields_used,
    parse,
    result_kind,
    to_sql,
    walk,
)
from module_platform.manifest.loading import module_file
from module_platform.manifest.models import (
    DAYS,
    FORMULA_TYPES,
    NUMERIC_TYPES,
    RESERVED_MODULE_NAMES,
    TEXT_TYPES,
    VALUE_KEYWORDS,
    WHERE_KEYWORDS,
    CalendarScreen,
    CanvasScreen,
    Capability,
    Capacity,
    Entity,
    EntityRights,
    FieldSpec,
    GridScreen,
    Layout,
    Manifest,
    MapScreen,
    Place,
    PlaceData,
    PlaceMetric,
    Rule,
    SettingSpec,
    TableScreen,
    TreeScreen,
    Watch,
    days_ahead,
    group_parts,
    param_named,
    set_expression,
    sort_fields,
)
from module_platform.rights.policies import assignable, followable

KIND_OF_TYPE = {
    **dict.fromkeys((*TEXT_TYPES, "choice"), "text"),
    **dict.fromkeys(NUMERIC_TYPES, "number"),
    "bool": "bool",
    "date": "date",
    "datetime": "datetime",
    **dict.fromkeys(("ref", "person", "file"), "id"),
}
# what a board's columns can stand for: an option, yes and no, a record, a person
BOARD_COLUMNS = ("choice", "bool", "ref", "person")
_ORDERED_TYPES = (*TEXT_TYPES, *NUMERIC_TYPES, "date", "datetime")
# what a chart of a kind counts by
_CHART_BY = {
    "donut": ("choice", "ref", "person", "bool"),
    "funnel": ("choice",),
    "heatmap": ("date", "datetime"),
    "ranking": ("choice", "ref", "person", "text"),
    "treemap": ("choice", "ref", "person"),
    "histogram": tuple(sorted(NUMERIC_TYPES)),
}
# A canvas place by its component's kind (catalog.json `kind`, docs/SCREENS.md "Canvas"): what the
# shell wires itself, what it fills when the place leaves it out, and the props that name a key of
# the rows a chart gets (a field, or with a metric `group`, `title` and `count`/`sum_<field>`).
PLACE_GROUPS = ("Diagramme", "Kennzahlen", "Ansichten", "Eingabe")
WIRED_PROPS = {
    "rows": ("rows", "ghost", "height"),
    "figure": ("value", "ghost"),
    "table": ("rows", "columns", "rights", "ghost", "height"),
    "form": ("children", "ghost"),
    "import": ("ghost",),
    "plain": ("ghost",),
}
FILLED_PROPS = {
    "rows": ("start", "end", "label"),
    "figure": ("format",),
    "table": ("noun",),
    "form": ("submitLabel",),
    "import": (),
    "plain": (),
}
FILLED_BY_METRIC = ("x", "y", "label", "value", "axis", "format")
# a chart with a `line` or a `split`: its second columns, its line, their names and scale
FILLED_BY_LINE = ("y2", "line", "yLabel", "y2Label", "lineLabel", "lineScale", "lineFormat")
FIELD_PROPS = frozenset(
    {"x", "y", "y2", "label", "value", "start", "end", "group", "split", "row", "column", "date",
     "from", "to", "then", "axis", "parent", "line", "total"}
)  # fmt: skip
SIGN = "sign"
SIGN_PARTS = ("plus", "minus")
_ACCEPTS: dict[str, Callable[[Any], bool]] = {
    "string": lambda value: isinstance(value, str),
    "node": lambda value: isinstance(value, str),
    "number": lambda value: isinstance(value, int | float) and not isinstance(value, bool),
    "boolean": lambda value: isinstance(value, bool),
    "array": lambda value: isinstance(value, list | tuple),
    "object": lambda value: isinstance(value, dict),
}


def _accepts(prop: Mapping[str, Any], value: Any) -> bool:
    kinds = prop["kind"].split("|")
    literal = "literal" in kinds and value in prop.get("values", ())
    return literal or any(_ACCEPTS.get(kind, lambda _: False)(value) for kind in kinds)


# what a place adds up: its metric, or a count when it groups or shows one figure
def place_metric(data: PlaceData, kind: str) -> PlaceMetric | None:
    return data.metric or (PlaceMetric() if data.group_by or kind == "figure" else None)


def metric_key(metric: PlaceMetric) -> str:
    return metric_name(metric.model_dump())


# The keys of a place's rows its figures stand under: the metric's (split: one per part, the
# amount's sign or the choice's options), the line's.
def figure_keys(data: PlaceData, metric: PlaceMetric, parts: Iterable[str]) -> list[str]:
    key = metric_key(metric)
    columns = [f"{key}_{part}" for part in parts] if data.split else [key]
    return [*columns, *([metric_key(data.line)] if data.line else [])]


_PLACEHOLDER = re.compile(r"\{([^}]*)\}")
_AUTO_PLACEHOLDER = re.compile(r"year|seq(:[1-9])?")


@dataclass(frozen=True)
class Problem:
    module: str
    where: str
    message: str


# `code_root` is the folder that holds `modules/<module>/`; without it no Python file is checked.
# `catalog`: @inferdopt/ui's components by id (screens.ui_catalog), which core has and a runtime
# does not; with it a canvas page's places are checked against their components.
def validate(
    manifests: Mapping[str, Manifest],
    capabilities: Mapping[str, Capability],
    *,
    code_root: Path | None = None,
    catalog: Mapping[str, Mapping[str, Any]] | None = None,
) -> list[Problem]:
    world = _World(manifests, capabilities, code_root, catalog)
    return [
        *(problem for module in manifests for problem in _Module(world, module).problems()),
        *_between(world),
    ]


@dataclass(frozen=True)
class _World:
    manifests: Mapping[str, Manifest]
    capabilities: Mapping[str, Capability]
    code_root: Path | None
    catalog: Mapping[str, Mapping[str, Any]] | None = None

    @cached_property
    def entities(self) -> dict[str, Entity]:
        return all_entities(self.manifests)

    @cached_property
    def followable(self) -> dict[str, dict[str, str]]:
        return followable(self.manifests)

    @cached_property
    def assignable(self) -> dict[str, dict[str, tuple[str, str, str]]]:
        return assignable(self.manifests)

    @cached_property
    def contracts(self) -> Contracts:
        return Contracts(self.manifests)


def _between(world: _World) -> Iterator[Problem]:
    providers: dict[str, list[str]] = {}
    for module, manifest in world.manifests.items():
        for capability in manifest.provides:
            providers.setdefault(capability, []).append(module)
    for capability, modules in providers.items():
        for module in modules[1:]:
            yield Problem(
                module,
                "provides",
                f"`{capability}` is already provided by `{modules[0]}`; only one module may "
                "provide a capability.",
            )
    needs = {
        module: {
            *manifest.uses,
            *(world.capabilities[n].module for n in manifest.requires if n in world.capabilities),
        }
        & world.manifests.keys() - {module}
        for module, manifest in world.manifests.items()
    }
    for module in needs:
        path = _circle(needs, module)
        if path:
            yield Problem(
                module,
                "requires",
                f"The modules rely on each other in a circle ({' → '.join(path)}); one of them "
                "must stop using the other, for example by listening to its events instead.",
            )


def _circle(needs: Mapping[str, set[str]], start: str) -> list[str]:
    def walk_from(module: str, path: list[str]) -> list[str]:
        for needed in sorted(needs[module]):
            if needed == start:
                return [*path, start]
            if needed not in path and (found := walk_from(needed, [*path, needed])):
                return found
        return []

    return walk_from(start, [start])


# The rules one entry of `rights` sets: seeing, changing, adding, deleting (the last two may be
# absent).
def _rules(rights: EntityRights) -> tuple[str | None, ...]:
    return (rights.read, rights.write, rights.create, rights.delete)


# What a widget's route answers, by its kind (manifest/models.py, `Widget`); a list's row keys that
# are no column.
ROW_KEYS = {"path": "where a row leads", "tones": "the tones of the row's cells"}
WIDGET_ANSWERS = {
    "list": '`{"rows": [{<column key>: value, "path": …, "tones": {…}}], "more": n}`',
    "matrix": '`{"columns": [{"key", "label"}], "rows": [{"label", "cells": [{"text", …}]}]}`',
}


def _listed(names: Iterable[str]) -> str:
    return ", ".join(f"`{name}`" for name in names) or "nothing"


def _parses(parser: Callable[[str], Any]) -> Callable[[Any], bool]:
    def fits(value: Any) -> bool:
        try:
            return isinstance(value, str) and bool(parser(value))
        except ValueError:
            return False

    return fits


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


_FITS: dict[str, tuple[Callable[[Any], bool], str]] = {
    **dict.fromkeys(TEXT_TYPES, (lambda v: isinstance(v, str), "a text in quotes")),
    **dict.fromkeys(("decimal", "money", "percent"), (_is_number, "a number")),
    "int": (lambda v: _is_number(v) and v == int(v), "a whole number"),
    "bool": (lambda v: isinstance(v, bool), "`true` or `false`"),
    "date": (_parses(date.fromisoformat), "a date written `2026-01-31`"),
    "datetime": (
        _parses(datetime.fromisoformat),
        "a point in time written `2026-01-31T12:00:00+01:00`",
    ),
    **dict.fromkeys(("ref", "person", "file"), (lambda v: False, "")),
}


# What a fixed value for this field must be, when `value` is not that; `keywords` by field type.
def _misfit(
    spec: FieldSpec | SettingSpec,
    value: Any,
    keywords: Mapping[str, tuple[str, ...]] = VALUE_KEYWORDS,
) -> str | None:
    if spec.type == "choice":
        options = [option.value for option in spec.options]
        return None if value in options else f"one of its options ({_listed(options)})"
    words = keywords.get(spec.type, ())
    fits, expected = _FITS[spec.type]
    if fits(value) or value in words or ("today" in words and days_ahead(value) is not None):
        return None
    if expected and words:
        return f"{expected}, or {_listed(words)}"
    return expected or (_listed(words) if words else "left out: a reference has no fixed value")


# Whether a value of `given` (a field of `source_module`) may be written into `spec` (a field of
# `target_module`): the same type, a text into a long text, a reference to the same entity.
def _carries(given: FieldSpec, spec: FieldSpec, source_module: str, target_module: str) -> bool:
    if given.type == "ref" and spec.type == "ref":
        return entity_key(source_module, given.to or "") == entity_key(target_module, spec.to or "")
    return given.type == spec.type or (given.type == "text" and spec.type == "longtext")


def _comparisons(kind: str) -> tuple[str, ...]:
    return (
        "eq",
        "ne",
        "in",
        "not_in",
        "null",
        *(("lt", "lte", "gt", "gte") if kind in _ORDERED_TYPES else ()),
        *(("contains",) if kind in TEXT_TYPES else ()),
    )


class _Module:
    def __init__(self, world: _World, module: str) -> None:
        self.world = world
        self.module = module
        self.manifest = world.manifests[module]
        self.folder = world.code_root / "modules" / module if world.code_root else None

    def problems(self) -> Iterator[Problem]:
        for check in (
            self._name,
            self._entities,
            self._actions,
            self._events,
            self._screens,
            self._exchange,
            self._components,
            self._start,
            self._schedules,
            self._connectors,
            self._settings,
            self._rights,
            self._promises,
            self._uses,
            self._provides,
            self._requires,
            self._code,
        ):
            yield from check()

    def _problem(self, where: str, message: str) -> Problem:
        return Problem(self.module, where, message)

    # every name a screen, an expression, a `where` or a contract may use for this entity
    # An own entity's fields; of another module's entity (`products.product`) those this one uses.
    def _specs(self, entity: str) -> dict[str, FieldSpec]:
        if entity not in self.manifest.entities:
            return self._readable(entity_key(self.module, entity)) or {}
        spec = self.manifest.entities[entity]
        return {
            **spec.fields,
            **({spec.parent: FieldSpec(type="ref", to=spec.parent)} if spec.parent else {}),
            **{name: FieldSpec(type=kind) for name, kind in SYSTEM_FIELD_TYPES.items()},
        }

    def _types(self, entity: str) -> dict[str, str]:
        return {name: spec.type for name, spec in self._specs(entity).items()}

    def _name(self) -> Iterator[Problem]:
        if self.module in RESERVED_MODULE_NAMES:
            yield self._problem(
                "module",
                f"`{self.module}` is a name the platform keeps for itself (its own tables, events "
                "and the organization's profile); give the module another name.",
            )

    def _unknown_entity(self, where: str, entity: str) -> Problem:
        return self._problem(
            where,
            f"`{entity}` is not an entity of this module; it has: "
            f"{_listed(self.manifest.entities)}.",
        )

    def _unknown_fields(self, where: str, entity: str, names: Iterable[str]) -> Iterator[Problem]:
        types = self._types(entity)
        for name in names:
            if name not in types:
                yield self._problem(
                    where, f"`{name}` is not a field of `{entity}`; it has: {_listed(types)}."
                )

    # Whether this module uses `item` of another module (`field:offers.offer.total`), promised.
    def _used(self, item: str) -> bool:
        module = item.partition(":")[2].partition(".")[0]
        use = self.world.contracts.uses(self.module).get(module)
        return bool(use and item in use.items)

    def _unused(self, where: str, item: str, what: str) -> Problem:
        return self._problem(
            where,
            f"{what} `{item.partition(':')[2]}` of another module without using it; "
            f"{self.world.contracts.advice(self.module, item)}.",
        )

    def _entities(self) -> Iterator[Problem]:
        for name, entity in self.manifest.entities.items():
            where = f"entities.{name}"
            if entity.parent and entity.parent not in self.manifest.entities:
                yield self._unknown_entity(f"{where}.parent", entity.parent)
            elif name in self._ancestors(name):
                yield self._problem(
                    f"{where}.parent",
                    f"`{name}` is its own ancestor; the chain of parents must end at an entity "
                    "without `parent`.",
                )
            for used in _PLACEHOLDER.findall(entity.title):
                if used not in entity.fields:
                    yield self._problem(
                        f"{where}.title",
                        f"The title uses `{{{used}}}`, but `{name}` has no field `{used}`; "
                        f"it has: {_listed(entity.fields)}.",
                    )
            if entity.locked_when:
                yield from self._condition(f"{where}.locked_when", name, entity.locked_when)
            for index, mark in enumerate(entity.marks):
                yield from self._condition(f"{where}.marks.{index}.when", name, mark.when)
            for field, spec in entity.fields.items():
                yield from self._field(name, entity, field, spec)
            for index, rule in enumerate(entity.rules):
                yield from self._rule(f"{where}.rules[{index}]", name, rule)
            if entity.on_save:
                yield from self._handler(f"{where}.on_save", entity.on_save, "on_save", name)

    # A condition the database keeps: yes or no over the record's own fields, without `today`,
    # `now` or `me`.
    def _kept_condition(self, where: str, entity: str, text: str) -> Iterator[Problem]:
        found = list(self._condition(where, entity, text))
        yield from found
        if found:
            return
        try:
            condition_to_sql(parse(text), sql.Identifier)
        except ExpressionError as error:
            yield self._problem(where, str(error))

    def _rule(self, where: str, entity: str, rule: Rule) -> Iterator[Problem]:
        types = self._types(entity)
        try:
            named = rule.fields
        except ExpressionError as error:
            yield self._problem(f"{where}.check", f"`check` cannot be used: {error}")
            return
        yield from self._unknown_fields(where, entity, named)
        if rule.field:
            yield from self._unknown_fields(f"{where}.field", entity, [rule.field])
        if rule.where:
            yield from self._kept_condition(f"{where}.where", entity, rule.where)
        if rule.check:
            yield from self._kept_condition(f"{where}.check", entity, rule.check)
        if rule.no_overlap:
            span = rule.no_overlap
            kinds = {types.get(span.start), types.get(span.end or span.start)}
            if not kinds <= {"date", "datetime", None} or len(kinds - {None}) > 1:
                yield self._problem(
                    f"{where}.no_overlap",
                    "`start` and `end` must both be date fields or both datetime fields.",
                )
            elif types.get(span.start) == "datetime" and not span.end:
                yield self._problem(
                    f"{where}.no_overlap.end",
                    "A span of datetime fields needs `end`: when it is over.",
                )
        if rule.capacity:
            yield from self._capacity(f"{where}.capacity", entity, rule.capacity)

    def _capacity(self, where: str, entity: str, capacity: Capacity) -> Iterator[Problem]:
        types, fields = self._types(entity), self.manifest.entities[entity].fields
        for key in capacity.per:
            period, field = group_parts(key)
            if period and types.get(field, "date") != "date":
                yield self._problem(
                    f"{where}.per", f"`{key}` needs a date field; `{field}` is {types[field]}."
                )
        if capacity.sum and types.get(capacity.sum, "int") not in NUMERIC_TYPES:
            yield self._problem(f"{where}.sum", f"`{capacity.sum}` is no number field.")
        if isinstance(capacity.max, str):
            refs = [name for name, s in fields.items() if s.type == "ref"]
            yield from self._limit(f"{where}.max", entity, capacity.max, refs)

    # A limit that names where its number is: `settings.<name>`, a number setting of the module,
    # or `<ref field>.<number field>` of the record one of `refs` points to.
    def _limit(self, where: str, entity: str, limit: str, refs: list[str]) -> Iterator[Problem]:
        head, _, tail = limit.partition(".")
        if head == "settings":
            setting = self.manifest.settings.get(tail)
            if not setting or setting.type not in NUMERIC_TYPES:
                numbers = [n for n, s in self.manifest.settings.items() if s.type in NUMERIC_TYPES]
                yield self._problem(
                    where,
                    f"`{limit}` must name a number setting of this module; they are: "
                    f"{_listed(numbers)}.",
                )
            return
        spec = self.manifest.entities[entity].fields.get(head)
        if head not in refs or not spec:
            yield self._problem(
                where,
                f"`{limit}` must be `<ref field>.<number field>`, a ref field of `{entity}` "
                f"among: {_listed(refs)}.",
            )
            return
        target = entity_key(self.module, spec.to)
        module = target.partition(".")[0]
        found = self.world.entities.get(target)
        readable = module == self.module or self._used(f"field:{target}.{tail}")
        number = found.fields.get(tail) if found else None
        if not (readable and number and number.type in NUMERIC_TYPES):
            yield self._problem(
                where, f"`{tail}` must be a number field of `{target}` that this module may read."
            )

    def _ancestors(self, entity: str) -> list[str]:
        found: list[str] = []
        parent = self.manifest.entities[entity].parent
        while parent in self.manifest.entities and parent not in found:
            found.append(parent)
            parent = self.manifest.entities[parent].parent
        return found

    def _field(self, name: str, entity: Entity, field: str, spec: FieldSpec) -> Iterator[Problem]:
        where = f"entities.{name}.fields.{field}"
        if field in RESERVED_FIELD_NAMES or field == entity.parent:
            yield self._problem(
                where,
                f"`{field}` cannot be a field's name: it is a system column, a word of the "
                "expression language or the link to the parent. Choose another name.",
            )
        if spec.type == "ref":
            yield from self._reference(where, spec.to)
            if entity_key(self.module, spec.to or "") in self.world.entities:
                yield from self._where(f"{where}.where", spec.to or "", spec.where)
        for theirs, ours in spec.match.items():
            target = self.world.entities.get(entity_key(self.module, spec.to or ""))
            known = (
                {*target.fields, *([target.parent] if target.parent else [])} if target else set()
            )
            if theirs not in known or ours not in {*entity.fields, entity.parent}:
                yield self._problem(
                    f"{where}.match",
                    f"`match` pairs a field of `{spec.to}` (`{theirs}`) with a field of this "
                    f"entity (`{ours}`); one of them does not exist.",
                )
        fillable = {
            one
            for one, kind in entity.fields.items()
            if kind.type == "date" and not (kind.readonly or kind.computed)
        }
        if missing := [one for one in spec.dates or () if one not in fillable]:
            yield self._problem(
                f"{where}.dates",
                f"`dates` names the date fields a person picks the span into; this entity has no "
                f"date field a person may fill named {_listed(missing)}.",
            )
        expected = _misfit(spec, spec.default) if spec.default is not None else None
        if expected:
            yield self._problem(
                f"{where}.default",
                f"The default `{spec.default}` does not fit; it must be {expected}.",
            )
        auto = _PLACEHOLDER.findall(spec.auto or "")
        if spec.auto and not (
            all(_AUTO_PLACEHOLDER.fullmatch(part) for part in auto)
            and any(part.startswith("seq") for part in auto)
        ):
            yield self._problem(
                f"{where}.auto",
                f"`{spec.auto}` cannot number records; write a pattern with `{{seq}}` or "
                "`{seq:4}` and optionally `{year}`, such as `AN-{year}-{seq:4}`.",
            )
        if spec.formula:
            yield from self._formula(f"{where}.formula", name, entity, spec.formula)
        if spec.rollup:
            rollup = spec.rollup
            child = self.manifest.entities.get(rollup.entity)
            source = child.fields.get(rollup.field or "") if child else None
            pointing = [
                n
                for n, s in (child.fields.items() if child else ())
                if s.type == "ref" and entity_key(self.module, s.to) == f"{self.module}.{name}"
            ]
            if rollup.via and child and child.parent == name:
                yield self._problem(
                    f"{where}.rollup.via",
                    f"`{rollup.entity}` is a child entity of `{name}`: a rollup over the "
                    f"children needs no `via`; leave it out.",
                )
            elif rollup.via and rollup.via not in pointing:
                yield self._problem(
                    f"{where}.rollup.via",
                    f"`via` names a ref field of `{rollup.entity}` that points at `{name}`; "
                    f"those are: {_listed(pointing)}.",
                )
            elif not rollup.via and (not child or child.parent != name):
                children = [n for n, e in self.manifest.entities.items() if e.parent == name]
                yield self._problem(
                    f"{where}.rollup.entity",
                    f"A rollup sums up a child entity, or with `via` the records of an entity "
                    f"that point here; `{rollup.entity}` is not an entity with "
                    f"`parent: {name}`. The children of `{name}` are: {_listed(children)}.",
                )
            elif source and spec.type in DAYS and source.type != spec.type:
                yield self._problem(
                    f"{where}.rollup.field",
                    f"The earliest or latest day comes from a {spec.type} field; "
                    f"`{rollup.field}` is a {source.type} field.",
                )
            elif (spec.rollup.field or spec.rollup.op != "count") and not (
                source
                and (
                    source.type in NUMERIC_TYPES
                    or spec.rollup.op == "count"
                    or (spec.type in DAYS and source.type == spec.type)
                )
            ):
                numbers = [n for n, s in child.fields.items() if s.type in NUMERIC_TYPES]
                yield self._problem(
                    f"{where}.rollup.field",
                    f"`{spec.rollup.op}` needs a number field of `{spec.rollup.entity}` as "
                    f"`field`; its number fields are: {_listed(numbers)}.",
                )
            elif rollup.where:
                yield from self._kept_condition(
                    f"{where}.rollup.where", rollup.entity, rollup.where
                )

    def _reference(self, where: str, target: str) -> Iterator[Problem]:
        key = entity_key(self.module, target)
        module = key.partition(".")[0]
        if key not in self.world.entities:
            yield self._problem(
                where,
                f"`{target}` is not an entity of any module here; the entities are: "
                f"{_listed(self.world.entities)}.",
            )
        elif module != self.module and not self._used(f"entity:{key}"):
            yield self._unused(where, f"entity:{key}", "It points at")

    def _formula(self, where: str, name: str, entity: Entity, formula: str) -> Iterator[Problem]:
        try:
            expr = parse(formula)
            to_sql(expr, sql.Identifier)
        except ExpressionError as error:
            yield self._problem(where, f"The formula cannot be used: {error}")
            return
        used = {field: entity.fields.get(field) for field in sorted(fields_used(expr))}
        unknown = [field for field, spec in used.items() if spec is None]
        unfit = {field: spec for field, spec in used.items()
                 if spec and (spec.formula or spec.type not in FORMULA_TYPES)}  # fmt: skip
        if unknown:
            yield from self._unknown_fields(where, name, unknown)
        for field, spec in unfit.items():
            yield self._problem(
                where,
                f"The formula uses `{field}`, which is "
                f"{'itself a formula' if spec.formula else 'not a number or date'}; a formula may "
                "only use number fields and rollups of the same record, and date fields in "
                "`days(start, end)` or `workdays(start, end)`.",
            )
        if unknown or unfit:
            return
        try:
            kind = result_kind(expr, self._kind_of(name))
        except ExpressionError as error:
            yield self._problem(where, f"The formula cannot be used: {error}")
            return
        if kind != "number":
            yield self._problem(
                where,
                f"The formula answers {a_kind(kind)}, but it must answer a number; count the days "
                "between two dates with `days(start, end)` or `workdays(start, end)`.",
            )

    def _actions(self) -> Iterator[Problem]:
        for name, action in self.manifest.actions.items():
            where = f"actions.{name}"
            entity = self.manifest.entities.get(action.entity or "")
            if action.entity and not entity:
                yield self._unknown_entity(f"{where}.entity", action.entity)
            for field, value in action.set.items() if entity else ():
                spec = entity.fields.get(field) or (
                    FieldSpec(type="person") if field == "owner" else None
                )
                if spec is None:
                    yield from self._unknown_fields(f"{where}.set", action.entity, [field])
                    continue
                param = param_named(value)
                if param is not None:
                    yield from self._param(f"{where}.set", action, field, spec, param)
                    continue
                expression = None if spec.computed else set_expression(spec, value)
                if expression is not None:
                    yield from self._computed(
                        f"{where}.set", action.entity, field, spec, expression
                    )
                    continue
                expected = "left out: the field is computed" if spec.computed else None
                expected = expected or (_misfit(spec, value) if value is not None else None)
                if expected:
                    yield self._problem(
                        f"{where}.set",
                        f"`set` gives `{field}` the value `{value}`; it must be {expected}.",
                    )
            if entity and action.when:
                yield from self._condition(f"{where}.when", action.entity, action.when)
            for param, spec in action.params.items():
                if spec.type == "ref":
                    yield from self._reference(f"{where}.params.{param}", spec.to)
            if action.emits and action.emits not in self.manifest.events.emits:
                yield self._problem(
                    f"{where}.emits",
                    f"The action emits `{action.emits}`, which `events.emits` does not list; "
                    "add it there.",
                )
            if action.handler:
                yield from self._handler(f"{where}.handler", action.handler, "action", name)
            if action.each:
                yield from self._each(f"{where}.each", action)
            source = f"{self.module}.{action.entity}"
            if entity and action.create:
                yield from self._create(f"{where}.create", action.create, source)
            if entity and action.mail:
                yield from self._mail(f"{where}.mail", action.mail, source)
            if action.watch:
                yield from self._watch(f"{where}.watch", action.watch)
            if action.preview:
                shown = self.manifest.actions.get(action.preview)
                if (
                    shown is None
                    or not shown.internal
                    or shown.entity != action.entity
                    or not shown.handler
                ):
                    yield self._problem(
                        f"{where}.preview",
                        f"`{action.preview}` must be an internal action of `{action.entity}` "
                        "with a handler: its answer fills this action's params and shows its "
                        "`file` first.",
                    )
                elif foreign := [p for p in shown.params if p not in action.params]:
                    yield self._problem(
                        f"{where}.preview",
                        f"`{action.preview}` reads `{foreign[0]}`, which `{name}` does not ask "
                        "for: a preview's params are the action's own, typed so far.",
                    )

    def _watch(self, where: str, watch: Watch) -> Iterator[Problem]:
        if self.manifest.web is None:
            yield self._problem(where, "A watch searches the web: declare `web: {purpose: …}`.")
        entity = self.manifest.entities.get(watch.entity)
        if entity is None:
            yield self._unknown_entity(f"{where}.entity", watch.entity)
            return
        yield from self._unknown_fields(f"{where}.fields", watch.entity, watch.fields.values())
        setting = self.manifest.settings.get(watch.setting or "")
        if watch.setting and (setting is None or setting.type not in ("text", "longtext")):
            yield self._problem(
                f"{where}.setting",
                f"`{watch.setting}` must be a text setting of this module, one search per line.",
            )

    def _param(
        self, where: str, action: Any, field: str, spec: FieldSpec, param: str
    ) -> Iterator[Problem]:
        given = action.params.get(param)
        if given is None:
            yield self._problem(
                where,
                f"`{field}` takes `params.{param}`, but the action has no parameter `{param}`; it "
                f"has: {_listed(action.params)}.",
            )
        elif not _carries(given, spec, self.module, self.module):
            yield self._problem(
                where,
                f"`params.{param}` is a {given.type}, `{field}` a {spec.type}; give them one type.",
            )

    # An expression in `set` (models.set_expression) answers what the field holds: a number for a
    # number, a day for a date; for a choice, a reference or a person only its options, a field
    # with options among them, or a field pointing at the same.
    def _computed(
        self, where: str, entity: str, field: str, spec: FieldSpec, text: str
    ) -> Iterator[Problem]:
        said = f"`set` gives `{field}` the value `{text}`"
        try:
            expr = parse(text)
            kind = result_kind(expr, self._kind_of(entity))
        except ExpressionError as error:
            yield self._problem(
                where,
                f"{said}; it must be {_misfit(spec, text)}, or an expression over the record's "
                f"fields that answers one: {error}",
            )
            return
        rights = self.manifest.rights
        hidden = {*rights.default.hidden, *(
            name for rules in rights.positions.values()
            for name in rules.get(entity, EntityRights()).hidden
        )} & fields_used(expr)  # fmt: skip
        if hidden:
            yield self._problem(
                where,
                f"{said}, which reads {_listed(sorted(hidden))}, hidden from some positions; the "
                "button would show it to them. Leave it out of the expression.",
            )
            return
        wanted = KIND_OF_TYPE[spec.type]
        if kind not in (wanted, "null"):
            yield self._problem(
                where, f"{said}, which answers {a_kind(kind)}; `{field}` holds {a_kind(wanted)}."
            )
            return
        if spec.type not in ("choice", "ref", "person", "file"):
            return
        unfit = [answer for answer in answers(expr) if not self._answer_fits(entity, answer, spec)]
        if unfit:
            yield self._problem(
                where,
                f"{said}; `{field}` can take only "
                + (
                    f"its options ({_listed(o.value for o in spec.options)}) or a choice field "
                    "with no others"
                    if spec.type == "choice"
                    else f"another {spec.type} field pointing at the same"
                )
                + ".",
            )

    # Whether what an expression answers (a field or a fixed value) fits a choice, reference or
    # person field.
    def _answer_fits(self, entity: str, answer: Value | Name, spec: FieldSpec) -> bool:
        if isinstance(answer, Value):
            return answer.value is None or answer.value in {o.value for o in spec.options}
        if answer.name == "me":
            return spec.type == "person"
        given = self._specs(entity).get(answer.name)
        return (
            given is not None
            and given.type == spec.type
            and {o.value for o in given.options} <= {o.value for o in spec.options}
            and entity_key(self.module, given.to or "") == entity_key(self.module, spec.to or "")
        )

    # Building blocks (models.py): every name they use exists, fits and may be read.
    def _each(self, where: str, action: Any) -> Iterator[Problem]:
        target = self.manifest.actions.get(action.each.action)
        if target is None or not target.entity:
            record_actions = [n for n, a in self.manifest.actions.items() if a.entity]
            yield self._problem(
                f"{where}.action",
                f"`{action.each.action}` is no action on a record of this module; those are: "
                f"{_listed(record_actions)}.",
            )
            return
        unfilled = [n for n, s in target.params.items() if s.required and s.default is None]
        if unfilled:
            yield self._problem(
                f"{where}.action",
                f"`each` fills in nothing, but `{action.each.action}` needs {_listed(unfilled)}; "
                "give the parameter a default or make it optional.",
            )
        if target.entity in self.manifest.entities:
            yield from self._where(f"{where}.where", target.entity, action.each.where)

    # The fields of an entity as a block on its records may read them: an own entity's all, another
    # module's those this module uses; with the system fields and `id`.
    def _readable(self, key: str) -> dict[str, FieldSpec] | None:
        module, _, name = key.partition(".")
        source = self.world.manifests.get(module)
        if source is None or name not in source.entities:
            return None
        entity = source.entities[name]
        fields = {
            field: spec
            for field, spec in entity.fields.items()
            if module == self.module or self._used(f"field:{key}.{field}")
        }
        parent = {entity.parent: FieldSpec(type="ref", to=entity.parent)} if entity.parent else {}
        system = {field: FieldSpec(type=kind) for field, kind in SYSTEM_FIELD_TYPES.items()}
        return {**fields, **parent, **system, "id": FieldSpec(type="ref", to=name)}

    def _create(self, where: str, block: Any, source: str) -> Iterator[Problem]:
        entity = self.manifest.entities.get(block.entity)
        if entity is None or entity.parent:
            yield self._problem(
                f"{where}.entity",
                f"`{block.entity}` is no top-level entity of this module; a block makes records "
                "of the module's own entities, never of another module's (that is its action's "
                "job).",
            )
            return
        readable = self._readable(source) or {}
        yield from self._carried(where, block.entity, block.values, source, readable)
        if block.once:
            spec = entity.fields.get(block.once)
            if block.values.get(block.once) != "id" or not (spec and spec.unique):
                yield self._problem(
                    f"{where}.once",
                    f"`once: {block.once}` needs `{block.once}: id` under `values` and the field "
                    f"`{block.once}` with `unique: true`, so the database keeps one record per "
                    "source.",
                )
        source_name = source.partition(".")[2]
        for index, lines in enumerate(block.lines):
            at = f"{where}.lines[{index}]"
            of = entity_key(source.partition(".")[0], lines.of)
            into = self.manifest.entities.get(lines.into)
            of_spec = self.world.entities.get(of)
            if of_spec is None or of_spec.parent != source_name:
                yield self._problem(
                    f"{at}.of",
                    f"`{lines.of}` is no child entity of `{source}`; its lines are copied from a "
                    "child entity of the record the block starts from.",
                )
                continue
            if into is None or into.parent != block.entity:
                yield self._problem(
                    f"{at}.into", f"`{lines.into}` is no child entity of `{block.entity}`."
                )
                continue
            yield from self._carried(at, lines.into, lines.values, of, self._readable(of) or {})

    def _carried(
        self,
        where: str,
        target: str,
        values: Mapping[str, str],
        source: str,
        readable: Mapping[str, FieldSpec],
    ) -> Iterator[Problem]:
        fields = self.manifest.entities[target].fields
        for name, taken in values.items():
            spec = fields.get(name)
            if spec is None or spec.computed or spec.auto:
                yield self._problem(
                    f"{where}.values.{name}",
                    f"`{name}` is no field of `{target}` that can be written; it has: "
                    f"{_listed(n for n, s in fields.items() if not (s.computed or s.auto))}.",
                )
                continue
            given = readable.get(taken)
            if given is None:
                yield self._problem(
                    f"{where}.values.{name}",
                    f"`{taken}` is not readable of `{source}` here (an own field, a field this "
                    f"module uses, or `id`); it has: {_listed(readable)}.",
                )
            elif not _carries(given, spec, source.partition(".")[0], self.module):
                yield self._problem(
                    f"{where}.values.{name}",
                    f"`{taken}` ({given.type}) does not fit `{name}` ({spec.type}"
                    + (f" to {spec.to}" if spec.to else "")
                    + ").",
                )

    # A mail block (models.MailBlock) on the record of `source`: every addressee and placeholder
    # names what exists and may be read; an address outside the organization needs `mail.outside`.
    def _mail(self, where: str, block: Any, source: str) -> Iterator[Problem]:
        readable = self._readable(source) or {}
        outside = False
        for to in block.to:
            first, _, second = to.partition(".")
            if to in ("owner", "me", "everyone") or to.startswith("position:"):
                continue
            if first == "settings":
                spec = self.manifest.settings.get(second)
                if spec is None or spec.type != "email":
                    emails = [n for n, s in self.manifest.settings.items() if s.type == "email"]
                    yield self._problem(
                        f"{where}.to",
                        f"`{to}` must name an e-mail setting of this module; they are: "
                        f"{_listed(emails)}.",
                    )
                outside = True
                continue
            spec = readable.get(first)
            if second and spec is not None and spec.type == "ref":
                target = entity_key(source.partition(".")[0], spec.to or "")
                spec = (self._readable(target) or {}).get(second)
            if spec is None or spec.type not in ("person", "email"):
                people = [n for n, s in readable.items() if s.type in ("person", "email")]
                links = [
                    f"{n}.<field>" for n, s in readable.items() if s.type == "ref" and n != "id"
                ]
                yield self._problem(
                    f"{where}.to",
                    f"`{to}` is not a person or e-mail field of `{source}` (or of a record it "
                    f"points at); write one of {_listed(['owner', 'me', *people, *links])}, "
                    "`settings.<name>`, `position:<name>` or `everyone`.",
                )
                continue
            outside |= spec.type == "email"
        if outside and (self.manifest.mail is None or self.manifest.mail.outside is None):
            yield self._problem(
                f"{where}.to",
                "This mail goes to an e-mail address, which may be outside the organization: "
                "declare `mail: {outside: {purpose: <why, in German>}}`.",
            )
        for key in ("subject", "text"):
            for used in _PLACEHOLDER.findall(getattr(block, key)):
                if used not in readable:
                    yield self._problem(
                        f"{where}.{key}",
                        f"`{{{used}}}` is not readable of `{source}` here; it has: "
                        f"{_listed(readable)}.",
                    )

    # The kind of value a field of the entity holds in an expression.
    def _kind_of(self, entity: str) -> Callable[[str], str]:
        types = self._types(entity)

        def kind_of(name: str) -> str:
            if name not in types:
                raise ExpressionError(
                    f"`{name}` is not a field of `{entity}`; it has: {_listed(types)}."
                )
            return KIND_OF_TYPE[types[name]]

        return kind_of

    # `when` of an action and `locked_when` of an entity: the last part of `where` names the key
    def _condition(self, where: str, entity: str, text: str) -> Iterator[Problem]:
        key = where.rpartition(".")[2]
        try:
            expr = parse(text)
            kind = result_kind(expr, self._kind_of(entity))
        except ExpressionError as error:
            yield self._problem(where, f"`{key}` cannot be used: {error}")
            return
        if kind != "bool":
            yield self._problem(
                where,
                f"`{key}` must answer yes or no, such as `status == 'draft'`; `{text}` does not.",
            )
        fields = self.manifest.entities[entity].fields
        for node in walk(expr):
            if not (isinstance(node, Operation) and node.operator in ("==", "!=", "in", "not in")):
                continue
            names = [side.name for side in node.operands if isinstance(side, Name)]
            options = [o.value for n in names if n in fields for o in fields[n].options]
            compared = [
                side for operand in node.operands for side in getattr(operand, "items", (operand,))
            ]
            for side in compared if options else ():
                if isinstance(side, Value) and side.value is not None and side.value not in options:
                    yield self._problem(
                        where,
                        f"`{key}` compares `{names[0]}` with `{side.value}`, which is not one of "
                        f"its options ({_listed(options)}).",
                    )

    def _events(self) -> Iterator[Problem]:
        for event in self.manifest.events.emits:
            entity, _, fact = event.partition(".")
            if entity not in self.manifest.entities:
                yield self._unknown_entity("events.emits", entity)
            elif fact in AUTOMATIC_FACTS:
                yield self._problem(
                    "events.emits",
                    f"`{event}` is announced automatically for every record; "
                    "remove it from `emits`.",
                )
        seen: set[str] = set()
        for index, listener in enumerate(self.manifest.events.listens):
            where = f"events.listens[{index}]"
            module, _, local = listener.event.partition(".")
            entity, _, fact = local.partition(".")
            source = self.world.manifests.get(module)
            if not source:
                yield self._problem(
                    where,
                    f"`{listener.event}` names the module `{module}`, which is not here; the "
                    f"modules are: {_listed(self.world.manifests)}.",
                )
            elif not (
                (entity in source.entities and fact in AUTOMATIC_FACTS)
                or local in source.events.emits
            ):
                automatic = [f"{module}.{e}.created|updated|deleted" for e in source.entities]
                declared = [f"{module}.{event}" for event in source.events.emits]
                yield self._problem(
                    where,
                    f"`{module}` announces no event `{listener.event}`; it announces: "
                    f"{_listed([*automatic, *declared])}.",
                )
            elif module != self.module and not self._used(f"event:{listener.event}"):
                yield self._unused(where, f"event:{listener.event}", "It listens to")
            if listener.handler:
                yield from self._handler(f"{where}.handler", listener.handler, "on", listener.event)
                continue
            if listener.key in seen:
                yield self._problem(
                    where,
                    f"`{listener.event}` has a reaction without code twice; put both into one.",
                )
            seen.add(listener.key)
            if source and entity in source.entities:
                if listener.create:
                    yield from self._create(
                        f"{where}.create", listener.create, f"{module}.{entity}"
                    )
                if listener.mail:
                    yield from self._mail(f"{where}.mail", listener.mail, f"{module}.{entity}")

    def _screens(self) -> Iterator[Problem]:
        entities = self.manifest.entities
        for name, screen in self.manifest.screens.items():
            where = f"screens.{name}"
            if screen.kind in ("list", "record", "board") and screen.entity not in entities:
                yield self._unknown_entity(f"{where}.entity", screen.entity)
            elif screen.kind == "list":
                card = (
                    (screen.card.title, screen.card.subtitle, screen.card.value)
                    if screen.card
                    else ()
                )
                used = (*screen.columns, *screen.search, *screen.filters, *sort_fields(screen.sort))
                named = (*used, *filter(None, (*card, screen.group_by)))
                yield from self._unknown_fields(where, screen.entity, named)
                if screen.card and screen.card.image:
                    yield from self._photo_field(
                        f"{where}.card.image", screen.entity, screen.card.image
                    )
                yield from self._where(f"{where}.where", screen.entity, screen.where)
                yield from self._totals(f"{where}.totals", screen.entity, screen.totals)
                grouped = ("group_by", screen.group_by, BOARD_COLUMNS)
                yield from self._kinds(where, screen.entity, [grouped])
            elif screen.kind == "board":
                card = (screen.card.title, screen.card.subtitle, screen.card.value)
                yield from self._unknown_fields(where, screen.entity, filter(None, card))
                if screen.card.image:
                    yield from self._photo_field(
                        f"{where}.card.image", screen.entity, screen.card.image
                    )
                if self._types(screen.entity).get(screen.group_by) not in BOARD_COLUMNS:
                    fitting = [
                        n
                        for n, s in entities[screen.entity].fields.items()
                        if s.type in BOARD_COLUMNS
                    ]
                    yield self._problem(
                        f"{where}.group_by",
                        f"A board groups by a choice, yes/no, reference or person field; "
                        f"`{screen.group_by}` is none. Those of `{screen.entity}` are: "
                        f"{_listed(fitting)}.",
                    )
            elif screen.kind == "record":
                for index, section in enumerate(screen.sections):
                    here = f"{where}.sections[{index}]"
                    yield from self._unknown_fields(here, screen.entity, section.fields)
                    child = section.children
                    if child and (child not in entities or entities[child].parent != screen.entity):
                        children = [n for n, e in entities.items() if e.parent == screen.entity]
                        yield self._problem(
                            f"{here}.children",
                            f"`{child}` is not a child of `{screen.entity}` (an entity with "
                            f"`parent: {screen.entity}`); its children are: {_listed(children)}.",
                        )
                    elif child:
                        yield from self._unknown_fields(here, child, section.columns)
                        yield from self._unknown_fields(here, child, filter(None, [section.check]))
                        yield from self._kinds(here, child, [("check", section.check, ("bool",))])
                yield from self._header(where, screen)
                for index, related in enumerate(screen.related):
                    yield from self._related(f"{where}.related[{index}]", screen.entity, related)
            elif screen.kind == "dashboard":
                for number, section in enumerate(screen.parts):
                    at = f"{where}.sections[{number}]." if screen.sections else f"{where}."
                    parts = [
                        *(
                            (f"tiles[{i}]", t, filter(None, [t.field]))
                            for i, t in enumerate(section.tiles)
                        ),
                        *(
                            (f"lists[{i}]", shown, (*shown.columns, *sort_fields(shown.sort)))
                            for i, shown in enumerate(section.lists)
                        ),
                        *(
                            (
                                f"charts[{i}]",
                                chart,
                                (
                                    chart.by,
                                    *filter(None, [chart.field, chart.split]),
                                    *filter(None, [chart.line and chart.line.field]),
                                ),
                            )
                            for i, chart in enumerate(section.charts)
                        ),
                    ]
                    for part, shown, used in parts:
                        yield from self._part(f"{at}{part}", shown, used)
                for index, entity in enumerate(screen.create):
                    if entity not in entities:
                        yield self._unknown_entity(f"{where}.create[{index}]", entity)
                yield from self._buttons(f"{where}.actions", screen.actions)
            elif screen.kind == "calendar":
                yield from self._calendar(where, screen)
            elif screen.kind == "table":
                yield from self._table(where, screen)
            elif screen.kind == "grid":
                yield from self._grid(where, screen)
            elif screen.kind == "tree":
                yield from self._tree(where, screen)
            elif screen.kind == "map":
                yield from self._map(where, screen)
            elif screen.kind == "canvas":
                yield from self._canvas(where, screen)
        screens = self.manifest.screens.values()
        places = [p.id for s in screens if s.kind == "canvas" for p in s.places]
        twice = sorted({place for place in places if places.count(place) > 1})
        if twice:
            yield self._problem(
                "screens", f"Place {_listed(twice)} stands more than once; a place's id is unique."
            )
        screens, navigation = self.manifest.screens, self.manifest.navigation
        entries = [
            (f"navigation.items[{index}]", item)
            for index, item in enumerate(navigation.items if navigation else ())
        ] + [
            (f"navigation.more[{number}].items[{index}]", item)
            for number, entry in enumerate(navigation.more if navigation else ())
            for index, item in enumerate(entry.items)
        ]
        for where, item in entries:
            if screens and item.screen not in screens:
                yield self._problem(
                    where,
                    f"`{item.screen}` is not a screen of this module; its screens are: "
                    f"{_listed(screens)}.",
                )
        twice = sorted(
            {i.screen for _, i in entries if [e.screen for _, e in entries].count(i.screen) > 1}
        )
        if twice:
            yield self._problem(
                "navigation",
                f"{_listed(twice)} stands in the navigation more than once; each screen has one "
                "place.",
            )

    def _buttons(self, where: str, names: Iterable[str]) -> Iterator[Problem]:
        actions = self.manifest.actions
        fitting = [n for n, action in actions.items() if not action.entity and not action.internal]
        for index, name in enumerate(names):
            if name not in fitting:
                yield self._problem(
                    f"{where}[{index}]",
                    f"A dashboard's button starts an action of the whole module (no `entity`, "
                    f"not `internal`); `{name}` is none. Those of this module are: "
                    f"{_listed(fitting)}.",
                )

    def _totals(self, where: str, entity: str, totals: Iterable[str]) -> Iterator[Problem]:
        types = self._types(entity)
        for name in totals:
            if types.get(name) not in NUMERIC_TYPES:
                numbers = [n for n, kind in types.items() if kind in NUMERIC_TYPES]
                yield self._problem(
                    where,
                    f"A total sums a number field; `{name}` is none. The number fields of "
                    f"`{entity}` are: {_listed(numbers)}.",
                )

    def _header(self, where: str, screen: Any) -> Iterator[Problem]:
        header = screen.header
        if header is None:
            return
        named = (*header.fields, *filter(None, [header.stages]))
        yield from self._unknown_fields(f"{where}.header", screen.entity, named)
        yield from self._kinds(
            f"{where}.header", screen.entity, [("stages", header.stages, ("choice",))]
        )
        badge = header.badge
        if badge and self._types(screen.entity).get(badge) != "choice":
            choices = [n for n, kind in self._types(screen.entity).items() if kind == "choice"]
            yield self._problem(
                f"{where}.header.badge",
                f"The badge shows a choice field; `{badge}` is none. The choice fields of "
                f"`{screen.entity}` are: {_listed(choices)}.",
            )

    # The records of another entity on a record screen: it must point here, and its columns be
    # fields this module may show (another module's only those it uses).
    def _related(self, where: str, entity: str, related: Any) -> Iterator[Problem]:
        key = related.entity if "." in related.entity else f"{self.module}.{related.entity}"
        target = f"{self.module}.{entity}"
        found = self.world.entities.get(key)
        # another module the organization does not have: the shell finds none of its records here
        if found is None and key.partition(".")[0] not in self.world.manifests:
            return
        if found is None:
            yield self._problem(
                f"{where}.entity", f"`{related.entity}` is not an entity of any module here."
            )
            return
        links = [
            *([found.parent] if f"{key.partition('.')[0]}.{found.parent}" == target else []),
            *(name for name, to in references(key, found).items() if to == target),
        ]
        if not links or (related.via and related.via not in links):
            yield self._problem(
                f"{where}.via" if related.via else f"{where}.entity",
                f"`{related.entity}` must point at `{entity}` through `via`; the fields of it that "
                f"do: {_listed(links)}.",
            )
        elif len(links) > 1 and not related.via:
            yield self._problem(
                f"{where}.via",
                f"`{related.entity}` points at `{entity}` through {_listed(links)}; say which with "
                "`via`.",
            )
        if related.when:
            yield from self._condition(f"{where}.when", entity, related.when)
        own = key.partition(".")[0] == self.module
        known = {*found.fields, *SYSTEM_FIELD_TYPES, *([found.parent] if found.parent else [])}
        for column in related.columns:
            if column not in known or (
                not own
                and column not in SYSTEM_FIELD_TYPES
                and not self._used(f"field:{key}.{column}")
            ):
                yield self._problem(
                    f"{where}.columns",
                    f"`{column}` is not a field of `{related.entity}` this module may show"
                    + ("" if own else " (another module's fields: only those it uses)")
                    + ".",
                )

    def _photo_field(self, where: str, entity: str, name: str) -> Iterator[Problem]:
        fields = self.manifest.entities[entity].fields
        if not (name in fields and fields[name].images):
            photos = [field for field, spec in fields.items() if spec.images]
            yield self._problem(
                where,
                f"`{name}` is no photo field of `{entity}` (`type: file` with `images: true`); "
                f"its photo fields are: {_listed(photos)}.",
            )

    # What people bring in from a file (`import:`) and the files the module declares (`exports:`).
    def _exchange(self) -> Iterator[Problem]:
        entities = self.manifest.entities
        for name, entity in entities.items():
            spec = entity.importing
            if spec is None:
                continue
            where = f"entities.{name}.import"
            if entity.parent:
                yield self._problem(
                    where,
                    f"`{name}` belongs to `{entity.parent}`; a file is imported into an entity "
                    "with a list of its own.",
                )
            yield from self._unknown_fields(f"{where}.key", name, spec.key)
            yield from self._unknown_fields(f"{where}.fields", name, spec.fields)
            for field in (*spec.key, *spec.fields):
                found = entity.fields.get(field)
                if found and (
                    found.computed or found.auto or found.readonly or found.type == "file"
                ):
                    yield self._problem(
                        where,
                        f"`{field}` cannot come from a file: it is computed, numbered, filled by "
                        "the module or a file itself.",
                    )
            missing = [key for key in spec.key if spec.fields and key not in spec.fields]
            if missing:
                yield self._problem(
                    f"{where}.key", f"The key {_listed(missing)} must be among `fields` too."
                )
        for name, layout in self.manifest.exports.items():
            yield from self._layout(f"exports.{name}", layout)

    def _layout(self, where: str, layout: Layout) -> Iterator[Problem]:
        entities = self.manifest.entities
        if layout.entity not in entities:
            yield self._unknown_entity(f"{where}.entity", layout.entity)
            return
        columns = [column.field for column in layout.columns if column.field]
        yield from self._unknown_fields(f"{where}.columns", layout.entity, columns)
        yield from self._unknown_fields(f"{where}.sort", layout.entity, sort_fields(layout.sort))
        yield from self._where(f"{where}.where", layout.entity, layout.where)
        target = None
        if layout.by:
            spec = self._specs(layout.entity).get(layout.by)
            target = spec.to.removeprefix(f"{self.module}.") if spec and spec.to else None
            if target not in entities:
                links = [n for n, s in self._specs(layout.entity).items() if s.type == "ref"]
                yield self._problem(
                    f"{where}.by",
                    f"`by` names a reference of `{layout.entity}` to an entity of this module "
                    f"(or its parent); its references are: {_listed(links)}.",
                )
                target = None
        known = {"today", *(self._specs(target) if target else ())}
        for place, text in [
            ("file", layout.file),
            *((f"cells.{c}", t) for c, t in layout.cells.items()),
        ]:
            for used in _PLACEHOLDER.findall(text):
                if used not in known:
                    yield self._problem(
                        f"{where}.{place}",
                        f"`{{{used}}}` is neither `{{today}}` nor a field of the record named by "
                        f"`by`; possible: {_listed(sorted(known))}.",
                    )

    # A tile, chart or list of a dashboard, or the start page's figure and hint.
    # A component the manifest names is a file of the module's `ui/` with a test beside it
    # (docs/SCREENS.md); whether it builds and its tests pass is the module's tests' business.
    def _components(self) -> Iterator[Problem]:
        if not self.folder:
            return
        for where, component in self.manifest.components.items():
            for file, missing in (
                (f"ui/{component}.tsx", "it is missing"),
                (
                    f"ui/{component}.test.tsx",
                    "a custom screen without a test is refused: render it with sample records "
                    "(`renderScreen` from `@inferdopt/ui/testing`) and check what it shows",
                ),
            ):
                if not (self.folder / file).is_file():
                    yield self._problem(where, f"`{component}` needs `{file}`; {missing}.")

    def _part(self, where: str, shown: Any, used: Iterable[str]) -> Iterator[Problem]:
        if shown.entity not in self.manifest.entities:
            yield self._unknown_entity(f"{where}.entity", shown.entity)
            return
        yield from self._unknown_fields(where, shown.entity, used)
        yield from self._where(f"{where}.where", shown.entity, shown.where)
        for side in ("income", "expense"):
            yield from self._where(f"{where}.{side}", shown.entity, getattr(shown, side, {}))
        line = getattr(shown, "line", None)
        if line:
            yield from self._where(f"{where}.line.where", shown.entity, line.where)
        for at, measured in (("", shown), (".line", line)):
            field = getattr(measured, "field", None)
            if field and self._types(shown.entity).get(field, "int") not in NUMERIC_TYPES:
                yield self._problem(
                    f"{where}{at}.field",
                    f"`{measured.metric}` needs a number field; `{field}` is none.",
                )
        split = self._types(shown.entity).get(getattr(shown, "split", None) or "")
        if split not in ("choice", "ref", "person", None):
            yield self._problem(
                f"{where}.split",
                f"`split` breaks the figures down by a choice, reference or person; "
                f"`{shown.split}` is a {split} field.",
            )
        by = self._types(shown.entity).get(getattr(shown, "by", ""))
        kinds = _CHART_BY.get(getattr(shown, "kind", ""))
        if kinds and by is not None and by not in kinds:
            yield self._problem(
                f"{where}.by",
                f"a {shown.kind} counts by a {' or '.join(kinds)} field; "
                f"`{shown.by}` is a {by} field.",
            )
        if getattr(shown, "period", None) and by not in ("date", "datetime", None):
            yield self._problem(
                f"{where}.period",
                f"`period` counts by day, week, month or year of a date field; "
                f"`{shown.by}` is a {by} field.",
            )

    def _start(self) -> Iterator[Problem]:
        start = self.manifest.start
        for key, tile in (("figure", start.figure), ("hint", start.hint)) if start else ():
            if tile:
                yield from self._part(f"start.{key}", tile, filter(None, [tile.field]))
        widgets = start.widgets if start else ()
        keys = [widget.key for widget in widgets]
        twice = sorted({key for key in keys if keys.count(key) > 1})
        if twice:
            yield self._problem("start.widgets", f"{_listed(twice)} stands twice.")
        screens, served = self.manifest.screens, self._served()
        for index, widget in enumerate(widgets):
            where = f"start.widgets[{index}]"
            if widget.screen and widget.screen not in screens:
                yield self._problem(
                    f"{where}.screen",
                    f"`{widget.screen}` is not a screen of this module; its screens are: "
                    f"{_listed(screens)}.",
                )
            columns = [column.key for column in widget.columns]
            doubled = sorted({key for key in columns if columns.count(key) > 1})
            if doubled:
                yield self._problem(f"{where}.columns", f"{_listed(doubled)} stands twice.")
            for key in sorted(ROW_KEYS.keys() & set(columns)):
                yield self._problem(
                    f"{where}.columns",
                    f"`{key}` is {ROW_KEYS[key]}, not a column; name the column otherwise.",
                )
            if served is not None and ("GET", widget.route) not in served:
                yield self._problem(
                    f"{where}.route",
                    f'The widget is filled by `@route("GET", "{widget.route}")` in `routes.py`, '
                    f"which answers {WIDGET_ANSWERS[widget.kind]}; it is missing.",
                )

    # The signed-in routes `routes.py` declares, as (method, path); None where it is not read.
    def _served(self) -> set[tuple[str, str]] | None:
        tree = self._files.get("routes")
        if not self.folder or isinstance(tree, SyntaxError):
            return None
        return {
            (args[0].value, args[1].value)
            for node in (ast.walk(tree) if tree else ())
            if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "route"
            and len(args := node.args) == 2
            and all(isinstance(a, ast.Constant) for a in args)
            and not any(k.arg == "public" for k in node.keywords)
        }  # fmt: skip

    def _calendar(self, where: str, screen: CalendarScreen) -> Iterator[Problem]:
        if screen.entity not in self.manifest.entities:
            yield self._unknown_entity(f"{where}.entity", screen.entity)
            return
        types = self._types(screen.entity)
        named = [screen.start, screen.end, screen.group_by, screen.color_by]
        yield from self._unknown_fields(where, screen.entity, filter(None, named))
        yield from self._where(f"{where}.where", screen.entity, screen.where)
        days = ("datetime",) if screen.view == "week" else ("date", "datetime")
        wanted = (
            ("start", screen.start, days),
            ("end", screen.end, (types.get(screen.start),)),
            ("group_by", screen.group_by, ("ref", "person", "choice")),
            ("color_by", screen.color_by, ("choice", "color")),
        )
        yield from self._kinds(where, screen.entity, wanted)
        if screen.timeline and not screen.end:
            yield self._problem(
                f"{where}.timeline",
                "A timeline draws each record from `start` to `end`: give it `end`, or leave "
                "`timeline` out for things on one day.",
            )

    def _grid(self, where: str, screen: GridScreen) -> Iterator[Problem]:
        entity = self.manifest.entities.get(screen.entity)
        if entity is None:
            yield self._unknown_entity(f"{where}.entity", screen.entity)
            return
        types, value = self._types(screen.entity), screen.value.field
        named = [screen.rows, screen.date, *filter(None, [value])]
        yield from self._unknown_fields(where, screen.entity, named)
        yield from self._where(f"{where}.where", screen.entity, screen.where)
        wanted = (
            ("rows", screen.rows, ("choice", "person", "ref")),
            ("date", screen.date, ("date",)),
            ("value.field", value, sorted(NUMERIC_TYPES)),
        )
        yield from self._kinds(where, screen.entity, wanted)
        if isinstance(screen.limit, str) and screen.rows in types:
            refs = [screen.rows] if types[screen.rows] == "ref" else []
            yield from self._limit(f"{where}.limit", screen.entity, screen.limit, refs)
        if screen.edit:
            yield from self._typed(f"{where}.edit", screen, entity)

    # Each `(key, field, kinds)`: the field a screen names under `key` is of one of the kinds; one
    # it leaves out or the entity does not have is said elsewhere.
    def _kinds(
        self,
        where: str,
        entity: str,
        wanted: Iterable[tuple[str, str | None, Iterable[str | None]]],
    ) -> Iterator[Problem]:
        types = self._types(entity)
        for key, field, kinds in wanted:
            allowed = [kind for kind in kinds if kind]
            if field in types and types[field] not in allowed:
                yield self._problem(
                    f"{where}.{key}",
                    f"`{key}` takes a {' or '.join(allowed)} field; "
                    f"`{field}` is a {types[field]} field.",
                )

    # A tree hangs records under others of the same entity: `parent` points from it to itself.
    def _tree(self, where: str, screen: TreeScreen) -> Iterator[Problem]:
        entity = self.manifest.entities.get(screen.entity)
        if entity is None:
            yield self._unknown_entity(f"{where}.entity", screen.entity)
            return
        yield from self._unknown_fields(where, screen.entity, screen.columns)
        yield from self._where(f"{where}.where", screen.entity, screen.where)
        own = (screen.entity, f"{self.module}.{screen.entity}")
        parents = [
            name for name, spec in entity.fields.items() if spec.type == "ref" and spec.to in own
        ]
        if screen.parent not in parents:
            yield self._problem(
                f"{where}.parent",
                f"A tree hangs each `{screen.entity}` under another one: `parent` is a reference "
                f"of `{screen.entity}` to itself (`type: ref, to: {screen.entity}`); "
                f"`{screen.parent}` is none. Such references of `{screen.entity}`: "
                f"{_listed(parents)}.",
            )

    # Pins on a map: a position in two decimal fields, coloured by a choice's tones.
    def _map(self, where: str, screen: MapScreen) -> Iterator[Problem]:
        if screen.entity not in self.manifest.entities:
            yield self._unknown_entity(f"{where}.entity", screen.entity)
            return
        named = (screen.lat, screen.lng, *filter(None, [screen.label, screen.color_by]))
        yield from self._unknown_fields(where, screen.entity, (*named, *screen.fields))
        yield from self._where(f"{where}.where", screen.entity, screen.where)
        wanted = (
            ("lat", screen.lat, ("decimal",)),
            ("lng", screen.lng, ("decimal",)),
            ("color_by", screen.color_by, ("choice",)),
        )
        yield from self._kinds(where, screen.entity, wanted)

    # Typing a number into a grid's cell makes a record of the row's value, the period's first day
    # and that number: nothing else may be needed.
    def _typed(self, where: str, screen: GridScreen, entity: Entity) -> Iterator[Problem]:
        value = screen.value.field
        if value is None:
            yield self._problem(where, "Typing into a cell sets a sum's field; a count has none.")
            return
        filled = {screen.rows, screen.date, value}
        computed = [
            name for name in filled if (s := entity.fields.get(name)) and (s.computed or s.readonly)
        ]
        missing = [
            name
            for name, spec in entity.fields.items()
            if spec.required and spec.default is None and not spec.auto and name not in filled
        ]
        for wrong, message in (
            (entity.parent, f"`{screen.entity}` belongs to a `{entity.parent}`; a cell has none."),
            (computed, f"{_listed(sorted(computed))} cannot be typed (computed or readonly)."),
            (
                missing,
                f"A record made from a cell holds only `{screen.rows}`, `{screen.date}` and "
                f"`{value}`; {_listed(missing)} is required without a default.",
            ),
        ):
            if wrong:
                yield self._problem(where, f"{message} Leave `edit` out.")

    def _table(self, where: str, screen: TableScreen) -> Iterator[Problem]:
        keys = [column.key for column in screen.columns]
        twice = sorted({key for key in keys if keys.count(key) > 1})
        if twice:
            yield self._problem(f"{where}.columns", f"{_listed(twice)} stands twice.")
        types = {column.key: column.type for column in screen.columns}
        chart = screen.chart
        for key in [chart.x, *chart.y] if chart else ():
            if key not in types:
                yield self._problem(
                    f"{where}.chart", f"`{key}` is not a column; the columns are: {_listed(keys)}."
                )
        for key in chart.y if chart else ():
            if key in types and types[key] not in NUMERIC_TYPES:
                yield self._problem(f"{where}.chart.y", f"`{key}` is no number column.")
        served = self._served()
        if served is not None and ("GET", screen.route) not in served:
            yield self._problem(
                f"{where}.route",
                f'The rows come from `@route("GET", "{screen.route}")` in `routes.py`, which '
                'answers `{"rows": [...]}`; it is missing.',
            )

    # What a place reads: an own entity, its fields, a number to add up (a date for min and max);
    # with the catalog, that its component is one, in a size it takes, with props of its type.
    def _canvas(self, where: str, screen: CanvasScreen) -> Iterator[Problem]:
        for index, place in enumerate(screen.places):
            here, data = f"{where}.places[{index}]", place.data
            if data and data.source not in self.manifest.entities:
                yield self._unknown_entity(f"{here}.data.source", data.source)
                continue
            if data:
                field = data.metric and data.metric.field
                sort = sort_fields(data.sort) if data.sort else []
                used = [*data.fields, *sort, *filter(None, [field, data.group_by])]
                yield from self._unknown_fields(f"{here}.data", data.source, used)
                yield from self._where(f"{here}.data.filter", data.source, data.filter)
                sums = data.metric and data.metric.op in ("sum", "avg")
                adds = NUMERIC_TYPES if sums else _ORDERED_TYPES
                yield from self._kinds(f"{here}.data", data.source, [("metric", field, adds)])
                yield from self._over_time(f"{here}.data", data)
            if self.world.catalog is not None:
                yield from self._place(here, place, self.world.catalog)

    # A running figure, a line and a split columns run over the periods of a date; a line adds a
    # number, a split is the amount's sign or a choice of two options.
    def _over_time(self, where: str, data: PlaceData) -> Iterator[Problem]:
        running = any(metric and metric.running for metric in (data.metric, data.line))
        if running or data.line or data.split:
            dates = ("date", "datetime")
            yield from self._kinds(where, data.source, [("group_by", data.group_by, dates)])
        if data.line:
            yield from self._unknown_fields(where, data.source, filter(None, [data.line.field]))
            sums = NUMERIC_TYPES if data.line.op in ("sum", "avg") else _ORDERED_TYPES
            yield from self._kinds(where, data.source, [("line", data.line.field, sums)])
        if not data.split:
            return
        if data.split == SIGN:
            numbers = data.metric and data.metric.op == "sum"
            if not numbers:
                yield self._problem(f"{where}.split", "`sign` splits a `sum` of an amount.")
            return
        spec = self._specs(data.source).get(data.split)
        if spec is None:
            yield from self._unknown_fields(where, data.source, [data.split])
        elif spec.type != "choice" or len(spec.options) != 2:
            yield self._problem(
                f"{where}.split",
                f"`split` is `sign` or a choice of two options; `{data.split}` is none.",
            )

    def _parts(self, data: PlaceData) -> tuple[str, ...]:
        if data.split == SIGN:
            return SIGN_PARTS
        spec = self._specs(data.source).get(data.split or "")
        return tuple(option.value for option in spec.options) if spec else ()

    def _place(
        self, where: str, place: Place, catalog: Mapping[str, Mapping[str, Any]]
    ) -> Iterator[Problem]:
        entry = catalog.get(place.component)
        if entry is None:
            places = [i for i, e in catalog.items() if e["group"] in PLACE_GROUPS]
            yield self._problem(
                f"{where}.component",
                f"`{place.component}` is no component of the catalog; parts for a place are: "
                f"{_listed(places)}.",
            )
            return
        if place.size not in entry["sizes"]:
            yield self._problem(
                f"{where}.size", f"`{place.component}` takes {_listed(entry['sizes'])}."
            )
        kind, data = entry["kind"], place.data
        if (kind == "plain") != (data is None):
            needs = "`data` only for parts that show records" if data else "`data.source`"
            yield self._problem(f"{where}.data", f"`{place.component}` takes {needs}.")
            return
        props = {prop["name"]: prop for prop in entry["props"]}
        wired = {*WIRED_PROPS[kind], *(n for n, p in props.items() if p["kind"] == "callback")}
        metric = data and place_metric(data, kind)
        keys = [*self._types(data.source), "id"] if data else []
        if metric:
            keys = ["group", "title", *figure_keys(data, metric, self._parts(data))]
        if kind == "import" and not self.manifest.entities[data.source].importing:
            yield self._problem(
                f"{where}.data.source",
                f"`{place.component}` brings rows into `{data.source}`: give it `import: {{}}`.",
            )
        for name, value in place.props.items():
            prop = props.get(name)
            if prop is None or name in wired:
                takes = [n for n in props if n not in wired]
                yield self._problem(
                    f"{where}.props.{name}",
                    f"`{place.component}` takes no `{name}` here; it takes: {_listed(takes)}.",
                )
            elif not _accepts(prop, value):
                values = f" ({_listed(map(str, prop['values']))})" if prop.get("values") else ""
                yield self._problem(
                    f"{where}.props.{name}", f"`{value}` is no {prop['type']}{values}."
                )
            elif kind == "rows" and name in FIELD_PROPS and str(value) not in keys:
                yield self._problem(
                    f"{where}.props.{name}",
                    f"`{value}` is no key of the rows; they have: {_listed(keys)}.",
                )
        over_time = data and (data.line or data.split)
        if over_time and "line" not in props:
            charts = [i for i, e in catalog.items() if any(p["name"] == "y2" for p in e["props"])]
            yield self._problem(
                f"{where}.data",
                f"`line` and `split` are drawn by {_listed(charts)}, not `{place.component}`.",
            )
        filled = {
            "title",
            *FILLED_PROPS[kind],
            *(FILLED_BY_METRIC if metric else ()),
            *(FILLED_BY_LINE if over_time else ()),
        }
        missing = [
            name
            for name, prop in props.items()
            if prop["required"] and name not in (*place.props, *wired, *filled)
        ]
        if missing:
            yield self._problem(f"{where}.props", f"`{place.component}` needs {_listed(missing)}.")

    def _where(self, where: str, entity: str, conditions: Mapping[str, Any]) -> Iterator[Problem]:
        specs = self._specs(entity)
        yield from self._unknown_fields(where, entity, conditions)
        for field, condition in conditions.items():
            tests = condition if isinstance(condition, dict) else {"eq": condition}
            spec = specs.get(field)
            for operator, operand in tests.items() if spec else ():
                if operator not in _comparisons(spec.type):
                    yield self._problem(
                        where,
                        f"`{operator}` cannot compare `{field}`, a {spec.type} field; "
                        f"it takes: {_listed(_comparisons(spec.type))}.",
                    )
                    continue
                if isinstance(operand, dict):
                    yield from self._other_records(where, operand)
                    continue
                values = operand if operator in ("in", "not_in") else [operand]
                for value in () if operator == "null" else values:
                    expected = None if value is None else _misfit(spec, value, WHERE_KEYWORDS)
                    if expected:
                        yield self._problem(
                            where, f"`{field}` is compared with `{value}`; it must be {expected}."
                        )

    # `{entity: contract, field: customer, where: {...}}`: the values of one field of records of
    # an own entity, or of another module's that a required contract lists.
    def _other_records(self, where: str, asked: Mapping[str, Any]) -> Iterator[Problem]:
        module, _, name = entity_key(self.module, asked["entity"]).partition(".")
        if module == self.module:
            if name not in self.manifest.entities:
                yield self._unknown_entity(where, name)
                return
            yield from self._unknown_fields(where, name, [asked["field"]])
            yield from self._where(where, name, asked.get("where") or {})
            return
        key = f"{module}.{name}"
        if not self._used(f"entity:{key}"):
            yield self._unused(where, f"entity:{key}", "It reads")
            return
        for used in [asked["field"], *(asked.get("where") or {})]:
            if used not in {"id", *SYSTEM_FIELD_TYPES} and not self._used(f"field:{key}.{used}"):
                yield self._unused(where, f"field:{key}.{used}", "It reads")

    def _connectors(self) -> Iterator[Problem]:
        for name, use in self.manifest.connectors.items():
            for entity in use.fills:
                spec = self.manifest.entities.get(entity)
                if spec is None:
                    yield self._problem(
                        f"connectors.{name}.fills",
                        f"`{entity}` is no entity of this module; it has: "
                        f"{_listed(self.manifest.entities)}.",
                    )
                elif spec.parent:
                    yield self._problem(
                        f"connectors.{name}.fills",
                        f"`{entity}` belongs to `{spec.parent}` and is seen with it: name "
                        f"`{spec.parent}` in `fills` instead.",
                    )

    def _schedules(self) -> Iterator[Problem]:
        actions = self.manifest.actions
        for index, schedule in enumerate(self.manifest.schedules):
            where = f"schedules[{index}]"
            action = actions.get(schedule.action)
            unfilled = [
                name
                for name, spec in (action.params if action else {}).items()
                if spec.required and spec.default is None
            ]
            if not action:
                yield self._problem(
                    where,
                    f"`{schedule.action}` is not an action of this module; its actions are: "
                    f"{_listed(actions)}.",
                )
            elif action.entity:
                yield self._problem(
                    where,
                    f"`{schedule.action}` works on one `{action.entity}`; a schedule runs an "
                    "action without `entity`, whose handler finds the records itself.",
                )
            elif unfilled:
                yield self._problem(
                    where,
                    f"On a schedule nobody fills in {_listed(unfilled)} of `{schedule.action}`; "
                    "give the parameter a default or make it optional.",
                )

    def _settings(self) -> Iterator[Problem]:
        for name, spec in self.manifest.settings.items():
            if spec.type == "file":
                yield from self._bundled(name, spec.default)
                yield from self._document(name, spec)
                continue
            expected = None if spec.default is None else _misfit(spec, spec.default, {})
            if expected:
                yield self._problem(
                    f"settings.{name}.default",
                    f"The default `{spec.default}` does not fit; it must be {expected}.",
                )

    # A document's texts are text settings of the module; what prints it, an action on a record.
    def _document(self, name: str, spec: SettingSpec) -> Iterator[Problem]:
        settings, actions = self.manifest.settings, self.manifest.actions
        texts = [n for n, s in settings.items() if s.type in ("text", "longtext")]
        for text in spec.texts:
            if text not in texts:
                yield self._problem(
                    f"settings.{name}.texts",
                    f"`{text}` must be a text setting of this module; they are: {_listed(texts)}.",
                )
        printing = actions.get(spec.print or "")
        if spec.print and (
            printing is None or not printing.entity or printing.params or printing.internal
        ):
            yield self._problem(
                f"settings.{name}.print",
                f"`{spec.print}` must be an action of this module on a record that people run, "
                "asks for nothing and gives back the document as a file.",
            )
            return
        entity = self.manifest.entities.get(printing.entity or "") if printing else None
        for field in spec.example:
            if entity is not None and field not in entity.fields:
                yield self._problem(
                    f"settings.{name}.example", f"`{field}` is no field of the action's record."
                )

    # A file setting's default is the file that comes with the module, a path in its folder.
    def _bundled(self, name: str, default: Any) -> Iterator[Problem]:
        if default is None or (
            isinstance(default, str) and (not self.folder or module_file(self.folder, default))
        ):
            return
        yield self._problem(
            f"settings.{name}.default",
            f"`{default}` is no file in the module's folder; a file setting's default names the "
            "file that comes with the module, such as `templates/rechnung.docx`.",
        )

    def _rights(self) -> Iterator[Problem]:
        default = self.manifest.rights.default
        if any(":" in (rule or "") for rule in _rules(default)) or default.hidden:
            yield self._problem(
                "rights.default",
                "The default applies to every entity, so it cannot name a field: use `none`, "
                "`own`, `team`, `selected` or `all` and no `hidden`.",
            )
        for position, rules in self.manifest.rights.positions.items():
            for name, rights in rules.items():
                where = f"rights.positions.{position}.{name}"
                entity = self.manifest.entities.get(name)
                if not entity:
                    yield self._unknown_entity(where, name)
                    continue
                if entity.parent:
                    yield self._problem(
                        where,
                        f"`{name}` follows its parent `{entity.parent}`; set the rule on "
                        f"`{entity.parent}` and remove this one.",
                    )
                    continue
                yield from self._unknown_fields(f"{where}.hidden", name, rights.hidden)
                key = f"{self.module}.{name}"
                refs = references(key, entity)
                people = [name for name, spec in entity.fields.items() if spec.type == "person"]
                if rights.read == "none" and any(
                    rule not in (None, "none") for rule in (rights.create, rights.delete)
                ):
                    yield self._problem(
                        where,
                        "Adding or deleting records needs seeing them: give `read` a rule too, or "
                        "set `create` and `delete` to `none`.",
                    )
                for rule in filter(None, _rules(rights)):
                    assigned = rule.partition("assigned:")[2]
                    if assigned and rule not in self.world.assignable.get(key, {}):
                        yield self._problem(
                            where,
                            f"`{rule}` must name an entity of this module that points at `{name}` "
                            "(its child, or with one ref field to it) and a person field of it; "
                            f"possible here: {_listed(self.world.assignable.get(key, {}))}.",
                        )
                    named = rule.partition("named:")[2]
                    if named and named not in people:
                        yield self._problem(
                            where,
                            f"`{rule}` must name a person field of `{name}`; its person fields "
                            f"are: {_listed(people)}.",
                        )
                    field = rule.partition("follows:")[2]
                    if field and field not in refs:
                        yield self._problem(
                            where,
                            f"`{rule}` must name a ref field of `{name}`; its ref fields are: "
                            f"{_listed(refs)}.",
                        )
                    elif field and field not in self.world.followable.get(key, {}):
                        yield self._problem(
                            where,
                            f"`{rule}` cannot be used: the reference `{field}` leads back to "
                            f"`{name}` in a circle. Use another rule.",
                        )

    # Everything `promises` names is there; a field marked `sensitivity` is promised on purpose.
    def _promises(self) -> Iterator[Problem]:
        manifest, promised = self.manifest, self.manifest.promises
        named = [
            *(("entities", f"entity:{self.module}.{e}") for e in promised.entities),
            *(
                (f"entities.{e}", f"field:{self.module}.{e}.{f}")
                for e, fields in promised.entities.items()
                for f in fields
            ),
            *(("actions", f"action:{self.module}.{a}") for a in promised.actions),
            *(("events", f"event:{self.module}.{e}") for e in promised.events),
        ]
        for where, item in named:
            if missing := absent(manifest, item):
                yield self._problem(f"promises.{where}", f"{missing}.")
        for entity, fields in promised.entities.items():
            specs = manifest.entities[entity].fields if entity in manifest.entities else {}
            marked = promised.sensitive.get(entity, ())
            for field in fields:
                spec = specs.get(field)
                if spec and spec.sensitivity and field not in marked:
                    yield self._problem(
                        f"promises.entities.{entity}",
                        f"`{entity}.{field}` is marked `sensitivity: {spec.sensitivity}`; promise "
                        f"it only on purpose, by naming it under `promises.sensitive.{entity}` "
                        "as well (an admin approves that change), or leave it out.",
                    )
        for entity, fields in promised.sensitive.items():
            specs = manifest.entities[entity].fields if entity in manifest.entities else {}
            for field in fields:
                marked = (spec := specs.get(field)) and spec.sensitivity
                if field not in promised.entities.get(entity, ()) or not marked:
                    yield self._problem(
                        f"promises.sensitive.{entity}",
                        f"`{entity}.{field}` is listed as sensitive, but it is not both promised "
                        f"under `promises.entities.{entity}` and marked `sensitivity`; remove it.",
                    )

    # Everything `uses` names is another module here that promises it.
    def _uses(self) -> Iterator[Problem]:
        contracts = self.world.contracts
        for module, surface in self.manifest.uses.items():
            where = f"uses.{module}"
            if module == self.module or module not in self.world.manifests:
                others = sorted(set(self.world.manifests) - {self.module})
                yield self._problem(
                    where,
                    f"`{module}` is {'this module' if module == self.module else 'not here'}; "
                    f"`uses` names other modules: {_listed(others)}.",
                )
                continue
            asked = [
                *((f"{where}.entities", f"entity:{module}.{e}") for e in surface.entities),
                *(
                    (f"{where}.entities.{e}", f"field:{module}.{e}.{f}")
                    for e, fields in surface.entities.items()
                    for f in fields
                ),
                *((f"{where}.actions", f"action:{module}.{a}") for a in surface.actions),
                *((f"{where}.events", f"event:{module}.{e}") for e in surface.events),
            ]
            promised = contracts.promise(module).items
            for place, item in asked:
                if item not in promised:
                    yield self._problem(
                        place,
                        f"`{item.partition(':')[2]}` is not promised to other modules; "
                        f"{contracts.advice(self.module, item)}.",
                    )

    # A catalog name this module carries: its promise holds the whole frozen minimum.
    def _provides(self) -> Iterator[Problem]:
        promise = self.world.contracts.promise(self.module)
        for capability in self.manifest.provides:
            contract = self.world.capabilities.get(capability)
            if not contract:
                yield self._problem(
                    "provides",
                    f"`{capability}` has no contract; add `capabilities/{capability}.yaml` or "
                    "remove it from `provides`.",
                )
                continue
            if contract.module != self.module:
                yield self._problem(
                    "provides",
                    f"`{capability}` is the contract of the module `{contract.module}`; this "
                    "module cannot provide it.",
                )
                continue
            # a promised entity always carries its system fields
            fields = {
                entity: {**SYSTEM_FIELD_TYPES, **{f: s.type for f, s in specs.items()}}
                for entity, specs in promise.entities.items()
            }
            promised: list[tuple[str, str | None, str | None]] = [
                (f"the field `{entity}.{field}`", kind, fields.get(entity, {}).get(field))
                for entity, shape in contract.entities.items()
                for field, kind in shape.fields.items()
            ]
            for name, shape in contract.actions.items():
                action = promise.actions.get(name)
                promised.append((f"the action `{name}`", "action", "action" if action else None))
                promised.append(
                    (f"the entity of the action `{name}`", shape.entity, action and action.entity)
                )
                promised += [
                    (
                        f"the parameter `{param}` of the action `{name}`",
                        kind,
                        action.params[param].type if action and param in action.params else None,
                    )
                    for param, kind in shape.params.items()
                ]
            promised += [
                (f"the event `{event}`", "event", "event" if event in promise.events else None)
                for event in contract.events
            ]
            for what, expected, found in promised:
                if expected != found:
                    yield self._problem(
                        "provides",
                        f"`{capability}` asks the module to promise {what} as `{expected}`, but "
                        f"its `promises` hold {f'`{found}`' if found else 'nothing'} there; "
                        "promise it as the contract says.",
                    )

    def _requires(self) -> Iterator[Problem]:
        for capability in self.manifest.requires:
            contract = self.world.capabilities.get(capability)
            provider = self.world.manifests.get(contract.module) if contract else None
            if not contract:
                yield self._problem(
                    "requires",
                    f"`{capability}` has no contract in `capabilities/`; the contracts are: "
                    f"{_listed(self.world.capabilities)}.",
                )
            elif contract.module == self.module:
                yield self._problem(
                    "requires", f"`{capability}` is this module's own capability; remove it."
                )
            elif not provider or capability not in provider.provides:
                yield self._problem(
                    "requires",
                    f"`{capability}` is required, but the module `{contract.module}` that "
                    "provides it is not here; add that module.",
                )

    @cached_property
    def _files(self) -> dict[str, ast.Module | SyntaxError]:
        files: dict[str, ast.Module | SyntaxError] = {}
        for path in sorted(self.folder.glob("*.py")) if self.folder else ():
            try:
                files[path.stem] = ast.parse(path.read_text(encoding="utf-8"))
            except SyntaxError as error:
                files[path.stem] = error
        return files

    def _handler(self, where: str, path: str, decorator: str, name: str) -> Iterator[Problem]:
        file, _, function = path.partition(".")
        tree = self._files.get(file)
        if not self.folder or isinstance(tree, SyntaxError):
            return
        expected = f'`@{decorator}("{name}")`'
        found = [
            node
            for node in (tree.body if tree else ())
            if isinstance(node, ast.FunctionDef) and node.name == function
        ]
        if not found:
            yield self._problem(
                where,
                f"`{path}` needs a function `{function}` in `{file}.py`, decorated with "
                f"{expected}; it is missing.",
            )
        elif (decorator, name) not in {_decorator(node) for node in found[0].decorator_list}:
            yield self._problem(
                where,
                f"The function `{function}` in `{file}.py` must be decorated with {expected}.",
            )

    # What the code reads or calls in other modules must be guaranteed by a required capability.
    def _code(self) -> Iterator[Problem]:
        for file, tree in self._files.items():
            if isinstance(tree, SyntaxError):
                yield self._problem(
                    f"{file}.py", f"Line {tree.lineno} is not valid Python: {tree.msg}."
                )
                continue
            for node in ast.walk(tree):
                yield from self._reach(f"{file}.py", node)
                used, target = _decorator(node)
                module, _, name = (target or "").partition(".")
                if used not in ("records", "call") or not name or module == self.module:
                    continue
                item = f"{'entity' if used == 'records' else 'action'}:{target}"
                if not self._used(item):
                    what = "reads" if used == "records" else "calls"
                    yield self._unused(f"{file}.py", item, f"Line {node.lineno} {what}")

    # What the code takes from outside or from long work must be declared in module.yaml:
    # `ctx.web` needs `web`, `ctx.connector("x")` needs `connectors.x`, `ctx.job` an action
    # declared `long: true`.
    def _reach(self, where: str, node: ast.AST) -> Iterator[Problem]:
        manifest, line = self.manifest, getattr(node, "lineno", 0)
        member = _ctx_member(node)
        if member == "web" and manifest.web is None:
            yield self._problem(
                where, f"Line {line} uses `ctx.web`; declare `web: {{purpose: <why, in German>}}`."
            )
        if member == "job" and not any(action.long for action in manifest.actions.values()):
            yield self._problem(
                where,
                f"Line {line} uses `ctx.job`, which only the handler of an action declared "
                "`long: true` has; declare the action `long: true` or leave `ctx.job` out.",
            )
        called, name = _decorator(node)
        if called == "connector" and _ctx_member(getattr(node, "func", None)) == "connector":
            if name is None:
                yield self._problem(
                    where, f"Line {line}: `ctx.connector` takes the connector's name as text."
                )
            elif name not in manifest.connectors:
                yield self._problem(
                    where,
                    f"Line {line} uses the connector `{name}`, which `connectors` does not "
                    f"declare; it declares: {_listed(manifest.connectors)}.",
                )


# The member of the context an expression reaches: 'web' for `ctx.web.search(...)`.
def _ctx_member(node: ast.AST | None) -> str | None:
    if not isinstance(node, ast.Attribute):
        return None
    if isinstance(node.value, ast.Name) and node.value.id == "ctx":
        return node.attr
    return None


# The called name and its first text argument: ('action', 'send_offer') for `@action("send_offer")`.
def _decorator(node: ast.AST) -> tuple[str | None, str | None]:
    if not isinstance(node, ast.Call):
        return None, None
    function = node.func
    called = getattr(function, "attr", None) or getattr(function, "id", None)
    first = node.args[0] if node.args else None
    is_text = isinstance(first, ast.Constant) and isinstance(first.value, str)
    return called, first.value if is_text else None
