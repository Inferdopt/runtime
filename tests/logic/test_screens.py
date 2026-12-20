from __future__ import annotations

from datetime import date

import pytest

from module_platform.runtime.meta import readable


def screens(shop, person) -> dict:
    meta = shop.client.get("/api/meta", headers={"X-Pass": person.token}).json()
    return meta["modules"]["planning"]["screens"]


def test_charts_calendars_and_tables_reach_the_shell(shop, worker):
    shown = screens(shop, worker)
    assert [chart["title"] for chart in shown["overview"]["charts"]] == [
        "Stunden je Woche",
        "Aufträge je Maschine",
    ]
    assert shown["overview"]["charts"][0] == {
        "title": "Stunden je Woche",
        "entity": "job",
        "kind": "bar",
        "metric": "sum",
        "field": "hours",
        "by": "day",
        "period": "week",
        "where": {},
        "income": {},
        "expense": {},
        "split": None,
        "stack": None,
        "limit": None,
        "line": None,
    }
    assert {
        key: shown["plan"][key] for key in ("kind", "start", "end", "group_by", "color_by")
    } == {
        "kind": "calendar",
        "start": "day",
        "end": None,
        "group_by": "machine",
        "color_by": "status",
    }
    assert shown["leave"]["title"] == "Abwesenheiten"
    assert shown["load"]["chart"] == {"kind": "bar", "x": "machine", "y": ["planned", "free"]}


def test_a_hidden_field_takes_a_chart_away(shop):
    helper = shop.person(positions=["Aushilfe"], name="Tom")
    shop._owner.execute(
        "update platform.position_rule set hidden_fields = '{hours}' "
        "where entity = 'planning.job' and position_id = "
        "(select id from platform.position where name = 'Aushilfe')"
    )
    shown = screens(shop, helper)
    assert [chart["title"] for chart in shown["overview"]["charts"]] == ["Aufträge je Maschine"]


@pytest.mark.parametrize(
    ("chart", "shown"),
    [
        ({"split": "status"}, True),
        ({"split": "secret"}, False),
        ({"line": {"field": "hours", "where": {}}}, True),
        ({"line": {"field": "secret", "where": {}}}, False),
        ({"line": {"field": None, "where": {"secret": 1}}}, False),
        ({"income": {"secret": "in"}, "expense": {"status": "out"}}, False),
    ],
)
def test_a_chart_shows_only_when_every_field_it_uses_is_seen(chart, shown):
    part = {"entity": "job", "where": {}, "field": "hours", "by": "day"} | chart
    visible = {"job": dict.fromkeys(("hours", "day", "status"))}
    assert readable(part, visible) is shown


def test_a_table_screens_rows_come_from_its_route(shop, worker, machine):
    worker.records("job").create(
        {"subject": "Welle", "machine": machine["id"], "day": date(2026, 11, 23), "hours": 3}
    )
    rows = worker.get("/load").json()["rows"]
    assert rows == [{"machine": "Drehbank", "planned": "3.000000", "free": "5.000000"}]
