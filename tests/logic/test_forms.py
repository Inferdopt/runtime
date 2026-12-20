from __future__ import annotations

from datetime import date

import pytest

from module_platform.data.errors import Invalid

WEDNESDAY, MONDAY = date(2026, 12, 2), date(2026, 11, 30)


@pytest.fixture
def shifts(worker):
    return worker.records("shift")


def test_any_day_of_a_week_is_kept_as_its_monday_on_every_write(shifts, machine):
    made = shifts.create({"machine": machine["id"], "week": "02.12.2026", "hours": "7,5"})
    assert (made["week"], made["_title"]) == (MONDAY, "Drehbank KW 49 · 30.11.\u201306.12.")
    moved = shifts.update(made["id"], {"week": "2026-12-11"})
    assert moved["week"] == date(2026, 12, 7)
    assert shifts.find({"machine": machine["id"], "week": "2026-12-10"})["id"] == made["id"]


def test_a_new_record_starts_in_this_week(shifts, machine):
    made = shifts.create({"machine": machine["id"], "hours": 4})
    assert made["week"].weekday() == 0 and (date.today() - made["week"]).days < 7


def test_several_weeks_at_once_make_one_record_each(shifts, machine):
    made = shifts.create_series(
        {"machine": machine["id"], "week": WEDNESDAY, "hours": 8}, "week", "2026-12-24"
    )
    weeks = [date(2026, 11, 30), date(2026, 12, 7), date(2026, 12, 14), date(2026, 12, 21)]
    assert [record["week"] for record in made] == weeks
    assert {record["hours"] for record in made} == {8}


def test_a_refused_week_is_named_and_nothing_is_made(shifts, machine):
    shifts.create({"machine": machine["id"], "week": "2026-12-16", "hours": 2})
    with pytest.raises(Invalid) as refused:
        shifts.create_series(
            {"machine": machine["id"], "week": WEDNESDAY, "hours": 8}, "week", "2026-12-24"
        )
    assert refused.value.message == (
        "KW 51 · 14.12.\u201320.12.: Die Maschine hat in dieser Woche schon einen Einsatz. "
        "Angelegt ist noch nichts."
    )
    assert shifts.count({"machine": machine["id"]}) == 1


@pytest.mark.parametrize(
    ("field", "until", "message"),
    [
        ("week", "2026-11-23", "„Bis“ liegt vor „Woche“."),
        ("week", "2028-12-31", "Höchstens 60 auf einmal. Wähl einen kürzeren Zeitraum."),
        ("hours", "2026-12-24", "Mehrere auf einmal gehen nur über Wochen oder Monate."),
    ],
)
def test_a_series_that_cannot_be_says_why(shifts, machine, field, until, message):
    with pytest.raises(Invalid) as refused:
        shifts.create_series(
            {"machine": machine["id"], "week": WEDNESDAY, "hours": 8}, field, until
        )
    assert refused.value.message == message


def test_series_over_http(shop, worker, machine):
    answer = shop.client.post(
        "/api/data/planning/shift/series",
        headers={"X-Pass": worker.token},
        json={
            "values": {"machine": machine["id"], "week": "2026-12-02", "hours": "6"},
            "field": "week",
            "until": "2026-12-09",
        },
    )
    assert answer.status_code == 201
    assert [item["week"] for item in answer.json()["items"]] == ["2026-11-30", "2026-12-07"]


def test_a_link_record_is_named_by_what_it_points_at(worker, machine):
    skill = worker.records("skill").create({"name": "Schweißen"})
    worker.records("skill").create({"name": "Drehen"})
    linked = worker.records("machine_skill").create(
        {"machine": machine["id"], "skill": skill["id"]}
    )
    assert linked["_title"] == "Schweißen"
    found = worker.records("machine_skill").list(q="schwei")
    assert [record["id"] for record in found] == [linked["id"]]
    meta = worker.meta()["modules"]["planning"]["entities"]
    assert meta["machine_skill"]["titled_by"] == ["skill"]
    assert meta["shift"]["fields"]["week"]["snap"] == "week"
