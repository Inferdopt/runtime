from __future__ import annotations

import threading
import time
from collections.abc import Callable
from datetime import date

from module_platform.data.records import Records
from module_platform.events import dispatcher

# as many as the runtime's pool holds connections, so that all of them write at once
WRITERS = 10


def at_once(step: Callable[[], object], times: int = WRITERS) -> list[object]:
    started, outcomes = threading.Barrier(times), []

    def run() -> None:
        started.wait(10)
        try:
            outcomes.append(step())
        except Exception as error:
            outcomes.append(error)

    threads = [threading.Thread(target=run) for _ in range(times)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(60)
    return outcomes


def test_people_creating_at_once_get_one_running_number_each(runtime, sales, customer):
    offers = runtime.setup.schema.entity("offers.offer")

    def create() -> str:
        with runtime.session(sales.token) as session:
            made = Records(session, offers).create({"customer": customer["id"]})
            time.sleep(0.05)
            return made["number"]

    numbers = at_once(create)
    year = date.today().year
    assert sorted(numbers) == [f"AN-{year}-{n:04}" for n in range(1, WRITERS + 1)]


def test_two_job_processes_deliver_each_event_once(runtime, api, sales, customer, monkeypatch):
    heard: list[str] = []

    def slow(ctx, event):
        heard.append(event["id"])
        time.sleep(0.02)

    offers = runtime.registry.modules["offers"].listeners
    monkeypatch.setitem(offers, "handlers.on_customer_updated", slow)
    for n in range(12):
        address = f"/api/data/customers/customer/{customer['id']}"
        assert api(sales, "PATCH", address, json={"name": f"Müller {n}"}).status_code == 200

    def drain() -> int:
        rounds = 0
        while dispatcher.deliver_next(runtime):
            rounds += 1
        return rounds

    rounds = at_once(drain, times=2)
    assert sum(rounds) == 24
    assert len(heard) == len(set(heard)) == 12


def test_two_job_processes_run_a_due_schedule_once(runtime, owner_conn, monkeypatch):
    ran: list[float] = []

    def expire(ctx, record, params):
        ran.append(time.monotonic())
        time.sleep(0.3)

    monkeypatch.setitem(runtime.registry.modules["offers"].actions, "expire_offers", expire)
    assert dispatcher.run_schedule(runtime) is False
    owner_conn.execute("update platform.schedule set next_run_at = now() - interval '1 minute'")
    assert sorted(at_once(lambda: dispatcher.run_schedule(runtime), times=4)) == [
        False,
        False,
        False,
        True,
    ]
    assert len(ran) == 1
