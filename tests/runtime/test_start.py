from __future__ import annotations

import shutil
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from foundation_support import REMOVE, changed

from module_platform.data.schema import Schema
from module_platform.data.session import Session, Setup, Wire
from module_platform.database.pool import transaction
from module_platform.manifest.loading import load_modules
from module_platform.manifest.models import Manifest
from module_platform.runtime import start
from module_platform.settings import load_settings

FIXTURES = Path(__file__).parents[1] / "fixtures"
# A module with a start block and a plan of who is out when: Vertrieb sees every job, Werkstatt
# only its own.
JOBS = """\
module: jobs
title: Einsätze
description: Einsätze planen.
version: 1.0.0
icon: truck
entities:
  job:
    label: {one: Einsatz, many: Einsätze}
    title: "{name}"
    fields:
      name: {type: text, label: Name, required: true}
      first_day: {type: date, label: Von, required: true}
      last_day: {type: date, label: Bis}
      crew: {type: choice, label: Trupp,
             options: [{value: nord, label: Nord}, {value: sued, label: Süd}]}
      stage: {type: choice, label: Stand, default: planned,
              options: [{value: planned, label: Geplant}, {value: cancelled, label: Abgesagt}]}
      price: {type: money, label: Preis}
screens:
  jobs: {kind: list, entity: job, columns: [name, first_day, last_day]}
  plan: {kind: calendar, entity: job, title: Einsatzplan, start: first_day, end: last_day,
         group_by: crew, color_by: stage, where: {stage: {ne: cancelled}}}
start:
  figure: {label: geplant, entity: job, metric: count, where: {stage: planned}}
  hint: {label: überfällig, entity: job, metric: count, attention: true,
         where: {stage: planned, last_day: {lt: today}}}
rights:
  default: {read: own, write: own}
  positions:
    Vertrieb: {job: {read: all, write: all}}
    Werkstatt: {job: {read: own, write: own}}
"""


@pytest.fixture(scope="module")
def package(tmp_path_factory) -> Path:
    directory = tmp_path_factory.mktemp("packages") / "5ta27c0d"
    shutil.copytree(FIXTURES, directory, ignore=shutil.ignore_patterns("__pycache__"))
    (directory / "modules/jobs").mkdir()
    (directory / "modules/jobs/module.yaml").write_text(JOBS)
    return directory


@pytest.fixture
def today() -> date:
    return datetime.now(ZoneInfo(load_settings().data.time_zone)).date()


@pytest.fixture
def office(passes):
    return passes.person("Vera", positions=("Vertrieb",))


@pytest.fixture
def workshop(passes):
    return passes.person("Wim", positions=("Werkstatt",))


# `job(who, "Dach", 2, 3, crew="nord")`: a job from today + 2 to today + 3, made by `who`.
@pytest.fixture
def job(api, today) -> Callable[..., dict[str, Any]]:
    def made(who: Any, name: str, first: int, last: int | None = None, **more: Any) -> dict:
        days = {"first_day": str(today + timedelta(days=first))}
        days |= {"last_day": str(today + timedelta(days=last))} if last is not None else {}
        answer = api(who, "POST", "/api/data/jobs/job", json={"name": name, **days, **more})
        assert answer.status_code == 201, answer.text
        return answer.json()

    return made


# `with as_with(manifests, signed) as session:` is one transaction as that person, with the
# manifests of a runtime that holds these modules (the same tables, other screens and blocks).
@pytest.fixture
def as_with(config, runtime_pool, passes) -> Callable[..., AbstractContextManager[Session]]:
    @contextmanager
    def open_session(manifests: dict[str, Manifest], signed: Any) -> Iterator[Session]:
        setup = Setup(Schema(manifests), {}, load_settings().data, passes.system().token)
        with transaction(runtime_pool, signed.token) as conn:
            yield Session(setup, Wire(conn, signed.token), signed.token)

    return open_session


@pytest.fixture
def manifests(package) -> dict[str, Manifest]:
    return load_modules(package)


def test_figures_follow_the_persons_rights_and_a_hint_of_zero_says_nothing(
    api, office, workshop, job
) -> None:
    job(office, "Dach", 1, 2)
    job(office, "Keller", -4, -1)
    job(workshop, "Garten", 3)
    seen = {
        who: api(signed, "GET", "/api/start").json()
        for who, signed in (("office", office), ("workshop", workshop))
    }
    assert seen["office"] == {
        "stations": [
            {
                "module": "jobs",
                "figure": {"value": 3, "text": "3", "label": "geplant"},
                "hint": {"value": 1, "text": "1", "label": "überfällig", "attention": True},
            }
        ],
        "week": None,
    }
    assert seen["workshop"]["stations"] == [
        {"module": "jobs", "figure": {"value": 1, "text": "1", "label": "geplant"}, "hint": None}
    ]


# Everyone opens every module: someone without rights gets its station without a figure and
# its week without a bar.
def test_someone_without_rights_gets_an_empty_station_and_an_empty_week(
    api, passes, office, job
) -> None:
    job(office, "Dach", 1, 2)
    nobody = passes.person("Nora")
    seen = api(nobody, "GET", "/api/start", params={"week": "jobs"}).json()
    assert seen["stations"] == [{"module": "jobs", "figure": None, "hint": None}]
    assert (seen["week"]["module"], seen["week"]["rows"], seen["week"]["more"]) == ("jobs", [], 0)


