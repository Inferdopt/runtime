from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest

from module_platform.events import dispatcher
from module_platform.manifest.models import Schedule


@pytest.fixture
def renamed(api, sales, customer):
    def rename(name: str) -> None:
        address = f"/api/data/customers/customer/{customer['id']}"
        assert api(sales, "PATCH", address, json={"name": name}).status_code == 200

    return rename


def deliveries(owner_conn) -> list[tuple]:
    rows = owner_conn.execute(
        "select d.listener, d.status, d.attempts, d.last_error, d.next_attempt_at > now() as later "
        "from platform.delivery d order by d.listener"
    ).fetchall()
    return [tuple(row.values()) for row in rows]


def test_each_listener_gets_the_event_once(api, sales, customer, renamed, work, owner_conn, caplog):
    visit = api(sales, "POST", "/api/data/visits/visit", json={"customer": customer["id"]}).json()
    renamed("Müller AG")
    assert deliveries(owner_conn) == [
        ("offers:handlers.on_customer_updated", "pending", 0, None, False),
        ("visits:handlers.on_customer_updated", "pending", 0, None, False),
    ]
    with caplog.at_level("INFO", logger="module.offers"):
        assert work() == 2
    assert f"customer {customer['id']} changed" in caplog.text
    assert deliveries(owner_conn) == [
        ("offers:handlers.on_customer_updated", "done", 1, None, False),
        ("visits:handlers.on_customer_updated", "done", 1, None, False),
    ]
    noted = api(sales, "GET", f"/api/data/visits/visit/{visit['id']}").json()
    assert noted["notes"] == "Heißt jetzt Müller AG, geändert von Anna"
    assert work() == 0


def test_a_failing_handler_is_retried_then_parked(renamed, runtime, owner_conn):
    renamed("Kaputt")
    pauses = runtime.settings.events.retry_seconds
    for attempt in range(1, len(pauses) + 1):
        while dispatcher.deliver_next(runtime):
            pass
        assert deliveries(owner_conn) == [
            ("offers:handlers.on_customer_updated", "done", 1, None, False),
            (
                "visits:handlers.on_customer_updated",
                "pending",
                attempt,
                "RuntimeError: the handler fails",
                True,
            ),
        ]
        waited = owner_conn.execute(
            "update platform.delivery set next_attempt_at = now() where status = 'pending' "
            "returning extract(epoch from next_attempt_at - now()) > 0"
        ).fetchall()
        assert len(waited) == 1
    assert dispatcher.deliver_next(runtime) is True
    assert deliveries(owner_conn)[1][1:3] == ("parked", len(pauses) + 1)
    assert dispatcher.deliver_next(runtime) is False


def test_what_a_failing_handler_wrote_is_undone(
    api, sales, customer, renamed, work, runtime, monkeypatch
):
    visit = api(sales, "POST", "/api/data/visits/visit", json={"customer": customer["id"]}).json()
    handler = runtime.registry.modules["visits"].listeners["handlers.on_customer_updated"]

    def writes_then_fails(ctx, event):
        handler(ctx, event)
        raise RuntimeError("after writing")

    monkeypatch.setitem(
        runtime.registry.modules["visits"].listeners,
        "handlers.on_customer_updated",
        writes_then_fails,
    )
    renamed("Müller AG")
    work()
    assert api(sales, "GET", f"/api/data/visits/visit/{visit['id']}").json()["notes"] is None


def test_a_handler_that_runs_too_long_counts_as_a_try(renamed, runtime, owner_conn, monkeypatch):
    def hangs(ctx, event):
        for _ in range(5):
            ctx._session.execute("select pg_sleep(0.1)")

    settings = runtime.settings
    limits = settings.events.model_copy(update={"handler_timeout_ms": 150})
    runtime.settings = settings.model_copy(update={"events": limits})
    monkeypatch.setitem(
        runtime.registry.modules["visits"].listeners, "handlers.on_customer_updated", hangs
    )
    renamed("Müller AG")
    while dispatcher.deliver_next(runtime):
        pass
    visits = deliveries(owner_conn)[1]
    assert visits[1:3] == ("pending", 1) and visits[4] is True
    assert "timeout" in visits[3]


