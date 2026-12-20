from __future__ import annotations

from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from decimal import ROUND_CEILING, ROUND_FLOOR, Decimal
from typing import Any

from psycopg import sql

from module_platform.data.errors import Invalid
from module_platform.data.schema import EntityInfo, Schema
from module_platform.data.session import Access
from module_platform.data.values import TEXT_TYPES, label, parse
from module_platform.manifest.models import NUMERIC_TYPES, FieldSpec

Fields = Mapping[str, FieldSpec]
ID_TYPES = frozenset({"ref", "person", "file"})
ORDERED_TYPES = NUMERIC_TYPES | {"date", "datetime"}
TRUE, FALSE, NOTHING = sql.SQL("true"), sql.SQL("false"), sql.SQL("")


class Values(dict[str, Any]):
    def add(self, value: Any) -> sql.Placeholder:
        name = f"v{len(self)}"
        self[name] = value
        return sql.Placeholder(name)


def known(fields: Fields, name: str) -> FieldSpec:
    if name not in fields:
        raise Invalid(f"Das Feld „{name}“ gibt es hier nicht.", field=name)
    return fields[name]


def pattern(text: str) -> str:
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _all(conditions: Iterable[sql.Composable]) -> sql.Composable:
    return sql.SQL(" AND ").join(conditions) if (conditions := list(conditions)) else TRUE


def _any(conditions: Iterable[sql.Composable]) -> sql.Composable:
    if not (conditions := list(conditions)):
        return FALSE
    return sql.SQL("({})").format(sql.SQL(" OR ").join(conditions))


Test = Callable[[sql.Identifier, str, FieldSpec, Any, Values], sql.Composable]


def _value(name: str, spec: FieldSpec, operand: Any) -> Any:
    value = parse(name, spec, operand)
    if value is None:
        raise Invalid(f"Für „{label(name, spec)}“ fehlt der Wert zum Vergleichen.", field=name)
    return value


def _comparison(symbol: str, when_null: str | None = None) -> Test:
    def test(column, name, spec, operand, values):
        if when_null and operand is None:
            return sql.SQL("{} {}").format(column, sql.SQL(when_null))
        found = values.add(_value(name, spec, operand))
        return sql.SQL("{} {} {}").format(column, sql.SQL(symbol), found)

    return test


# The values of one field of other records, for `in` and `not_in`: the customers that have a
# contract. Rights apply to the other records as to any list.
@dataclass(frozen=True)
class Other:
    outer: sql.Identifier
    table: sql.Identifier
    field: str
    fields: Fields
    where: Mapping[str, Any]


def _exists(
    column: sql.Identifier, name: str, other: Other, values: Values, words: Words
) -> sql.Composable:
    condition = conditions(other.fields, other.where, values, words)
    return sql.SQL("EXISTS (SELECT 1 FROM {} WHERE {} = {}.{} AND {})").format(
        other.table, sql.Identifier(other.field), other.outer, column, condition
    )


def _in(column, name, spec, operand, values, words=None):
    if isinstance(operand, Other):
        return _exists(column, name, operand, values, words or {})
    if not isinstance(operand, list | tuple):
        raise Invalid(f"„in“ braucht eine Liste von Werten für „{label(name, spec)}“.", field=name)
    found = values.add([_value(name, spec, item) for item in operand])
    cast = sql.SQL("::uuid[]") if spec.type in ID_TYPES else sql.SQL("")
    return sql.SQL("{} = ANY({}{})").format(column, found, cast)


def _not_in(column, name, spec, operand, values, words=None):
    if not operand and isinstance(operand, list | tuple):
        return TRUE
    return sql.SQL("NOT coalesce({}, false)").format(
        _in(column, name, spec, operand, values, words)
    )


def _contains(column, name, spec, operand, values):
    if spec.type not in TEXT_TYPES or not isinstance(operand, str):
        raise Invalid(f"In „{label(name, spec)}“ lässt sich nicht nach Text suchen.", field=name)
    return sql.SQL("{} ILIKE {}").format(column, values.add(pattern(operand)))


