from __future__ import annotations

import re
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, NoReturn
from uuid import UUID

from psycopg import sql

KEYWORD_KINDS = {"today": "date", "now": "datetime", "me": "id"}
RESERVED_WORDS = frozenset({"and", "or", "not", "in", "true", "false", "null", *KEYWORD_KINDS})
_CONSTANTS = {"true": True, "false": False, "null": None}
_COMPARISONS = ("==", "!=", "<=", ">=", "<", ">")
# `day(moment)`: the organization's day a point in time falls on; `days(start, end)` and
# `workdays(start, end)`: the days and the Mondays to Fridays from one date to another, both counted
_ARITY = {"round": (2, 2), "coalesce": (2, 99), "day": (1, 1), "days": (2, 2), "workdays": (2, 2)}
_TOKEN = re.compile(
    r"\s*(?:(?P<number>\d+(?:\.\d+)?)|(?P<text>'[^']*'|\"[^\"]*\")|(?P<name>[A-Za-z_]\w*)"
    r"|(?P<symbol>==|!=|<=|>=|[<>+\-*/()\[\],]))"
)
_HINTS = {
    "=": "write `==` to compare",
    "&": "write `and`",
    "|": "write `or`",
    "!": "write `not`",
    "'": "the text is not closed with `'`",
    '"': 'the text is not closed with `"`',
}
_ORDERED = ("number", "text", "date", "datetime")
_A = {"number": "a number", "text": "a text", "bool": "a yes/no value", "date": "a date",
      "datetime": "a point in time", "id": "a record or person", "null": "null",
      "list": "a list"}  # fmt: skip


class ExpressionError(ValueError):
    pass


@dataclass(frozen=True)
class Value:
    value: Decimal | str | bool | None


@dataclass(frozen=True)
class Name:
    name: str


@dataclass(frozen=True)
class Items:
    items: tuple[Expr, ...]


@dataclass(frozen=True)
class Call:
    function: str
    arguments: tuple[Expr, ...]


@dataclass(frozen=True)
class Operation:
    operator: str
    operands: tuple[Expr, ...]


Expr = Value | Name | Items | Call | Operation


def parse(text: str) -> Expr:
    return _Parser(text).parse()


def fields_used(expr: Expr) -> set[str]:
    return {node.name for node in walk(expr) if isinstance(node, Name)} - KEYWORD_KINDS.keys()


# What an expression can answer as it is: its field or fixed value, or those of `coalesce`; a
# computed answer (`week + 1`) is none of them.
def answers(expr: Expr) -> list[Value | Name]:
    match expr:
        case Value() | Name():
            return [expr]
        case Call("coalesce", arguments):
            return [found for argument in arguments for found in answers(argument)]
    return []


def a_kind(kind: str) -> str:
    return _A[kind]


def evaluate(expr: Expr, record: Mapping[str, Any], *, me: Any, now: datetime) -> bool:
    names = {**record, "me": me, "now": now, "today": now.date()}
    result = value(expr, names)
    if result is not None and not isinstance(result, bool):
        raise ExpressionError(f"The expression answers `{result}`, but it must answer yes or no.")
    return bool(result)


def to_sql(expr: Expr, column_of: Callable[[str], sql.Composable]) -> sql.Composable:
    def render(node: Expr) -> sql.Composable:
        match node:
            case Value(Decimal() as number):
                return sql.Literal(number)
            case Name(name) if name not in KEYWORD_KINDS:
                return column_of(name)
            case Operation("neg", (operand,)):
                return sql.SQL("(- {})").format(render(operand))
            case Operation("/", (left, right)):
                return sql.SQL("({}::numeric / nullif({}, 0))").format(render(left), render(right))
            case Operation("+" | "-" | "*" as operator, (left, right)):
                return sql.SQL("({} {} {})").format(render(left), sql.SQL(operator), render(right))
            case Call("round", (number, Value(Decimal() as places))):
                return sql.SQL("round({}::numeric, {})").format(
                    render(number), sql.Literal(int(places))
                )
            case Call("coalesce", arguments):
                return sql.SQL("coalesce({})").format(sql.SQL(", ").join(map(render, arguments)))
            case Call("days" | "workdays" as function, (Name() as start, Name() as end)):
                return _SPAN_SQL[function].format(start=render(start), end=render(end))
        raise ExpressionError(
            "A formula may only use numbers, fields of the same record, `+ - * /`, parentheses, "
            "`round(x, n)`, `coalesce(a, b)`, `days(start, end)` and `workdays(start, end)`; "
            f"{_describe(node)} does not belong in it."
        )

    return render(expr)


