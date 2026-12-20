from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg
import pytest
from psycopg import sql

from module_platform.database.sync import _definition
from module_platform.manifest.expressions import (
    ExpressionError,
    condition_to_sql,
    evaluate,
    fields_used,
    parse,
    result_kind,
    text_of,
    to_sql,
    value,
    with_days,
)
from module_platform.manifest.models import FieldSpec
from module_platform.settings import load_settings

ME = UUID("0197a000-0000-7000-8000-000000000001")
NOW = datetime(2026, 11, 20, 12, 0, tzinfo=UTC)
RECORD = {
    "status": "draft",
    "total": Decimal("1250.00"),
    "quantity": 3,
    "price": 2.5,
    "margin": None,
    "active": True,
    "valid_until": date(2026, 11, 30),
    "sent_at": "2026-11-19T08:00:00+00:00",
    "owner": ME,
    "customer": "0197a000-0000-7000-8000-000000000002",
}
KINDS = {
    "status": "text",
    "total": "number",
    "quantity": "number",
    "price": "number",
    "margin": "number",
    "active": "bool",
    "valid_until": "date",
    "sent_at": "datetime",
    "owner": "id",
    "customer": "id",
}


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("status == 'draft'", True),
        ('status != "draft"', False),
        ("status in ['draft', 'sent']", True),
        ("status not in ['draft', 'sent']", False),
        ("not status == 'sent'", True),
        ("total > 1000 and status == 'draft'", True),
        ("total > 2000 or active", True),
        ("total >= 1250 and total <= 1250.00", True),
        ("quantity * price == 7.5", True),
        ("quantity * price + 1 > 8", True),
        ("(quantity + 1) * 2 == 8", True),
        ("-quantity < 0", True),
        ("quantity / 0 == null", True),
        ("round(total / 3, 2) == 416.67", True),
        ("round(2.5, 0) == 3 and round(-2.5, 0) == -3", True),
        ("coalesce(margin, 10) == 10", True),
        ("margin == null", True),
        ("margin != null", False),
        ("margin > 0", False),
        ("margin < 0 or margin >= 0", False),
        ("margin + 1 == null", True),
        ("active", True),
        ("not active", False),
        ("active == true and null == null", True),
        ("owner == me", True),
        ("customer != me", True),
        ("customer == '0197a000-0000-7000-8000-000000000002'", True),
        ("valid_until >= today", True),
        ("valid_until < '2026-12-01'", True),
        ("valid_until == '2026-11-30'", True),
        ("sent_at < now", True),
        ("sent_at > '2026-11-19T07:00:00+00:00'", True),
        ("today == '2026-11-20'", True),
    ],
)
def test_a_condition_is_evaluated_against_a_record(text, expected):
    assert evaluate(parse(text), RECORD, me=ME, now=NOW) is expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("total", "it must answer yes or no"),
        ("state == 'draft'", "`state` is not a field of the record."),
        ("status + 1 > 2", "`+` needs a number but gets `draft`."),
        ("status > 3", "`>` cannot compare `draft` with `3`."),
        ("valid_until < now", "`<` cannot compare"),
    ],
)
def test_a_condition_that_cannot_be_answered_says_why(text, expected):
    with pytest.raises(ExpressionError, match=expected.replace("+", r"\+")):
        evaluate(parse(text), RECORD, me=ME, now=NOW)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("", "The expression is empty."),
        (
            "status = 'draft'",
            "`=` cannot be read at position 8 of `status = 'draft'`; write `==` to compare.",
        ),
        ("a && b", "`&` cannot be read at position 3 of `a && b`; write `and`."),
        ("a || b", "write `or`."),
        ("!a", "write `not`."),
        ("status == 'draft", "the text is not closed with `'`."),
        ("round(total)", "`round` takes 2 values, not 1, at position 1"),
        ("coalesce(total)", "`coalesce` takes 2 or more values, not 1,"),
        (
            "sum(total)",
            "`sum` is not a function at position 1 of `sum(total)`; only `round`, `coalesce`, "
            "`day`, `days` and `workdays` exist.",
        ),
        (
            "status in 'draft'",
            "After `in` a list such as `['draft', 'sent']` is expected, but `'draft'` follows",
        ),
        ("(total + 1", "`)` is expected, but the expression ends"),
        ("total +", "A value is expected, but the expression ends at position 8"),
        ("total 5", "The expression should end here, but `5` follows at position 7"),
        ("total not 5", "After `not` here `in` is expected"),
        ("and total", "A value is expected, but `and` follows"),
        ("total > * 2", "A value is expected, but `*` follows"),
    ],
)
def test_an_expression_that_cannot_be_read_says_where(text, expected):
    with pytest.raises(ExpressionError) as raised:
        parse(text)
    assert expected in str(raised.value)


@pytest.fixture(scope="module")
def database(admin_dsn):
    with psycopg.connect(admin_dsn, autocommit=True) as conn:
        yield conn