def _null(column, name, spec, operand, values):
    if not isinstance(operand, bool):
        raise Invalid("„null“ braucht true oder false.", field=name)
    return sql.SQL("{} IS NULL" if operand else "{} IS NOT NULL").format(column)


OPERATORS: dict[str, Test] = {
    "eq": _comparison("=", "IS NULL"),
    "ne": _comparison("IS DISTINCT FROM", "IS NOT NULL"),
    "lt": _comparison("<"),
    "lte": _comparison("<="),
    "gt": _comparison(">"),
    "gte": _comparison(">="),
    "in": _in,
    "not_in": _not_in,
    "contains": _contains,
    "null": _null,
}


Words = Mapping[tuple[str, str], Any]


# `words` is what `today`, `month_start`, `me` and the like stand for right now (Session.words).
# Several filters hold together (a screen's own and the person's).
def conditions(
    fields: Fields,
    where: Mapping[str, Any] | Sequence[Mapping[str, Any]] | None,
    values: Values,
    words: Words,
) -> sql.Composable:
    filters = [where] if isinstance(where, Mapping) or not where else where
    return _all(test for one in filters for test in _tests(fields, one or {}, values, words))


def _tests(
    fields: Fields, where: Mapping[str, Any], values: Values, words: Words
) -> Iterator[sql.Composable]:
    if not isinstance(where, Mapping):
        raise Invalid("Der Filter muss aus Feldern und Werten bestehen.")
    for name, test in where.items():
        spec = known(fields, name)
        for operator, operand in (test if isinstance(test, Mapping) else {"eq": test}).items():
            if operator not in OPERATORS:
                raise Invalid(f"Den Vergleich „{operator}“ gibt es nicht.", field=name)
            meant = _meant(spec, operand, words)
            # `me` when nobody is asking: the comparison matches nothing
            nobody = meant is NOBODY
            test = OPERATORS[operator]
            if nobody:
                yield FALSE
            elif operator in ("in", "not_in"):
                yield test(sql.Identifier(name), name, spec, meant, values, words)
            else:
                yield test(sql.Identifier(name), name, spec, meant, values)


NOBODY = object()


def _meant(spec: FieldSpec, operand: Any, words: Words) -> Any:
    if isinstance(operand, Other):
        return operand
    if isinstance(operand, list | tuple):
        meant = [_meant(spec, item, words) for item in operand]
        return [item for item in meant if item is not NOBODY]
    if not isinstance(operand, str) or (spec.type, operand) not in words:
        return operand
    return NOBODY if words[spec.type, operand] is None else words[spec.type, operand]


# Every word must appear in one of the search fields; a ref field matches through the title
# of the record it points to, by the fields of that title the asking person may see.
def search(
    schema: Schema,
    info: EntityInfo,
    fields: Fields,
    q: str,
    max_words: int,
    values: Values,
    access: Callable[[EntityInfo], Access],
) -> sql.Composable:
    names = [name for name in schema.search_fields(info) if name in fields]
    return _all(
        _any(
            match
            for name in names
            for match in _matches(schema, name, fields[name], values.add(pattern(word)), access)
        )
        for word in q.split()[:max_words]
    )


# "muller" finds "Müller": both sides lose their accents, as in the graph's search
_LIKE = sql.SQL("public.unaccent({}) ILIKE public.unaccent({})")


def _matches(
    schema: Schema,
    name: str,
    spec: FieldSpec,
    found: sql.Placeholder,
    access: Callable[[EntityInfo], Access],
) -> Iterator[sql.Composable]:
    if spec.type in TEXT_TYPES:
        yield _LIKE.format(sql.Identifier(name), found)
    target = schema.entities.get(spec.to or "")
    titles = (
        [
            f
            for f in target.title_fields
            if target.fields[f].type in TEXT_TYPES and f not in access(target).hidden
        ]
        if target
        else []
    )
    if titles:
        yield sql.SQL("{} IN (SELECT id FROM {} WHERE {})").format(
            sql.Identifier(name),
            target.table,
            _any(_LIKE.format(sql.Identifier(title), found) for title in titles),
        )