# A yes/no expression as SQL that answers exactly as `evaluate` does: an empty value equals only
# null, ordering against it is false. Only fields and fixed values: a rule the database keeps
# cannot depend on who asks or on the day.
def condition_to_sql(expr: Expr, column_of: Callable[[str], sql.Composable]) -> sql.Composable:
    def value(node: Expr) -> sql.Composable:
        match node:
            case Value(None):
                return sql.SQL("NULL")
            case Value(bool() as yes):
                return sql.SQL("TRUE" if yes else "FALSE")
            case Value(str() as text):
                return sql.Literal(text)
            case Name(name) if name in KEYWORD_KINDS:
                raise ExpressionError(
                    f"`{name}` cannot be used in a rule the database keeps: it holds for every "
                    "record at every moment, whoever writes it. A rule about the day or about who "
                    "writes cannot be declared: leave it out of `rules`, code checks it on save."
                )
            case Call("day", (moment,)):
                # settings read manifests with this module: imported when a rule needs the zone
                from module_platform.settings import load_settings

                # the organization's zone is fixed, so the database keeps the rule unchanged
                zone = load_settings().data.time_zone
                return sql.SQL("(timezone({}, {}))::date").format(sql.Literal(zone), value(moment))
            case Operation(operator) if operator in ("and", "or", "not", "in", "not in"):
                return yes_no(node)
            case Operation(operator) if operator in _COMPARISONS:
                return yes_no(node)
        return to_sql(node, column_of)

    def yes_no(node: Expr) -> sql.Composable:
        match node:
            case Operation("and" | "or" as operator, (left, right)):
                return sql.SQL("({} {} {})").format(
                    yes_no(left), sql.SQL(operator.upper()), yes_no(right)
                )
            case Operation("not", (operand,)):
                return sql.SQL("(NOT {})").format(yes_no(operand))
            case Operation("in" | "not in" as operator, (left, Items(items))):
                same = sql.SQL(" OR ").join(
                    sql.SQL("{} IS NOT DISTINCT FROM {}").format(value(left), value(item))
                    for item in items
                )
                return sql.SQL("({}({}))").format(
                    sql.SQL("NOT " if operator == "not in" else ""), same
                )
            case Operation("==" | "!=" as operator, (left, right)):
                same = "IS NOT DISTINCT FROM" if operator == "==" else "IS DISTINCT FROM"
                return sql.SQL("({} {} {})").format(value(left), sql.SQL(same), value(right))
            case Operation(operator, (left, right)) if operator in _COMPARISONS:
                return sql.SQL("coalesce({} {} {}, false)").format(
                    value(left), sql.SQL(operator), value(right)
                )
        return sql.SQL("coalesce({}, false)").format(value(node))

    return yes_no(expr)


