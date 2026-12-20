from __future__ import annotations

import threading
import time
from datetime import date
from decimal import Decimal

import pytest

from module_platform.data.errors import Forbidden, Invalid
from module_platform.data.records import Records

MONDAY = date(2026, 11, 23)


def job(worker, machine, hours, day=MONDAY, **more):
    values = {"subject": "Welle", "machine": machine["id"], "day": day, "hours": hours}
    return worker.records("job").create(values | more)


def refusal(call):
    with pytest.raises(Invalid) as refused:
        call()
    return refused.value.field, refused.value.message


def test_a_machine_takes_no_more_hours_than_it_has_on_a_day(worker, machine):
    job(worker, machine, 5)
    assert refusal(lambda: job(worker, machine, 4)) == (
        "hours",
        "Die Maschine ist an diesem Tag schon voll: 9 von 8 Stunden.",
    )
    job(worker, machine, 3)
    job(worker, machine, 4, day=date(2026, 11, 24))
    cancelled = job(worker, machine, 6, day=date(2026, 11, 25), status="cancelled")
    job(worker, machine, 4, day=date(2026, 11, 25))
    assert refusal(lambda: worker.records("job").update(cancelled["id"], {"status": "planned"}))


def test_an_overfull_day_can_still_shrink(shop, worker, machine):
    first = job(worker, machine, 8)
    worker.records("machine").update(machine["id"], {"daily_hours": 6})
    worker.records("job").update(first["id"], {"hours": 7})
    assert refusal(lambda: worker.records("job").update(first["id"], {"hours": 7.5}))


def test_the_limit_can_come_from_a_setting(shop, worker, machine):
    shop.settings("planning", jobs_per_week=2)
    job(worker, machine, 1)
    job(worker, machine, 1, day=date(2026, 11, 27))
    field, message = refusal(lambda: job(worker, machine, 1, day=date(2026, 11, 26)))
    assert (field, message) == (
        "machine",
        "Das ist zu viel: Zusammen wären es 3, möglich sind höchstens 2.",
    )
    job(worker, machine, 1, day=date(2026, 11, 30))


def test_two_writes_at_the_same_moment_cannot_both_slip_under_the_limit(shop, worker, machine):
    runtime, entity = shop.runtime, shop.runtime.setup.schema.entity("planning.job")
    values = {"subject": "Welle", "machine": machine["id"], "day": MONDAY, "hours": 5}
    second_started, outcome = threading.Event(), {}

    def first() -> None:
        with runtime.session(worker.token) as session:
            Records(session, entity).create(values)
            second_started.wait(5)
            time.sleep(0.3)

    def second() -> None:
        try:
            with runtime.session(worker.token) as session:
                second_started.set()
                Records(session, entity).create(values)
            outcome["second"] = "kept"
        except Invalid as refused:
            outcome["second"] = refused.message

    threads = [threading.Thread(target=first), threading.Thread(target=second)]
    threads[0].start()
    time.sleep(0.2)
    threads[1].start()
    for thread in threads:
        thread.join(10)
    assert outcome["second"].startswith("Die Maschine ist an diesem Tag schon voll: 10 von 8")
    assert worker.records("job").count() == 1


def absence(person, team="nord", first=MONDAY, last=MONDAY, **more):
    values = {"reason": "Urlaub", "team": team, "first_day": first, "last_day": last}
    return person.records("absence").create(values | more)


def test_absences_of_one_team_do_not_overlap(shop, worker):
    other = shop.person(positions=["Werkstatt"], name="Eva Roth")
    absence(worker, first=MONDAY, last=date(2026, 11, 27))
    assert refusal(lambda: absence(other, first=date(2026, 11, 27), last=date(2026, 11, 30))) == (
        "first_day",
        "Das überschneidet sich zeitlich mit einem anderen Eintrag mit derselben Angabe bei "
        "„Team“.",
    )
    absence(other, team="sued", first=date(2026, 11, 27), last=date(2026, 11, 30))
    absence(other, first=date(2026, 11, 30), last=date(2026, 12, 4))


def test_a_declined_absence_frees_its_days(shop, worker):
    other = shop.person(positions=["Werkstatt"], name="Eva Roth")
    declined = absence(worker)
    shop.system().records("absence").update(declined["id"], {"status": "declined"})
    absence(other)


def test_a_condition_refuses_at_its_field(worker):
    assert refusal(lambda: absence(worker, first=MONDAY, last=date(2026, 11, 20))) == (
        "last_day",
        "Der letzte Tag liegt vor dem ersten.",
    )


def test_uniqueness_over_two_fields(shop, worker):
    absence(worker, team="nord")
    assert refusal(lambda: absence(worker, team="sued")) == (
        "first_day",
        "Das gibt es schon: Ein anderer Eintrag hat dieselben Angaben bei „Wer“ und „Erster Tag“.",
    )


def test_on_save_computes_and_refuses(worker):
    week = absence(worker, first=MONDAY, last=date(2026, 11, 29))
    assert week["days"] == 5
    changed = worker.records("absence").update(week["id"], {"last_day": date(2026, 11, 24)})
    assert changed["days"] == 2
    assert refusal(
        lambda: absence(worker, team="sued", first=date(2026, 11, 28), last=date(2026, 11, 29))
    ) == ("first_day", "In diesem Zeitraum liegt kein Arbeitstag.")