def order(fields: Fields, sort: str) -> sql.Composable:
    keys = [key.strip() for key in sort.split(",") if key.strip()] or ["-created_at"]
    for key in keys:
        known(fields, key.removeprefix("-"))
    last = "-id" if keys[0].startswith("-") else "id"
    return sql.SQL(", ").join(
        sql.SQL("{} DESC NULLS LAST" if key.startswith("-") else "{}").format(
            sql.Identifier(key.removeprefix("-"))
        )
        for key in (*keys, last)
    )


def _names(columns: Iterable[str]) -> sql.Composable:
    return sql.SQL(", ").join(map(sql.Identifier, columns))


def select(
    info: EntityInfo,
    columns: Iterable[str],
    condition: sql.Composable,
    *,
    extra: sql.Composable = NOTHING,
    ordered: sql.Composable | None = None,
    limit: sql.Composable | None = None,
    offset: sql.Composable | None = None,
) -> sql.Composed:
    query = sql.SQL("SELECT {}{} FROM {} WHERE {}").format(
        _names(columns), extra, info.table, condition
    )
    if ordered is not None:
        query += sql.SQL(" ORDER BY {}").format(ordered)
    if limit is not None:
        query += sql.SQL(" LIMIT {} OFFSET {}").format(limit, offset)
    return query


def count(info: EntityInfo, condition: sql.Composable) -> sql.Composed:
    return sql.SQL("SELECT count(*) AS total FROM {} WHERE {}").format(info.table, condition)


AGGREGATES: dict[str, frozenset[str]] = {
    "sum": NUMERIC_TYPES,
    "avg": NUMERIC_TYPES,
    "min": ORDERED_TYPES,
    "max": ORDERED_TYPES,
}


PERIODS = ("day", "week", "month", "year")
# A number in even ranges: at most this many, each 1, 2, 2.5 or 5 times a power of ten wide (a
# whole number's never below 1), the narrowest that keeps them to the most.
MOST_RANGES = 12
_NICE = (Decimal(1), Decimal(2), Decimal("2.5"), Decimal(5))


# `count` ranges from `start` on, each `step` wide: a value lies in the range it reaches, up to
# below the next one; the last range of a number with decimals also holds its upper end.
@dataclass(frozen=True)
class Ranges:
    start: Decimal
    step: Decimal
    count: int
    whole: bool

    def bounds(self, index: int) -> tuple[Any, Any]:
        low, upto = self.start + index * self.step, self.start + (index + 1) * self.step
        return (int(low), int(upto)) if self.whole else (low, upto)


def even_ranges(low: Decimal, high: Decimal, whole: bool) -> Ranges:
    spread = (high - low) or abs(high) or Decimal(1)
    power = Decimal(10) ** int((spread / MOST_RANGES).log10().to_integral_value(ROUND_FLOOR))
    for step in (factor * power * 10**shift for shift in range(3) for factor in _NICE):
        if whole and (step < 1 or step != step.to_integral_value()):
            continue
        start = (low / step).to_integral_value(ROUND_FLOOR) * step
        reach = (high - start) / step
        count = int(reach) + 1 if whole else max(1, int(reach.to_integral_value(ROUND_CEILING)))
        if count <= MOST_RANGES:
            return Ranges(start, step, count, whole)
    raise AssertionError("a step a hundred times the spread holds every value")


# What rows are grouped by: a field, the period of a date or datetime field (its first day; a
# datetime's day in the organization's time zone), or the range a number lies in (its index).
@dataclass(frozen=True)
class Grouping:
    field: str
    period: str | None
    zone: str
    ranges: Ranges | None = None

    def column(self, fields: Fields) -> sql.Composable:
        spec = known(fields, self.field)
        if self.ranges is not None:
            index = sql.SQL("floor(({} - {}) / {})").format(
                sql.Identifier(self.field),
                sql.Literal(self.ranges.start),
                sql.Literal(self.ranges.step),
            )
            # a value saved since the ranges were chosen goes into the first or the last
            last = sql.Literal(self.ranges.count - 1)
            return sql.SQL("least(greatest({}, 0), {})::int").format(index, last)
        if self.period is None:
            return sql.Identifier(self.field)
        if self.period not in PERIODS or spec.type not in ("date", "datetime"):
            raise Invalid(
                f"Nach Tag, Woche, Monat oder Jahr lässt sich nur ein Datum gruppieren, "
                f"nicht „{label(self.field, spec)}“.",
                field=self.field,
            )
        day = sql.Identifier(self.field)
        if spec.type == "datetime":
            day = sql.SQL("({} AT TIME ZONE {})").format(day, sql.Literal(self.zone))
        return sql.SQL("date_trunc({}, {})::date").format(sql.Literal(self.period), day)