def result_kind(expr: Expr, kind_of: Callable[[str], str]) -> str:
    match expr:
        case Value(value):
            return _kind_of_value(value)
        case Name(name):
            return KEYWORD_KINDS.get(name) or kind_of(name)
        case Items(items):
            for item in items:
                result_kind(item, kind_of)
            return "list"
        case Call("day", (moment,)):
            _expect("datetime", "day", result_kind(moment, kind_of))
            return "date"
        case Call("days" | "workdays" as function, arguments):
            for argument in arguments:
                _expect("date", function, result_kind(argument, kind_of))
            return "number"
        case Call("round", (number, places)):
            _expect("number", "round", result_kind(number, kind_of))
            if not (isinstance(places, Value) and _is_whole(places.value)):
                raise ExpressionError("The second value of `round` must be a whole number.")
            return "number"
        case Call(_, arguments):
            kinds = {result_kind(argument, kind_of) for argument in arguments} - {"null"}
            if len(kinds) > 1:
                raise ExpressionError(
                    f"`coalesce` mixes {_listed(kinds)}; all its values must be of one kind."
                )
            return kinds.pop() if kinds else "null"
        case Operation("and" | "or" | "not" as operator, operands):
            for operand in operands:
                _expect("bool", operator, result_kind(operand, kind_of))
            return "bool"
        case Operation("in" | "not in" as operator, (left, Items(items))):
            for item in items:
                _comparable(operator, left, item, kind_of)
            return "bool"
        case Operation(operator, (left, right)) if operator in _COMPARISONS:
            kind = _comparable(operator, left, right, kind_of)
            if operator not in ("==", "!=") and kind not in _ORDERED:
                raise ExpressionError(
                    f"`{operator}` cannot order {_A[kind]}; use `==` or `!=` for it."
                )
            return "bool"
        case Operation(operator, operands):
            for operand in operands:
                _expect(
                    "number", "-" if operator == "neg" else operator, result_kind(operand, kind_of)
                )
            return "number"
    raise ExpressionError(f"{_describe(expr)} cannot be used here.")


# A comparison of a date with a point in time compares the date with the day the moment falls
# on: `due < now` is written `due < day(now)`, as a person means it. The text as it was when
# nothing needs it, or when it cannot be read (the checks say why).
def with_days(text: str, kind_of: Callable[[str], str]) -> str:
    try:
        expr = parse(text)
        completed = _days(expr, kind_of)
    except ExpressionError:
        return text
    return text if completed == expr else text_of(completed)


def _days(expr: Expr, kind_of: Callable[[str], str]) -> Expr:
    match expr:
        case Operation(operator, (left, right)) if operator in _COMPARISONS:
            sides = (_days(left, kind_of), _days(right, kind_of))
            kinds = [result_kind(side, kind_of) for side in sides]
            if set(kinds) == {"date", "datetime"}:
                sides = tuple(
                    Call("day", (side,)) if kind == "datetime" else side
                    for side, kind in zip(sides, kinds, strict=True)
                )
            return Operation(operator, sides)
        case Operation(operator, operands):
            return Operation(operator, tuple(_days(operand, kind_of) for operand in operands))
    return expr


# An expression written as text that parses to the same expression.
def text_of(expr: Expr) -> str:
    match expr:
        case Value(None):
            return "null"
        case Value(bool() as yes):
            return "true" if yes else "false"
        case Value(str() as text):
            return f'"{text}"' if "'" in text else f"'{text}'"
        case Value(number):
            return str(number)
        case Name(name):
            return name
        case Items(items):
            return f"[{', '.join(map(text_of, items))}]"
        case Call(function, arguments):
            return f"{function}({', '.join(map(text_of, arguments))})"
        case Operation("neg", (operand,)):
            return f"-{_grouped(operand)}"
        case Operation("not", (operand,)):
            return f"not {_grouped(operand)}"
        case Operation(operator, (left, right)):
            return f"{_grouped(left)} {operator} {_grouped(right)}"
    raise ExpressionError(f"{_describe(expr)} cannot be written.")


def _grouped(expr: Expr) -> str:
    return f"({text_of(expr)})" if isinstance(expr, Operation) else text_of(expr)


