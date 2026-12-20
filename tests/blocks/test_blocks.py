from __future__ import annotations

import threading
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import psycopg
import pytest
import yaml

from module_platform.data.errors import Forbidden, Invalid
from module_platform.database.sync import sync
from module_platform.manifest.loading import load_modules
from module_platform.manifest.models import Manifest
from module_platform.manifest.validate import validate
from module_platform.runtime.blocks import set_values
from module_platform.sdk.testing import Org

PACKAGE = Path(__file__).parent / "fixtures"


@pytest.fixture
def shop(org: Any, tmp_path: Path) -> Iterator[Org]:
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        sync(owner, load_modules(PACKAGE))
    opened = Org(org, "orders", PACKAGE, tmp_path / "files")
    yield opened
    opened.close()


@pytest.fixture
def office(shop: Org) -> Any:
    return shop.person(positions=["Büro"], name="Olga Büro")


def ordered(person: Any, subject: str = "Heizung", **values: Any) -> dict[str, Any]:
    order = person.records("order").create({"subject": subject, **values})
    for description in ("Kessel", "Montage"):
        person.records("order_line").create({"order": order["id"], "description": description})
    return order


def test_a_button_sets_a_day_ahead_takes_what_was_asked_and_mails_whom_it_names(
    shop: Org, office: Any
) -> None:
    colleague = shop.person(positions=["Büro"], name="Ben Zuständig")
    order = ordered(office, responsible=colleague.id, customer_mail="Kunde@Example.TEST")
    today = date.today()
    assert order["valid_until"] == today + timedelta(days=30)
    sent = office.action("send", order["id"])["record"]
    assert (sent["status"], sent["follow_up_on"]) == ("sent", today + timedelta(days=7))
    mails = shop.mails()
    # the customer's address, the responsible colleague (who is in the office too), and the office
    assert sorted(mail["to"] for mail in mails) == sorted(
        {"kunde@example.test", *(m["to"] for m in mails if "ben" in m["to"] or "olga" in m["to"])}
    )
    assert len(mails) == 3 and len({mail["to"] for mail in mails}) == 3
    assert {mail["subject"] for mail in mails} == {"Auftrag Heizung"}
    valid = f"{today + timedelta(days=30):%d.%m.%Y}"
    assert mails[0]["text"] == f"Stand: Gesendet. Gültig bis {valid}. Zuständig: Ben Zuständig."
    declined = office.action("decline", order["id"], {"reason": "Zu teuer"})["record"]
    assert (declined["status"], declined["decline_reason"]) == ("declined", "Zu teuer")


def test_a_button_sets_what_an_expression_over_the_record_answers(shop: Org, office: Any) -> None:
    order = ordered(office)
    office.action("remind", order["id"])
    reminded = office.action("remind", order["id"])["record"]
    assert (reminded["reminders"], reminded["follow_up_on"], reminded["responsible"]) == (
        2, order["valid_until"], office.id,
    )  # fmt: skip


def test_a_button_never_writes_what_it_read_from_a_field_hidden_from_who_pressed_it() -> None:
    fields = load_modules(PACKAGE)["orders"].entities["order"].fields
    order = {"reminders": 3, "valid_until": date.today(), "owner": "o1"}
    remind = {"reminders": "reminders + 1"}
    now = datetime.now(UTC)
    assert set_values(remind, {}, fields, order, me="o1", now=now, hidden=()) == {"reminders": 4}
    with pytest.raises(Forbidden):
        set_values(remind, {}, fields, order, me="o1", now=now, hidden={"reminders"})


def test_a_button_on_many_records_runs_where_it_is_offered_and_misses_none(
    shop: Org, office: Any
) -> None:
    late = [ordered(office, f"Alt {n}") for n in range(3)]
    fresh = ordered(office, "Neu")
    draft = ordered(office, "Entwurf", valid_until=date.today() - timedelta(days=5))
    for order in (*late, fresh):
        office.action("send", order["id"])
    for order in late:
        shop.system().records("order").update(
            order["id"], {"valid_until": date.today() - timedelta(days=1)}
        )
    assert shop.system().action("expire_all")["message"] == "Als abgelaufen eintragen: 3 erledigt."
    states = {o["subject"]: o["status"] for o in shop.system().records("order").list()}
    assert states == {"Alt 0": "expired", "Alt 1": "expired", "Alt 2": "expired", "Neu": "sent",
                      "Entwurf": "draft"}  # fmt: skip
    assert draft["status"] == "draft"
    # run again, nothing is due any more
    assert shop.system().action("expire_all")["message"] == "Als abgelaufen eintragen: 0 erledigt."


def test_a_copy_is_made_with_its_lines(shop: Org, office: Any) -> None:
    order = ordered(office, responsible=office.id)
    office.action("duplicate", order["id"])
    copies = office.records("order").list({"id": {"ne": order["id"]}})
    assert [(c["subject"], c["responsible"], c["status"]) for c in copies] == [
        ("Heizung", office.id, "draft")
    ]
    lines = office.records("order_line").list({"order": copies[0]["id"]}, sort="description")
    assert [(line["description"], line["quantity"]) for line in lines] == [
        ("Kessel", Decimal(1)), ("Montage", Decimal(1)),
    ]  # fmt: skip