# The lowest and the highest value of a field among the rows a condition keeps.
def bounds(info: EntityInfo, field: str, condition: sql.Composable) -> sql.Composed:
    column = sql.Identifier(field)
    return sql.SQL("SELECT min({}) AS low, max({}) AS high FROM {} WHERE {}").format(
        column, column, info.table, condition
    )


def aggregate(
    info: EntityInfo,
    fields: Fields,
    metrics: Sequence[Mapping[str, Any]],
    grouping: Grouping | None,
    condition: sql.Composable,
    max_groups: sql.Composable,
    sort: str | None = None,
) -> sql.Composed:
    results = _metrics(fields, metrics, grouping)
    if not results:
        raise Invalid("Es fehlt, was gezählt oder gerechnet werden soll.")
    if sort is not None and any(metric.get("running") for metric in metrics):
        raise Invalid("Eine laufende Summe folgt der Zeit; sortieren geht da nicht.")
    if grouping is None:
        return sql.SQL("SELECT {} FROM {} WHERE {}").format(
            sql.SQL(", ").join(results), info.table, condition
        )
    return sql.SQL(
        'SELECT {} AS "group", {} FROM {} WHERE {} GROUP BY 1 ORDER BY {}1 LIMIT {}'
    ).format(
        grouping.column(fields),
        sql.SQL(", ").join(results),
        info.table,
        condition,
        _sorted_by(metrics, sort),
        max_groups,
    )


# Groups by one of the figures asked (`-sum_total`: the largest first), the group breaking ties.
def _sorted_by(metrics: Sequence[Mapping[str, Any]], sort: str | None) -> sql.Composable:
    if sort is None:
        return NOTHING
    names = {metric_name(metric) for metric in metrics}
    if sort.removeprefix("-") not in names:
        raise Invalid("Sortieren geht nur nach einer der Zahlen, die gerechnet werden.")
    order = "DESC NULLS LAST" if sort.startswith("-") else "NULLS LAST"
    return sql.SQL("{} {}, ").format(sql.Identifier(sort.removeprefix("-")), sql.SQL(order))


# What a figure is called in the rows: `count`, else `<op>_<field>`; a running one `running_…`.
def metric_name(metric: Mapping[str, Any]) -> str:
    operation, field = metric.get("op"), metric.get("field")
    name = "count" if operation == "count" and field is None else f"{operation}_{field}"
    return f"running_{name}" if metric.get("running") else name


def _metric(fields: Fields, metric: Mapping[str, Any], grouping: Grouping | None) -> sql.Composable:
    value = _figure(fields, metric.get("op"), metric.get("field"))
    if metric.get("running"):
        value = _running(fields, metric, value, grouping)
    return sql.SQL("{} AS {}").format(value, sql.Identifier(metric_name(metric)))


# A count of a field is read as `count_<field>` and as `count` (a page that wrote
# `{op: "count", field: "id"}` reads either), where no plain count is asked besides.
def _metrics(
    fields: Fields, metrics: Sequence[Mapping[str, Any]], grouping: Grouping | None
) -> list[sql.Composable]:
    results = [_metric(fields, metric, grouping) for metric in metrics]
    counted = _counted(metrics)
    if counted:
        results.append(sql.SQL("{} AS count").format(_figure(fields, "count", counted["field"])))
    return results