class _Parser:
    def __init__(self, text: str) -> None:
        self.text = text
        self.tokens = list(self._tokens())
        self.index = 0

    def _tokens(self) -> Iterator[tuple[str, str, int]]:
        position = 0
        while position < len(self.text.rstrip()):
            match = _TOKEN.match(self.text, position)
            if not match:
                start = len(self.text) - len(self.text[position:].lstrip())
                self._fail(
                    f"`{self.text[start]}` cannot be read", start, _HINTS.get(self.text[start])
                )
            yield match.lastgroup, match[match.lastgroup], match.start(match.lastgroup)
            position = match.end()

    def _fail(self, problem: str, position: int, hint: str | None = None) -> NoReturn:
        raise ExpressionError(
            f"{problem} at position {position + 1} of `{self.text}`"
            + (f"; {hint}." if hint else ".")
        )

    def _peek(self) -> str | None:
        return self.tokens[self.index][1] if self.index < len(self.tokens) else None

    def _take(self, *expected: str) -> str | None:
        if self._peek() in expected:
            self.index += 1
            return self.tokens[self.index - 1][1]
        return None

    def _require(self, symbol: str) -> None:
        if not self._take(symbol):
            self._unexpected(f"`{symbol}` is expected")

    def _unexpected(self, problem: str) -> NoReturn:
        if self.index < len(self.tokens):
            _, token, position = self.tokens[self.index]
            self._fail(f"{problem}, but `{token}` follows", position)
        self._fail(f"{problem}, but the expression ends", len(self.text.rstrip()))

    def parse(self) -> Expr:
        if not self.tokens:
            raise ExpressionError("The expression is empty.")
        expr = self._binary(0)
        if self.index < len(self.tokens):
            self._unexpected("The expression should end here")
        return expr

    def _binary(self, level: int) -> Expr:
        if level == len(_LEVELS):
            return self._unary()
        if level == _NOT_LEVEL:
            return self._not()
        if level == _COMPARISON_LEVEL:
            return self._comparison()
        left = self._binary(level + 1)
        while operator := self._take(*_LEVELS[level]):
            left = Operation(operator, (left, self._binary(level + 1)))
        return left

    def _not(self) -> Expr:
        if self._take("not"):
            return Operation("not", (self._not(),))
        return self._binary(_NOT_LEVEL + 1)

    def _comparison(self) -> Expr:
        left = self._binary(_COMPARISON_LEVEL + 1)
        if operator := self._take(*_COMPARISONS):
            return Operation(operator, (left, self._binary(_COMPARISON_LEVEL + 1)))
        negated = self._take("not")
        if self._take("in"):
            if self._peek() != "[":
                self._unexpected("After `in` a list such as `['draft', 'sent']` is expected")
            return Operation("not in" if negated else "in", (left, self._primary()))
        if negated:
            self._unexpected("After `not` here `in` is expected")
        return left

    def _unary(self) -> Expr:
        if self._take("-"):
            return Operation("neg", (self._unary(),))
        return self._primary()

    def _primary(self) -> Expr:
        if self.index == len(self.tokens):
            self._unexpected("A value is expected")
        kind, token, position = self.tokens[self.index]
        self.index += 1
        if kind == "number":
            return Value(Decimal(token))
        if kind == "text":
            return Value(token[1:-1])
        if token == "(":
            inner = self._binary(0)
            self._require(")")
            return inner
        if token == "[":
            return Items(self._sequence("]"))
        if kind != "name" or token in ("and", "or", "not", "in"):
            self.index -= 1
            self._unexpected("A value is expected")
        if token in _CONSTANTS:
            return Value(_CONSTANTS[token])
        if not self._take("("):
            return Name(token)
        if token not in _ARITY:
            functions = [f"`{function}`" for function in _ARITY]
            self._fail(
                f"`{token}` is not a function",
                position,
                f"only {', '.join(functions[:-1])} and {functions[-1]} exist",
            )
        arguments = self._sequence(")")
        least, most = _ARITY[token]
        if not least <= len(arguments) <= most:
            self._fail(
                f"`{token}` takes {least if least == most else f'{least} or more'} values, "
                f"not {len(arguments)},",
                position,
            )
        return Call(token, arguments)

    def _sequence(self, closing: str) -> tuple[Expr, ...]:
        items: list[Expr] = []
        while not self._take(closing):
            if items:
                self._require(",")
            items.append(self._binary(0))
        return tuple(items)