def test_a_reaction_makes_one_record_from_another_modules_with_its_lines_and_tells_who_did_it(
    shop: Org, office: Any
) -> None:
    order = ordered(office)
    office.action("send", order["id"])
    office.action("accept", order["id"])
    shop.deliver_events()
    bills = shop.system().records("bills.bill").list()
    assert [(b["subject"], b["order"]) for b in bills] == [("Heizung", order["id"])]
    lines = shop.system().records("bills.bill_line").list({"bill": bills[0]["id"]})
    assert sorted(line["description"] for line in lines) == ["Kessel", "Montage"]
    told = [m for m in shop.mails() if m["subject"] == "Rechnung zu Heizung"]
    assert [m["to"] for m in told] == [m["to"] for m in shop.mails() if "olga" in m["to"]][:1]
    # the same order accepted once more never makes a second bill
    shop.system().records("orders.order").update(order["id"], {"status": "sent"})
    office.action("accept", order["id"])
    shop.deliver_events()
    assert len(shop.system().records("bills.bill").list()) == 1


# `once` stands on a unique reference: when two reactions make the bill at the same moment, the
# database keeps one and refuses the other, whose delivery is tried again and then finds it.
def test_two_records_from_one_source_at_the_same_moment_are_refused_by_the_database(
    shop: Org, office: Any
) -> None:
    order = ordered(office)
    bills = shop.system().records("bills.bill")
    started = threading.Barrier(2)
    outcomes: list[str] = []

    def make() -> None:
        started.wait()
        try:
            bills.create({"subject": "Doppelt", "order": order["id"]})
            outcomes.append("made")
        except Invalid:
            outcomes.append("refused")

    threads = [threading.Thread(target=make) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(outcomes) == ["made", "refused"]


ORDERS = yaml.safe_load((PACKAGE / "modules" / "orders" / "module.yaml").read_text())
BILLS = yaml.safe_load((PACKAGE / "modules" / "bills" / "module.yaml").read_text())


def _changed(data: dict[str, Any], path: str, value: Any) -> dict[str, Any]:
    copy = yaml.safe_load(yaml.safe_dump(data))
    *parents, last = path.split(".")
    place = copy
    for key in parents:
        place = place[int(key)] if isinstance(place, list) else place[key]
    if value is None:
        del place[last]
    else:
        place[last] = value
    return copy


@pytest.mark.parametrize(
    ("module", "path", "value", "said"),
    [
        ("orders", "actions.expire_all.each.action", "nothing", "no action on a record"),
        ("orders", "actions.expire_all.each.where", {"mood": "bad"}, "`mood` is not a field"),
        ("orders", "actions.send.mail.to", ["subject"], "not a person or e-mail field"),
        ("orders", "actions.send.mail.subject", "{price}", "`{price}` is not readable"),
        ("orders", "actions.decline.set.decline_reason", "params.why", "no parameter `why`"),
        ("orders", "actions.decline.params.reason.type", "int", "give them one type"),
        ("orders", "actions.duplicate.create.entity", "order_line", "no top-level entity"),
        ("orders", "actions.duplicate.create.values.subject", "price", "not readable of"),
        ("orders", "actions.duplicate.create.lines.0.of", "order", "no child entity of"),
        ("orders", "actions.send.set.follow_up_on", "tomorrow", "a date written"),
        ("bills", "events.listens.0.create.values.subject", "status", "not readable of"),
        ("bills", "entities.bill.fields.order.unique", None, "with `unique: true`"),
    ],
)
def test_every_name_a_block_uses_is_checked(module: str, path: str, value: Any, said: str) -> None:
    given = {"orders": ORDERS, "bills": BILLS}
    given[module] = _changed(given[module], path, value)
    manifests = {name: Manifest.model_validate(data) for name, data in given.items()}
    problems = [p.message for p in validate(manifests, {})]
    assert any(said in problem for problem in problems), problems


@pytest.mark.parametrize(
    ("change", "said"),
    [
        ({"each": {"action": "expire"}, "entity": "order"}, "`each` belongs to an action without"),
        ({"mail": {"to": ["me"], "subject": "x", "text": "y"}}, "need `entity`"),
        ({}, "needs at least one of"),
    ],
)
def test_an_action_says_what_it_works_on(change: dict[str, Any], said: str) -> None:
    data = _changed(ORDERS, "actions.extra", {"label": "Extra", **change})
    with pytest.raises(ValueError, match=said):
        Manifest.model_validate(data)


def test_a_reaction_is_code_or_blocks_never_both() -> None:
    listener = {**BILLS["events"]["listens"][0], "handler": "handlers.make"}
    with pytest.raises(ValueError, match="a listener has a `handler`, or `create`"):
        Manifest.model_validate(_changed(BILLS, "events.listens", [listener]))


# What a module's test sets up before the step it is about (sdk/testing.py `Org.make`): every
# required field filled, a required reference and the parent made too, as the system.
def test_a_test_makes_what_it_needs_without_knowing_the_other_modules_rights(shop: Org) -> None:
    line = shop.make("bills.bill_line", description="Kessel")
    bill = shop.system().records("bills.bill").get(line["bill"])
    assert bill["subject"].startswith("Beispiel ")
    order = shop.make("order", subject="Heizung")
    assert (order["subject"], order["status"]) == ("Heizung", "draft")