# the count of a field that also stands as `count`: none where a plain count is asked
def _counted(metrics: Sequence[Mapping[str, Any]]) -> Mapping[str, Any] | None:
    if "count" in {metric_name(metric) for metric in metrics}:
        return None
    fielded = (one for one in metrics if one.get("op") == "count" and not one.get("running"))
    return next(fielded, None)


# What the rows of an aggregate hold: each figure by its name, a count of a field also as `count`.
def row_names(metrics: Sequence[Mapping[str, Any]]) -> list[str]:
    return [metric_name(metric) for metric in metrics] + (["count"] if _counted(metrics) else [])


def _figure(fields: Fields, operation: Any, name: Any) -> sql.Composable:
    # `count` of `id` counts the records, of another field those where it is filled
    if operation == "count" and name in (None, "id"):
        return sql.SQL("count(*)")
    if operation == "count" and isinstance(name, str):
        known(fields, name)
        return sql.SQL("count({})").format(sql.Identifier(name))
    if operation not in AGGREGATES or not isinstance(name, str):
        raise Invalid(
            "Rechnen geht mit count (mit oder ohne Feld) oder mit sum, avg, min, max und einem "
            "Feld."
        )
    spec = known(fields, name)
    if spec.type not in AGGREGATES[operation]:
        raise Invalid(f"Mit „{label(name, spec)}“ lässt sich so nicht rechnen.", field=name)
    column = sql.Identifier(name)
    value = sql.SQL("{}({})").format(sql.SQL(operation), column)
    if operation == "avg":
        # an average keeps the decimals its field has; whole numbers get two
        places = "2" if spec.type == "int" else "coalesce(max(scale({})), 0)"
        value = sql.SQL("round({}, {})").format(value, sql.SQL(places).format(column))
    return value


# A balance: each period's count or sum added to all before it, in the order of time; whole
# numbers stay whole.
def _running(
    fields: Fields, metric: Mapping[str, Any], value: sql.Composable, grouping: Grouping | None
) -> sql.Composable:
    if metric.get("running") is not True or metric.get("op") not in ("count", "sum"):
        raise Invalid("Laufend aufaddieren lassen sich nur count und sum.")
    if grouping is None or grouping.period is None:
        raise Invalid(
            "Eine laufende Summe läuft über die Zeit: gruppiere nach einem Datum, mit Tag, "
            "Woche, Monat oder Jahr."
        )
    whole = metric.get("op") == "count" or fields[metric["field"]].type == "int"
    running = sql.SQL("sum({}) OVER (ORDER BY {})").format(value, grouping.column(fields))
    return sql.SQL("({})::bigint").format(running) if whole else running


def insert(
    info: EntityInfo, row: Mapping[str, Any], columns: Iterable[str], values: Values
) -> sql.Composed:
    returning = sql.SQL(" RETURNING {}").format(_names(columns))
    if not row:
        return sql.SQL("INSERT INTO {} DEFAULT VALUES").format(info.table) + returning
    return (
        sql.SQL("INSERT INTO {} ({}) VALUES ({})").format(
            info.table, _names(row), sql.SQL(", ").join(values.add(v) for v in row.values())
        )
        + returning
    )


OLD = "old "


# One statement returns the new row and, as "old <field>", what each changed field held before.
def update(
    info: EntityInfo,
    record_id: sql.Placeholder,
    changes: Mapping[str, Any],
    columns: Iterable[str],
    values: Values,
) -> sql.Composed:
    return sql.SQL("UPDATE {} SET {} WHERE id = {} RETURNING {}, {}").format(
        info.table,
        sql.SQL(", ").join(
            sql.SQL("{} = {}").format(sql.Identifier(name), values.add(value))
            for name, value in changes.items()
        ),
        record_id,
        _names(columns),
        sql.SQL(", ").join(
            sql.SQL("old.{} AS {}").format(sql.Identifier(name), sql.Identifier(OLD + name))
            for name in changes
        ),
    )


def delete(info: EntityInfo, record_id: sql.Placeholder, columns: Iterable[str]) -> sql.Composed:
    return sql.SQL("DELETE FROM {} WHERE id = {} RETURNING {}").format(
        info.table, record_id, _names(columns)
    )