_LEVELS: tuple[tuple[str, ...], ...] = (("or",), ("and",), (), (), ("+", "-"), ("*", "/"))
_NOT_LEVEL, _COMPARISON_LEVEL = 2, 3


def walk(expr: Expr) -> Iterator[Expr]:
    yield expr
    for child in (
        getattr(expr, "items", ()) + getattr(expr, "arguments", ()) + getattr(expr, "operands", ())
    ):
        yield from walk(child)


def _describe(expr: Expr) -> str:
    match expr:
        case Value(value):
            return f"the value `{value}`"
        case Name(name):
            return f"`{name}`"
        case Items():
            return "a list"
        case Call(function):
            return f"`{function}`"
    return f"`{expr.operator}`"


def _kind_of_value(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "bool"
    return "number" if isinstance(value, Decimal) else "text"


def _is_whole(value: Any) -> bool:
    return isinstance(value, Decimal) and value == value.to_integral_value()


def _expect(kind: str, operator: str, found: str) -> None:
    if found not in (kind, "null"):
        raise ExpressionError(f"`{operator}` needs {_A[kind]} but gets {_A[found]}.")


def _listed(kinds: set[str]) -> str:
    return " and ".join(sorted(_A[kind] for kind in kinds))


def _comparable(operator: str, left: Expr, right: Expr, kind_of: Callable[[str], str]) -> str:
    kinds = [result_kind(left, kind_of), result_kind(right, kind_of)]
    for index, side in enumerate((left, right)):
        other = kinds[1 - index]
        if isinstance(side, Value) and isinstance(side.value, str) and other != "text":
            parsers = {"date": date.fromisoformat, "datetime": datetime.fromisoformat, "id": UUID}
            try:
                parsers.get(other, lambda _: None)(side.value)
            except ValueError:
                raise ExpressionError(
                    f"`{side.value}` is compared with {_A[other]} but is not written as one."
                ) from None
            kinds[index] = other if other in parsers else "text"
    distinct = set(kinds) - {"null"}
    if distinct == {"date", "datetime"}:
        raise ExpressionError(
            f"`{operator}` compares a date with a point in time; compare the date with the day "
            "the moment falls on: `day(<moment>)`."
        )
    if len(distinct) > 1:
        raise ExpressionError(f"`{operator}` compares {_A[kinds[0]]} with {_A[kinds[1]]}.")
    return distinct.pop() if distinct else "null"


# What an expression answers for a record (field -> value); the evaluator `evaluate` uses.
def value(expr: Expr, names: Mapping[str, Any]) -> Any:
    match expr:
        case Value(constant):
            return constant
        case Name(name):
            if name not in names:
                raise ExpressionError(f"`{name}` is not a field of the record.")
            return _plain(names[name])
        case Items(items):
            return [value(item, names) for item in items]
        case Call("day", (moment,)):
            found = value(moment, names)
            now = names.get("now")
            zone = now.tzinfo if isinstance(now, datetime) else None
            if isinstance(found, str):
                found = datetime.fromisoformat(found)
            if not isinstance(found, datetime):
                return found
            return (found.astimezone(zone) if zone else found).date()
        case Call("days" | "workdays" as function, (start, end)):
            start, end = _date(function, value(start, names)), _date(function, value(end, names))
            if start is None or end is None:
                return None
            return Decimal(_SPANS[function](start, end)) if end >= start else Decimal(0)
        case Call("round", (number, places)):
            number, places = _number("round", value(number, names)), value(places, names)
            exponent = Decimal(1).scaleb(-int(places))
            return None if number is None else number.quantize(exponent, rounding=ROUND_HALF_UP)
        case Call(_, arguments):
            given = (value(argument, names) for argument in arguments)
            return next((each for each in given if each is not None), None)
        case Operation("and", (left, right)):
            return bool(value(left, names)) and bool(value(right, names))
        case Operation("or", (left, right)):
            return bool(value(left, names)) or bool(value(right, names))
        case Operation("not", (operand,)):
            return not value(operand, names)
        case Operation("neg", (operand,)):
            number = _number("-", value(operand, names))
            return None if number is None else -number
        case Operation("in" | "not in" as operator, (left, right)):
            compared = value(left, names)
            found = any(_compare("==", compared, item) for item in value(right, names))
            return found == (operator == "in")
        case Operation(operator, (left, right)) if operator in _COMPARISONS:
            return _compare(operator, value(left, names), value(right, names))
        case Operation(operator, (left, right)):
            left = _number(operator, value(left, names))
            right = _number(operator, value(right, names))
            if left is None or right is None or (operator == "/" and right == 0):
                return None
            return _ARITHMETIC[operator](left, right)
    raise ExpressionError(f"{_describe(expr)} cannot be evaluated.")


_ARITHMETIC: dict[str, Callable[[Decimal, Decimal], Decimal]] = {
    "+": Decimal.__add__,
    "-": Decimal.__sub__,
    "*": Decimal.__mul__,
    "/": Decimal.__truediv__,
}
_ORDER: dict[str, Callable[[Any, Any], bool]] = {
    "<": lambda a, b: a < b,
    "<=": lambda a, b: a <= b,
    ">": lambda a, b: a > b,
    ">=": lambda a, b: a >= b,
}


def _plain(value: Any) -> Any:
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, int | float) and not isinstance(value, bool):
        return Decimal(str(value))
    return value