def test_a_hint_without_attention_and_a_figure_in_money(as_with, manifests, office, job) -> None:
    job(office, "Dach", 1, 2, price="1200.5")
    job(office, "Keller", -4, -1, price="12000")
    told = changed(
        manifests,
        [
            ("jobs", "start.figure", {"label": "Wert", "entity": "job", "metric": "sum",
                                      "field": "price"}),
            ("jobs", "start.hint.attention", False),
        ],
    )  # fmt: skip
    with as_with(told, office) as session:
        (found,) = start.stations(session, told)
    assert found["figure"] == {"value": 13200.5, "text": "13.200,50\u00a0€", "label": "Wert"}
    assert found["hint"] == {"value": 1, "text": "1", "label": "überfällig", "attention": False}


def test_the_week_shows_what_lies_in_it_by_crew_earliest_first(
    api, office, workshop, job, today
) -> None:
    job(office, "Vorher", -5, -1, crew="nord")
    inside = job(office, "Dach", 2, 3, crew="nord")
    running = job(office, "Lager", -3, 1, crew="sued")
    late = job(office, "Halle", 5, 10)
    job(office, "Danach", 7, 9, crew="nord")
    single = job(workshop, "Zaun", 1, crew="sued")
    job(office, "Abgesagt", 2, 2, crew="nord", stage="cancelled")
    day = lambda n: str(today + timedelta(days=n))  # noqa: E731

    def bar(record: dict[str, Any], first: int, last: int) -> dict[str, Any]:
        return {"label": record["_title"], "start": day(first), "end": day(last),
                "record": record["id"], "path": f"/m/jobs/job_record/{record['id']}",
                "tone": "planned"}  # fmt: skip

    week = api(office, "GET", "/api/start", params={"week": "jobs"}).json()["week"]
    assert week == {
        "module": "jobs",
        "title": "Einsatzplan",
        "path": "/m/jobs/plan",
        "days": [day(n) for n in range(7)],
        "rows": [
            {"label": "Süd", "bars": [bar(single, 1, 1), bar(running, -3, 1)]},
            {"label": "Nord", "bars": [bar(inside, 2, 3)]},
            {"label": "Ohne Trupp", "bars": [bar(late, 5, 10)]},
        ],
        "more": 0,
    }
    cut = api(office, "GET", "/api/start", params={"week": "jobs", "rows": 1}).json()["week"]
    assert ([row["label"] for row in cut["rows"]], cut["more"]) == (["Süd"], 2)
    own = api(workshop, "GET", "/api/start", params={"week": "jobs"}).json()["week"]
    assert (own["rows"], own["more"]) == ([{"label": "Süd", "bars": [bar(single, 1, 1)]}], 0)


def test_without_group_by_each_record_is_a_row_and_four_at_most(
    as_with, manifests, office, job
) -> None:
    names = ["Eins", "Zwei", "Drei", "Vier", "Fünf"]
    for offset, name in enumerate(names):
        job(office, name, offset + 1)
    job(office, "Läuft", -2, 0)
    single = changed(manifests, [("jobs", "screens.plan.group_by", REMOVE)])
    with as_with(single, office) as session:
        week = start.week(session, single["jobs"], session.setup.tunables.week_rows)
    assert [row["label"] for row in week["rows"]] == names[:4]
    assert week["more"] == 2


def test_a_module_without_calendar_or_one_the_person_cannot_read_has_no_week(
    api, as_with, manifests, grant, office, workshop, job
) -> None:
    job(office, "Dach", 1, 2)
    assert api(office, "GET", "/api/start", params={"week": "offers"}).json()["week"] is None
    assert api(office, "GET", "/api/start", params={"week": "raum"}).json()["week"] is None
    no_plan = changed(manifests, [("jobs", "screens.plan", REMOVE)])
    with as_with(no_plan, office) as session:
        assert start.week(session, no_plan["jobs"], 4) is None
    # the plan filters by the price, which Werkstatt does not see
    priced = changed(manifests, [("jobs", "screens.plan.where", {"price": {"gte": 1}})])
    grant("Werkstatt", "jobs.job", read="own", write="own", hidden=("price",))
    with as_with(priced, workshop) as session:
        assert start.week(session, priced["jobs"], 4) is None
    with as_with(priced, office) as session:
        assert start.week(session, priced["jobs"], 4) is not None


OFFERS_START = {
    "figure": {"label": "Entwürfe", "entity": "offer", "metric": "count",
               "where": {"status": "draft"}},
    "hint": {"label": "Summe", "entity": "offer", "metric": "sum", "field": "total"},
}  # fmt: skip


# Every station's figures come in one statement, however many modules have one: after the modules
# shut to the person and their rights on the modules' entities. Someone who may read none of
# them is asked no figure.
@pytest.mark.parametrize(("who", "count"), [("office", 3), ("nobody", 2)])
def test_the_figures_of_every_station_come_in_one_statement(
    as_with, manifests, passes, office, job, statements, who, count
) -> None:
    job(office, "Dach", 1, 2)
    both = changed(manifests, [("offers", "start", OFFERS_START)])
    signed = office if who == "office" else passes.person("Nora")
    with as_with(both, signed) as session, statements() as sent:
        found = start.stations(session, both)
    assert [station["module"] for station in found] == ["jobs", "offers"]
    assert len(sent) == count, "\n".join(sent)


# A start page with its week, BEGIN and COMMIT counted: pinned, so that it cannot creep back. The
# pool's check, BEGIN, pass and limits, who asks, their rights, the week's records that start in
# it and that still run, each with its line in the activity log, how many there are of both, the
# modules shut to them, every figure, COMMIT.
def test_the_start_page_sends_few_statements(api, office, job, statements) -> None:
    job(office, "Dach", 1, 2)
    assert api(office, "GET", "/api/start", params={"week": "jobs"}).status_code == 200
    with statements() as sent:
        assert api(office, "GET", "/api/start", params={"week": "jobs"}).status_code == 200
    assert len(sent) == 14, "\n".join(sent)
