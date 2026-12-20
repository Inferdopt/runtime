from __future__ import annotations

from datetime import date

import pytest

from module_platform.runtime.grid import weeks
from module_platform.settings import load_settings

GRID = "/api/grid/planning/week_load"


def _job(person, machine, day, hours, status="planned"):
    fields = {"subject": f"Welle {day}", "machine": machine["id"], "day": day, "hours": hours}
    return person.records("job").create(fields | {"status": status})


def _grid(shop, person, query=""):
    answer = shop.client.get(f"{GRID}{query}", headers={"X-Pass": person.token})
    assert answer.status_code == 200, answer.text
    return answer.json()


def _cells(found, title):
    row = next(row for row in found["rows"] if row["title"] == title)
    return [(cell["value"], cell["count"], cell["limit"]) for cell in row["cells"]]


# The runtime adds up only what the person may read: Ida (Aushilfe) reads her own jobs alone. A
# machine without jobs has its row, a cancelled job does not count (the screen's `where`).
def test_a_grid_adds_up_what_the_person_may_read_per_row_and_week(shop, worker, machine):
    helper = shop.person(positions=["Aushilfe"], name="Ida Hilf")
    worker.records("machine").create({"name": "Fräse", "daily_hours": 6})
    _job(worker, machine, "2026-11-23", 3)
    _job(helper, machine, "2026-11-24", 2)
    _job(worker, machine, "2026-11-25", 1, status="cancelled")
    _job(worker, machine, "2026-11-30", 4)
    found = _grid(shop, worker, "?start=2026-11-25")
    assert found["period"] == "week"
    assert found["periods"][:2] == ["2026-11-23", "2026-11-30"]
    assert len(found["periods"]) == load_settings().grid.weeks
    assert [row["title"] for row in found["rows"]] == ["Drehbank", "Fräse"]
    assert [row["limit"] for row in found["rows"]] == [8, 6]
    assert _cells(found, "Drehbank")[:3] == [(5, 2, 8), (4, 1, 8), (0, 0, 8)]
    assert _cells(found, "Fräse")[0] == (0, 0, 6)
    assert _cells(_grid(shop, helper, "?start=2026-11-25"), "Drehbank")[:2] == [
        (2, 1, 8),
        (0, 0, 8),
    ]
    month = _grid(shop, worker, "?period=month&start=2026-11-10")
    assert month["periods"][:2] == ["2026-11-01", "2026-12-01"]
    # November 2026 holds five weeks that begin in it: five times the limit per week
    assert _cells(month, "Drehbank")[:2] == [(9, 3, 40), (0, 0, 32)]


@pytest.mark.parametrize(
    ("period", "first", "count"),
    [("week", date(2026, 11, 23), 1), ("month", date(2026, 11, 1), 5),
     ("month", date(2026, 12, 1), 4), ("month", date(2027, 2, 1), 4)],
)  # fmt: skip
def test_a_month_counts_the_weeks_that_begin_in_it(period, first, count):
    assert weeks(period, first) == count


def test_a_grid_is_not_there_for_whoever_may_not_see_its_fields(shop, worker):
    helper = shop.person(positions=["Aushilfe"], name="Tom")
    shop._owner.execute(
        "update platform.position_rule set hidden_fields = '{hours}' "
        "where entity = 'planning.job' and position_id = "
        "(select id from platform.position where name = 'Aushilfe')"
    )
    for person, shown in ((helper, False), (worker, True)):
        meta = shop.client.get("/api/meta", headers={"X-Pass": person.token}).json()
        assert ("week_load" in meta["modules"]["planning"]["screens"]) is shown
    for person, path in ((helper, GRID), (worker, "/api/grid/planning/plan")):
        answer = shop.client.get(path, headers={"X-Pass": person.token})
        assert answer.status_code == 404, answer.text