def test_on_save_reads_beyond_the_persons_rights(shop, worker):
    shop.admin().records("tier").create({"from_quantity": 1, "unit_price": "12.00"})
    shop.admin().records("tier").create({"from_quantity": 100, "unit_price": "9.50"})
    quote = worker.records("quote").create({"subject": "Schrauben", "quantity": 250})
    assert (quote["unit_price"], quote["reason"]) == (Decimal("9.50"), "Preisstufe ab 100 Stück")
    smaller = worker.records("quote").update(quote["id"], {"quantity": 20})
    assert smaller["unit_price"] == Decimal("12.00")
    assert refusal(lambda: worker.records("quote").create({"subject": "Nichts", "quantity": 0}))


def test_rollups_follow_references_and_formulas_use_them(worker, machine):
    job(worker, machine, 3)
    job(worker, machine, 2, status="cancelled")
    other = worker.records("machine").create({"name": "Fräse"})
    moved = job(worker, other, 4)
    seen = worker.records("machine").get(machine["id"])
    assert (seen["planned_hours"], seen["jobs"], seen["left_hours"]) == (3, 2, 5)
    worker.records("job").update(moved["id"], {"machine": machine["id"]})
    seen = worker.records("machine").get(machine["id"])
    assert (seen["planned_hours"], seen["jobs"]) == (7, 3)
    assert worker.records("machine").get(other["id"])["planned_hours"] == 0


# A value worked out from a field hidden from someone tells that field: it is hidden with it.
@pytest.mark.parametrize(
    ("hidden", "gone"),
    [
        (["daily_hours"], {"daily_hours", "left_hours"}),
        (["planned_hours"], {"planned_hours", "left_hours"}),
        (["name"], {"name"}),
    ],
)
def test_what_is_worked_out_from_a_hidden_field_is_hidden_too(shop, worker, machine, hidden, gone):
    job(worker, machine, 3)
    shop._owner.execute(
        "update platform.position_rule set hidden_fields = %s where entity = 'planning.machine' "
        "and position_id = (select id from platform.position where name = 'Aushilfe')",
        (hidden,),
    )
    helper = shop.person(positions=["Aushilfe"], name="Ida Hilfe")
    seen = helper.records("machine").get(machine["id"])
    assert {"name", "daily_hours", "planned_hours", "jobs", "left_hours"} - seen.keys() == gone
    for name in gone:
        with pytest.raises(Invalid):
            helper.records("machine").list({name: {"null": False}})


# Ten writers at the same moment, as many as the runtime's pool holds: the database lets
# through only what keeps the rule, and refuses the rest with the module's sentence.
@pytest.mark.parametrize(
    ("entity", "values", "kept"),
    [
        ("job", {"subject": "Welle", "day": MONDAY, "hours": 3, "machine": True}, 2),
        ("job", {"subject": "Welle", "day": MONDAY, "hours": 1, "machine": True}, 5),
        (
            "absence",
            {"reason": "Urlaub", "team": "nord", "first_day": MONDAY, "last_day": MONDAY},
            1,
        ),
    ],
    ids=["hours of a day", "jobs of a week", "overlapping absences"],
)
def test_ten_writers_at_once_keep_every_rule(shop, worker, machine, entity, values, kept):
    runtime, info = shop.runtime, shop.runtime.setup.schema.entity(f"planning.{entity}")
    people = [shop.person(positions=["Werkstatt"], name=f"Person {n}") for n in range(10)]
    started, outcomes = threading.Barrier(len(people)), []

    def write(person) -> None:
        started.wait(10)
        try:
            with runtime.session(person.token) as session:
                given = values | ({"machine": machine["id"]} if "machine" in values else {})
                Records(session, info).create(given)
                time.sleep(0.05)
            outcomes.append("kept")
        except Invalid as refused:
            outcomes.append(refused.message)

    threads = [threading.Thread(target=write, args=(person,)) for person in people]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(30)
    assert outcomes.count("kept") == kept and len(outcomes) == len(people)
    assert worker.records(entity).count() == kept


# „Genehmigen“ is only for the Werkstatt: someone else sees the absence but gets no button, and
# asking for it anyway is refused in a sentence.
def test_a_button_that_names_positions_is_only_theirs(shop, worker):
    helper = shop.person(positions=["Aushilfe"], name="Ida Hilf")
    asked = absence(helper)
    assert helper.records("absence").get(asked["id"])["_actions"] == []
    with pytest.raises(Forbidden, match="„Genehmigen“ dürfen nur: Werkstatt"):
        helper.action("approve", asked["id"])
    mine = absence(worker, team="sued")
    assert worker.records("absence").get(mine["id"])["_actions"] == ["approve"]
    assert worker.action("approve", mine["id"])["record"]["status"] == "approved"


# The earliest or latest day of what belongs to a record, kept like every rollup.
def test_a_rollup_keeps_the_latest_day(shop, worker, machine):
    for day in (date(2026, 11, 24), date(2026, 11, 26)):
        values = {"subject": "Drehen", "machine": machine["id"], "day": day, "hours": 1}
        worker.records("job").create(values)
    assert worker.records("machine").get(machine["id"])["last_day"] == date(2026, 11, 26)
