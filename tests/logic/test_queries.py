from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest

from module_platform.data.errors import Forbidden, Invalid
from module_platform.data.query import Ranges, even_ranges
from module_platform.data.values import to_json

MONDAY = date(2026, 11, 23)


@pytest.fixture
def planned(worker, machine):
    other = worker.records("machine").create({"name": "Fräse"})
    worker.records("machine").create({"name": "Säge"})
    for target, day, hours in (
        (machine, MONDAY, 3),
        (machine, date(2026, 11, 25), 2),
        (other, date(2026, 12, 1), 4),
        (other, date(2026, 12, 15), 1),
    ):
        worker.records("job").create(
            {"subject": "Welle", "machine": target["id"], "day": day, "hours": hours}
        )
    return machine, other


@pytest.mark.parametrize(
    ("group_by", "period", "rows"),
    [
        ("day", "week", [("2026-11-23", "5"), ("2026-11-30", "4"), ("2026-12-14", "1")]),
        ("day", "month", [("2026-11-01", "5"), ("2026-12-01", "5")]),
        ("created_at", "year", [(f"{date.today().year}-01-01", "10")]),
    ],
)
def test_sums_by_period(worker, planned, group_by, period, rows):
    found = worker.records("job").aggregate(
        [{"op": "sum", "field": "hours"}], group_by=group_by, period=period
    )
    assert [(str(row["group"]), format(row["sum_hours"].normalize(), "f")) for row in found] == rows


def test_groups_by_a_reference_carry_titles(worker, planned):
    found = worker.records("job").aggregate([{"op": "count"}], group_by="machine")
    assert sorted((row["title"], row["count"]) for row in found) == [("Drehbank", 2), ("Fräse", 2)]


def test_a_period_needs_a_date(worker, planned):
    with pytest.raises(Invalid):
        worker.records("job").aggregate([{"op": "count"}], group_by="hours", period="week")


@pytest.mark.parametrize(
    ("operator", "names"), [("not_in", ["Säge"]), ("in", ["Drehbank", "Fräse"])]
)
def test_records_with_or_without_a_matching_record(worker, planned, operator, names):
    jobs = {"entity": "job", "field": "machine", "where": {"day": {"gte": "2026-11-01"}}}
    found = worker.records("machine").list({"id": {operator: jobs}}, sort="name")
    assert [machine["name"] for machine in found] == names


def test_without_a_match_in_a_period(worker, planned):
    december = {"entity": "job", "field": "machine", "where": {"day": {"gte": "2026-12-01"}}}
    found = worker.records("machine").list({"id": {"not_in": december}}, sort="name")
    assert [machine["name"] for machine in found] == ["Drehbank", "Säge"]


def test_other_records_follow_the_persons_rights(shop, worker, planned):
    helper = shop.person(positions=["Aushilfe"], name="Tom")
    jobs = {"entity": "job", "field": "machine"}
    assert helper.records("machine").count({"id": {"in": jobs}}) == 0
    # what the person may not read is empty, never a refusal that tells it exists
    assert helper.records("tier").list({"id": {"in": {"entity": "quote", "field": "id"}}}) == []


def test_a_field_of_other_records_must_point_somewhere(worker, planned):
    with pytest.raises(Invalid):
        worker.records("machine").list({"id": {"in": {"entity": "job", "field": "hours"}}})


def test_a_locked_read_needs_the_right_to_change(shop, worker, machine):
    assert worker.records("machine").get(machine["id"], lock=True)["name"] == "Drehbank"
    helper = shop.person(positions=["Aushilfe"], name="Tom")
    with pytest.raises(Forbidden):
        helper.records("machine").get(machine["id"], lock=True)


def test_aggregate_over_http_takes_a_period(shop, worker, planned):
    answer = shop.client.post(
        "/api/data/planning/job/aggregate",
        headers={"X-Pass": worker.token},
        json={"metrics": [{"op": "sum", "field": "hours"}], "group_by": "day", "period": "month"},
    )
    assert answer.json() == to_json(
        {
            "rows": [
                {"group": date(2026, 11, 1), "sum_hours": Decimal("5.000000")},
                {"group": date(2026, 12, 1), "sum_hours": Decimal("5.000000")},
            ]
        }
    )


# The third run of 14 December: `{op: "count", field: "id"}` was refused, the hook failed
# without a word and three figures read 0. A count of `id` counts the records, of another field
# those where it is filled; the rows hold it as `count_<field>` and as `count`.
@pytest.mark.parametrize(
    ("metrics", "expected"),
    [
        ([{"op": "count", "field": "id"}], {"count_id": 4, "count": 4}),
        ([{"op": "count", "field": "machine"}], {"count_machine": 4, "count": 4}),
        ([{"op": "count", "field": "id"}, {"op": "count"}], {"count_id": 4, "count": 4}),
        (
            [{"op": "count", "field": "id"}, {"op": "sum", "field": "hours"}],
            {"count_id": 4, "count": 4, "sum_hours": Decimal("10.000000")},
        ),
    ],
)
def test_a_count_of_a_field_counts(shop, worker, planned, metrics, expected):
    answer = shop.client.post(
        "/api/data/planning/job/aggregate",
        headers={"X-Pass": worker.token},
        json={"metrics": metrics},
    )
    assert answer.status_code == 200, answer.text
    assert answer.json() == to_json({"rows": [expected]})