@pytest.mark.parametrize(
    ("formula", "expected"),
    [
        ("quantity * price", "7.5"),
        ("quantity * price - 0.5", "7.0"),
        ("(quantity + 1) * -price", "-10.0"),
        ("quantity / 2", "1.5"),
        ("quantity / (price - 2.5)", None),
        ("round(total / 3, 2)", "416.67"),
        ("round(quantity * 0.5, 0)", "2"),
        ("round(-quantity * 0.5, 0)", "-2"),
        ("coalesce(margin, 0) + 1", "1"),
        ("margin * 2", None),
        ("total * (1 - coalesce(margin, 20) / 100)", "1000"),
    ],
)
def test_a_formula_gives_the_same_number_in_python_and_in_the_database(database, formula, expected):
    expr = parse(formula)
    row = database.execute(
        sql.SQL(
            "select {} from (values (3::bigint, 2.5::numeric(14,2), 1250.00::numeric(14,2), "
            "null::numeric(7,2))) as record (quantity, price, total, margin)"
        ).format(to_sql(expr, sql.Identifier))
    ).fetchone()
    assert row[0] == (Decimal(expected) if expected else None)
    same = parse(f"({formula}) == {expected or 'null'}")
    assert evaluate(same, RECORD, me=ME, now=NOW)


@pytest.mark.parametrize(
    ("formula", "refused"),
    [
        ("quantity > 1", "`>`"),
        ("quantity * 2 == 6", "`==`"),
        ("status", None),
        ("'text'", "the value `text`"),
        ("today", "`today`"),
        ("quantity and price", "`and`"),
        ("quantity in [1, 2]", "`in`"),
        ("round(quantity, price)", "`round`"),
        ("true", "the value `True`"),
        ("workdays(today, valid_until)", "`today`"),
        ("days(valid_until + 1, valid_until)", "`days`"),
    ],
)
def test_a_formula_takes_only_arithmetic(formula, refused):
    if refused is None:
        assert to_sql(parse(formula), sql.Identifier) == sql.Identifier("status")
        return
    with pytest.raises(ExpressionError, match=f"{refused} does not belong in it"):
        to_sql(parse(formula), sql.Identifier)


def test_the_fields_an_expression_uses_are_known():
    expr = parse(
        "status in ['draft'] and round(total * quantity, 2) > coalesce(margin, 0) and owner == me"
    )
    assert fields_used(expr) == {"status", "total", "quantity", "margin", "owner"}
    assert fields_used(parse("today < now")) == set()


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("status == 'draft'", "bool"),
        ("status in ['draft', 'sent'] and not active", "bool"),
        ("total * quantity", "number"),
        ("round(total, 2) > coalesce(margin, 0)", "bool"),
        ("coalesce(margin, null)", "number"),
        ("owner == me and customer != null", "bool"),
        ("valid_until < today or sent_at <= now", "bool"),
        ("valid_until >= '2026-01-01'", "bool"),
        ("customer == '0197a000-0000-7000-8000-000000000002'", "bool"),
        ("status", "text"),
        ("valid_until < 5", "`<` compares a date with a number."),
        ("valid_until < 'soon'", "`soon` is compared with a date but is not written as one."),
        ("valid_until < now", "compare the date with the day the moment falls on: `day(<moment>)`"),
        ("day(sent_at) <= valid_until", "bool"),
        ("day(sent_at)", "date"),
        ("day(valid_until)", "`day` needs a point in time but gets a date."),
        ("days(valid_until, valid_until) + 1", "number"),
        ("workdays(valid_until, today)", "number"),
        ("workdays(sent_at, valid_until)", "`workdays` needs a date but gets a point in time."),
        ("days(valid_until, total)", "`days` needs a date but gets a number."),
        ("status == 5", "`==` compares a text with a number."),
        ("status in ['draft', 5]", "`in` compares a text with a number."),
        ("active > false", "`>` cannot order a yes/no value; use `==` or `!=` for it."),
        ("owner < me", "`<` cannot order a record or person"),
        ("total and active", "`and` needs a yes/no value but gets a number."),
        ("status + 1", "`+` needs a number but gets a text."),
        ("-status", "`-` needs a number but gets a text."),
        ("round(status, 2)", "`round` needs a number but gets a text."),
        ("round(total, 0.5)", "The second value of `round` must be a whole number."),
        (
            "coalesce(total, status)",
            "`coalesce` mixes a number and a text; all its values must be of one kind.",
        ),
    ],
)
def test_the_kind_of_an_expression_is_checked_without_a_record(text, expected):
    if " " not in expected:
        assert result_kind(parse(text), KINDS.__getitem__) == expected
        return
    with pytest.raises(ExpressionError) as raised:
        result_kind(parse(text), KINDS.__getitem__)
    assert expected in str(raised.value)