def _number(operator: str, value: Any) -> Decimal | None:
    if value is None or (isinstance(value, Decimal)):
        return value
    raise ExpressionError(f"`{operator}` needs a number but gets `{value}`.")


def _date(function: str, value: Any) -> date | None:
    if isinstance(value, str):
        return date.fromisoformat(value)
    if value is None or (isinstance(value, date) and not isinstance(value, datetime)):
        return value
    raise ExpressionError(f"`{function}` needs a date but gets `{value}`.")


def _workdays(start: date, end: date) -> int:
    weeks, rest = divmod((end - start).days + 1, 7)
    return 5 * weeks + sum((start + timedelta(days=day)).weekday() < 5 for day in range(rest))


# both count the first and the last day; an end before the start counts none
_SPANS: dict[str, Callable[[date, date], int]] = {
    "days": lambda start, end: (end - start).days + 1,
    "workdays": _workdays,
}
# The same as stored generated columns: no subquery and only immutable functions, so the
# Mondays to Fridays in closed form. n days from a start on ISO weekday s (Monday 1) hold 5 in
# each full week; of the rest r the days from s to Friday, and the Mondays to Fridays of the
# week after when the rest runs past Sunday.
_SPAN_SQL = {
    "days": sql.SQL("(CASE WHEN {end} < {start} THEN 0 ELSE {end} - {start} + 1 END)"),
    "workdays": sql.SQL(
        "(CASE WHEN {end} < {start} THEN 0 ELSE 5 * (({end} - {start} + 1) / 7)"
        " + greatest(least(extract(isodow from {start})::int + mod({end} - {start} + 1, 7) - 1, 5)"
        " - extract(isodow from {start})::int + 1, 0)"
        " + least(greatest(extract(isodow from {start})::int + mod({end} - {start} + 1, 7) - 8, 0),"
        " 5) END)"
    ),
}


def _compare(operator: str, left: Any, right: Any) -> bool:
    left, right = _as_time(left, right), _as_time(right, left)
    if operator in ("==", "!="):
        return (left == right) == (operator == "==")
    if left is None or right is None:
        return False
    try:
        return _ORDER[operator](left, right)
    except TypeError:
        raise ExpressionError(f"`{operator}` cannot compare `{left}` with `{right}`.") from None


def _as_time(value: Any, other: Any) -> Any:
    if not isinstance(value, str) or not isinstance(other, date):
        return value
    try:
        return (datetime if isinstance(other, datetime) else date).fromisoformat(value)
    except ValueError:
        return value