def test_a_count_by_month_of_id_counts_each_month(worker, planned):
    found = worker.records("job").aggregate(
        [{"op": "count", "field": "id"}], group_by="day", period="month"
    )
    assert [(row["count_id"], row["count"]) for row in found] == [(2, 2), (2, 2)]


@pytest.mark.parametrize(
    ("low", "high", "whole", "ranges"),
    [
        ("0", "1000", False, ("0", "100", 10)),
        ("12.5", "87.3", False, ("10", "10", 8)),
        ("-1200", "800", False, ("-1200", "200", 10)),
        ("7", "7", False, ("7", "0.1", 1)),
        # whole numbers: never narrower than one, the highest in a range of its own
        ("1", "5", True, ("1", "1", 5)),
        ("0", "37", True, ("0", "5", 8)),
        ("7", "7", True, ("7", "1", 1)),
    ],
)
def test_a_number_falls_into_even_ranges(low, high, whole, ranges):
    start, step, count = ranges
    expected = Ranges(Decimal(start), Decimal(step), count, whole)
    assert even_ranges(Decimal(low), Decimal(high), whole) == expected


def test_hours_in_ranges_every_range_once(worker, planned):
    found = worker.records("job").aggregate([{"op": "count"}], group_by="hours", ranges=True)
    # 1 to 4 hours in twelve ranges a quarter of an hour wide, the last one holding the 4
    assert [row["count"] for row in found] == [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1]
    assert [(str(row["group"]), str(row["upto"])) for row in (found[0], found[-1])] == [
        ("1.00", "1.25"),
        ("3.75", "4.00"),
    ]


def test_without_a_value_there_are_no_ranges(worker, machine):
    assert worker.records("job").aggregate([{"op": "count"}], group_by="hours", ranges=True) == []


def test_the_largest_groups_first_and_only_some(worker, planned):
    _, other = planned
    worker.records("job").create(
        {"subject": "Welle", "machine": other["id"], "day": date(2026, 12, 2), "hours": 2}
    )
    jobs = worker.records("job")
    largest = jobs.aggregate(
        [{"op": "sum", "field": "hours"}], group_by="machine", sort="-sum_hours", limit=1
    )
    assert [(row["title"], row["sum_hours"]) for row in largest] == [("Fräse", Decimal(7))]
    fewest = jobs.aggregate([{"op": "count"}], group_by="machine", sort="count")
    assert [row["title"] for row in fewest] == ["Drehbank", "Fräse"]


@pytest.mark.parametrize(
    ("asked", "message"),
    [
        ({"sort": "-count"},
         "Sortieren, begrenzen und in Bereiche teilen lassen sich nur Gruppen."),
        ({"group_by": "machine", "sort": "-hours"},
         "Sortieren geht nur nach einer der Zahlen, die gerechnet werden."),
        ({"group_by": "machine", "limit": 0},
         "Wie viele Gruppen es höchstens sind, ist eine ganze Zahl ab 1."),
        ({"group_by": "machine", "ranges": True},
         "In Bereiche teilen lässt sich nur eine Zahl, ohne Zeitraum und Sortierung, nicht "
         "„Maschine“ so."),
        ({"group_by": "hours", "ranges": True, "limit": 3},
         "In Bereiche teilen lässt sich nur eine Zahl, ohne Zeitraum und Sortierung, nicht "
         "„Stunden“ so."),
    ],
)  # fmt: skip
def test_sorting_limits_and_ranges_that_do_not_fit_are_refused(worker, planned, asked, message):
    with pytest.raises(Invalid) as refused:
        worker.records("job").aggregate([{"op": "count"}], **asked)
    assert refused.value.message == message


def test_aggregate_over_http_takes_ranges_and_a_sort(shop, worker, planned):
    asked = {"metrics": [{"op": "count"}], "group_by": "machine", "sort": "-count", "limit": 1}
    answer = shop.client.post(
        "/api/data/planning/job/aggregate", headers={"X-Pass": worker.token}, json=asked
    )
    assert [row["count"] for row in answer.json()["rows"]] == [2]
    ranged = {"metrics": [{"op": "count"}], "group_by": "hours", "ranges": True}
    answer = shop.client.post(
        "/api/data/planning/job/aggregate", headers={"X-Pass": worker.token}, json=ranged
    )
    assert answer.json()["rows"][0] == {"group": "1.00", "upto": "1.25", "count": 1}