# The day a point in time falls on is the organization's day, the same in Python and in a rule
# the database keeps: 23:30 UTC on the 19th is already the 20th in Berlin.
@pytest.mark.parametrize(
    ("moment", "day", "holds"),
    [
        ("2026-11-19T23:30:00+00:00", "2026-11-20", True),
        ("2026-11-19T22:30:00+00:00", "2026-11-19", True),
        ("2026-11-19T23:30:00+00:00", "2026-11-19", False),
    ],
)
def test_the_day_of_a_moment_is_the_organization_s_day_in_python_and_the_database(
    database, moment, day, holds
):
    rule = parse("day(sent_at) == valid_until")
    berlin = datetime.now(ZoneInfo(load_settings().data.time_zone))
    record = {"sent_at": moment, "valid_until": date.fromisoformat(day)}
    assert evaluate(rule, record, me=ME, now=berlin) == holds
    kept = database.execute(
        sql.SQL(
            "select {} from (values (%s::timestamptz, %s::date)) as r (sent_at, valid_until)"
        ).format(condition_to_sql(rule, sql.Identifier)),
        (moment, day),
    ).fetchone()[0]
    assert kept == holds


DAYS = {"due": "date", "created_at": "datetime", "hours": "number", "status": "text"}


# A date compared with a moment is compared with the moment's day; nothing else changes.
@pytest.mark.parametrize(
    ("text", "completed"),
    [
        ("due < now", "due < day(now)"),
        ("created_at >= due and hours > 2", "(day(created_at) >= due) and (hours > 2)"),
        ("due < today", "due < today"),
        ("day(created_at) == due", "day(created_at) == due"),
        ("hours >", "hours >"),
    ],
)
def test_a_date_compared_with_a_moment_is_compared_with_its_day(text, completed):
    assert with_days(text, DAYS.__getitem__) == completed


@pytest.mark.parametrize(
    "text",
    [
        "-(hours + 1) * 2 / 3",
        "not (status in ['a', \"it's\"]) or due == null",
        "round(hours, 2) >= 1.5",
    ],
)
def test_an_expression_written_again_reads_the_same(text):
    assert parse(text_of(parse(text))) == parse(text)


# The order of a span the factory adds where either end may be empty: an empty end passes, in
# Python and in the database, and only an end before the start is refused.
@pytest.mark.parametrize(
    ("first", "last", "holds"),
    [
        ("2026-12-01", "2026-12-03", True),
        ("2026-12-03", "2026-12-03", True),
        ("2026-12-03", "2026-12-01", False),
        (None, "2026-12-01", True),
        ("2026-12-03", None, True),
        (None, None, True),
    ],
)
def test_an_empty_end_of_a_span_passes_its_order(database, first, last, holds):
    rule = parse("bis == null or von == null or bis >= von")
    days = {"von": first and date.fromisoformat(first), "bis": last and date.fromisoformat(last)}
    assert evaluate(rule, days, me=ME, now=NOW) == holds
    kept = database.execute(
        sql.SQL("select {} from (values (%s::date, %s::date)) as r (von, bis)").format(
            condition_to_sql(rule, sql.Identifier)
        ),
        (first, last),
    ).fetchone()[0]
    assert kept == holds


# The days and the Mondays to Fridays from one date to another, both counted, in Python and in
# the database alike, against counting day by day: from every weekday, over the turn of a year
# and a leap day, from an end before the start to six weeks.
@pytest.mark.parametrize(
    "start",
    [date(2026, 12, 7) + timedelta(days=offset) for offset in range(7)]
    + [date(2026, 12, 29), date(2028, 2, 27)],
)
def test_a_span_of_days_counts_alike_in_python_and_in_the_database(database, start):
    ends = [start + timedelta(days=offset) for offset in range(-3, 43)]
    counted = {
        "days": [max((end - start).days + 1, 0) for end in ends],
        "workdays": [
            sum(
                (start + timedelta(days=day)).weekday() < 5 for day in range((end - start).days + 1)
            )
            for end in ends
        ],
    }
    for function, expected in counted.items():
        expr = parse(f"{function}(von, bis)")
        python = [value(expr, {"von": start, "bis": end}) for end in ends]
        kept = database.execute(
            sql.SQL(
                "select {} from unnest(%s::date[]) as r (bis), (select %s::date) as s (von)"
            ).format(to_sql(expr, sql.Identifier)),
            (ends, start),
        ).fetchall()
        assert python == [Decimal(count) for count in expected]
        assert [row[0] for row in kept] == expected


# Stored as a generated column, as sync adds a formula field: an empty end gives no value.
@pytest.mark.parametrize(
    ("first", "last"),
    [("2026-12-11", "2026-12-21"), ("2026-12-21", "2026-12-11"), ("2026-12-11", None)],
)
def test_a_span_of_days_is_a_generated_column(database, first, last):
    spec = FieldSpec(type="int", formula="workdays(von, bis)")
    with database.transaction(force_rollback=True):
        database.execute(
            sql.SQL("create temp table spans (von date, bis date, {})").format(
                _definition("spans", "tage", spec, False)
            )
        )
        database.execute("insert into spans (von, bis) values (%s, %s)", (first, last))
        stored = database.execute("select tage from spans").fetchone()[0]
    days = {"von": date.fromisoformat(first), "bis": last and date.fromisoformat(last)}
    worked = value(parse(spec.formula), days)
    assert stored == (None if worked is None else int(worked))