def test_an_event_waits_for_a_module_that_is_unavailable(renamed, runtime, owner_conn, monkeypatch):
    monkeypatch.setitem(
        runtime.registry.modules["visits"].listeners, "handlers.on_customer_updated", None
    )
    monkeypatch.delitem(
        runtime.registry.modules["visits"].listeners, "handlers.on_customer_updated"
    )
    renamed("Müller AG")
    while dispatcher.deliver_next(runtime):
        pass
    assert deliveries(owner_conn)[1][1:] == (
        "pending",
        1,
        "LookupError: module `visits` is unavailable or has no "
        "`handlers.on_customer_updated` any more",
        True,
    )


def test_handlers_see_typed_values_cut_to_what_they_use(
    api, sales, customer, renamed, runtime, monkeypatch
):
    seen = {}
    for module in ("offers", "visits"):
        monkeypatch.setitem(
            runtime.registry.modules[module].listeners,
            "handlers.on_customer_updated",
            lambda ctx, event, module=module: seen.update({module: (event, ctx.person, ctx.actor)}),
        )
    monkeypatch.setitem(
        runtime.registry.modules["visits"].listeners,
        "handlers.on_confirmed",
        lambda ctx, event: seen.update(own=event),
    )
    renamed("Müller AG")
    visit = api(
        sales,
        "POST",
        "/api/data/visits/visit",
        json={"customer": customer["id"], "day": "2027-01-02"},
    )
    api(sales, "POST", "/api/actions/visits/confirm", json={"record_id": visit.json()["id"]})
    while dispatcher.deliver_next(runtime):
        pass
    event, person, actor = seen["visits"]
    assert (event["name"], event["module"], event["entity"]) == (
        "customers.customer.updated",
        "customers",
        "customer",
    )
    assert event["changes"] == {"name": {"before": "Müller GmbH", "after": "Müller AG"}}
    system = {"id", "created_at", "created_by", "updated_at", "updated_by", "owner"}
    assert set(event["record"]) == {"name", "email"} | system
    # offers uses only the customer's email: the rename reaches it without the name
    assert set(seen["offers"][0]["record"]) == {"email"} | system
    assert seen["offers"][0]["changes"] == {}
    assert (event["record"]["id"], event["record"]["name"]) == (customer["id"], "Müller AG")
    assert person is None
    assert actor == {"id": sales.id, "name": "Anna", "email": actor["email"]}
    own = seen["own"]
    assert (own["record"]["day"], own["record"]["people"], own["record"]["confirmed"]) == (
        date(2027, 1, 2),
        1,
        True,
    )
    assert own["record"]["owner"] == sales.id and own["changes"] == {}
    assert Decimal(1) == own["record"]["people"]


EXPIRING = "offers.expire_offers:day06:00"


def test_a_declared_schedule_runs_its_action_as_the_system(
    api, sales, offer, runtime, owner_conn, monkeypatch
):
    def planned() -> dict:
        return owner_conn.execute("select * from platform.schedule").fetchone()

    def make_due() -> None:
        owner_conn.execute("update platform.schedule set next_run_at = now() - interval '1 minute'")

    assert dispatcher.run_schedule(runtime) is False
    first = planned()
    assert (first["name"], first["last_run_at"]) == (EXPIRING, None)
    ahead = owner_conn.execute(
        "select extract(epoch from next_run_at - now()) as seconds, "
        "to_char(next_run_at at time zone 'Europe/Berlin', 'HH24:MI') as at from platform.schedule"
    ).fetchone()
    assert 0 < ahead["seconds"] <= 86400 and ahead["at"] == "06:00"
    owner_conn.execute(
        "update m_offers.offer set status = 'sent', valid_until = current_date - 2 where id = %s",
        (offer["id"],),
    )
    # due for three days while nothing ran: made up once, not three times
    owner_conn.execute("update platform.schedule set next_run_at = now() - interval '3 days'")
    assert dispatcher.run_schedule(runtime) is True
    assert dispatcher.run_schedule(runtime) is False
    expired = api(sales, "GET", f"/api/data/offers/offer/{offer['id']}").json()
    assert (expired["status"], expired["updated_by"]) == ("declined", sales.id)
    ran = planned()
    assert ran["last_run_at"] is not None and ran["last_error"] is None
    assert ran["next_run_at"] == first["next_run_at"]

    def fails(ctx, record, params):
        raise RuntimeError("the action fails")

    monkeypatch.setitem(runtime.registry.modules["offers"].actions, "expire_offers", fails)
    # due for three days while nothing ran: made up once, not three times
    owner_conn.execute("update platform.schedule set next_run_at = now() - interval '3 days'")
    assert dispatcher.run_schedule(runtime) is True
    assert dispatcher.run_schedule(runtime) is False
    assert planned()["last_error"] == "RuntimeError: the action fails"


def test_a_draft_runs_no_schedules(runtime, owner_conn, monkeypatch):
    draft = runtime.config.__class__(**{**runtime.config.__dict__, "slot_role": "draft"})
    monkeypatch.setattr(runtime, "config", draft)
    assert dispatcher.run_schedule(runtime) is False
    assert owner_conn.execute("select count(*) as n from platform.schedule").fetchone()["n"] == 0


BERLIN = ZoneInfo("Europe/Berlin")


@pytest.mark.parametrize(
    ("schedule", "now", "due"),
    [
        ({"every": "hour"}, "20T10:59:59", "20T11:00:00"),
        ({"every": "hour"}, "20T23:00:00", "21T00:00:00"),
        ({"every": "day", "at": "06:00"}, "20T05:59:00", "20T06:00:00"),
        ({"every": "day", "at": "06:00"}, "20T06:00:00", "21T06:00:00"),
        ({"every": "day", "at": "02:30"}, "24T12:00:00", "25T02:30:00"),
        ({"every": "week", "at": "07:15", "on": "mon"}, "20T12:00:00", "23T07:15:00"),
        ({"every": "week", "at": "07:15", "on": "fri"}, "20T07:00:00", "20T07:15:00"),
        ({"every": "week", "at": "07:15", "on": "fri"}, "20T07:15:00", "27T07:15:00"),
        ({"every": "week", "at": "07:15"}, "20T12:00:00", "23T07:15:00"),
        # 2026-11-20 is a Friday
        ({"every": "weekdays", "at": "06:00"}, "20T05:00:00", "20T06:00:00"),
        ({"every": "weekdays", "at": "06:00"}, "20T06:00:00", "23T06:00:00"),
        ({"every": "weekdays", "at": "06:00"}, "22T23:00:00", "23T06:00:00"),
        ({"every": "week", "at": "08:00", "on": ["tue", "thu"]}, "20T12:00:00", "24T08:00:00"),
        ({"every": "week", "at": "08:00", "on": ["tue", "thu"]}, "24T08:00:00", "26T08:00:00"),
        ({"every": "month", "at": "07:00", "on": "first_workday"}, "20T12:00:00", "D01T07:00:00"),
        ({"every": "month", "at": "07:00", "on": "last_workday"}, "20T12:00:00", "30T07:00:00"),
        ({"every": "month", "at": "07:00", "on": "last_workday"}, "30T07:00:00", "D31T07:00:00"),
        ({"every": "month", "at": "07:00", "on": 15}, "20T12:00:00", "D15T07:00:00"),
        ({"every": "month", "at": "07:00", "on": 20}, "20T06:00:00", "20T07:00:00"),
    ],
)
def test_when_a_schedule_is_due_next(schedule, now, due):
    moment = datetime.fromisoformat(f"2026-11-{now}").replace(tzinfo=BERLIN)
    found = dispatcher.next_run(Schedule(action="expire_offers", **schedule), moment)
    # `D` is a day of December
    day = f"2026-12-{due[1:]}" if due.startswith("D") else f"2026-11-{due}"
    assert found == datetime.fromisoformat(day).replace(tzinfo=BERLIN)


@pytest.mark.parametrize(
    ("slot_role", "marked", "status"),
    [
        ("live", None, "delivered"),
        ("draft", None, "held"),
        ("live", "draft", "held"),
        ("live", "live", "delivered"),
    ],
)
def test_mail_is_kept_and_never_leaves_a_draft(
    api, sales, customer, offer, runtime, owner_conn, monkeypatch, slot_role, marked, status
):
    if marked:
        owner_conn.execute(
            "insert into platform.setting (scope, key, value) "
            "values ('platform', 'slot_role', to_jsonb(%s::text))",
            (marked,),
        )
    monkeypatch.setattr(
        runtime,
        "config",
        runtime.config.__class__(**{**runtime.config.__dict__, "slot_role": slot_role}),
    )
    sent = api(sales, "POST", "/api/actions/offers/send_offer", json={"record_id": offer["id"]})
    assert sent.status_code == 200
    queued = owner_conn.execute("select status from platform.mail").fetchall()
    assert [mail["status"] for mail in queued] == ["queued"]
    assert dispatcher.send_mail(runtime) is True
    assert dispatcher.send_mail(runtime) is False
    (mail,) = owner_conn.execute("select status, sender, finished_at from platform.mail").fetchall()
    assert (mail["status"], mail["sender"]) == (status, "local" if status == "delivered" else None)
    assert mail["finished_at"] is not None
