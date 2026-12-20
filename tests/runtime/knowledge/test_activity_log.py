from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta

import psycopg
import pytest

from module_platform.activity.context import acting
from module_platform.activity.recorder import record
from module_platform.activity.types import TYPES
from module_platform.database.pool import transaction
from module_platform.settings import load_settings

LINE = "offers.offer_line"


def test_a_workflow_can_be_read_from_the_log_alone(ask, sales, mueller, log):
    ask(sales, "GET", f"/api/data/customers/customer/{mueller['id']}")
    offer = ask(sales, "POST", "/api/data/offers/offer", json={"customer": mueller["id"]})
    for position in ("Beratung", "Schulung", "Anfahrt"):
        line = {"offer": offer["id"], "description": position, "unit_price": "100"}
        ask(sales, "POST", "/api/data/offers/offer_line", json=line)
    ask(sales, "POST", "/api/actions/offers/send_offer", json={"record_id": offer["id"]})

    steps = [event for event in log() if not event["attrs"].get("reader")][1:]
    customer, sent = ("subject", "customers.customer", mueller["id"]), offer["id"]
    assert [(event["type"], event["objects"]) for event in steps] == [
        ("record.viewed", [list(customer)]),
        ("record.created", [["reference", *customer[1:]], ["subject", "offers.offer", sent]]),
        *[("record.created", [["parent", "offers.offer", sent], ["subject", LINE, line]])
          for line in (event["objects"][1][2] for event in steps[2:5])],
        ("record.updated", [["subject", "offers.offer", sent]]),
        ("record.viewed", [["subject", "offers.offer", sent]]),
        ("action.run", [["subject", "offers.offer", sent]]),
    ]  # fmt: skip
    assert {(e["person"], e["session"], e["source"], e["screen"]) for e in steps} == {
        (sales.id, "tab-1", "ui", "offers/offer")
    }
    assert [event["seq"] for event in steps] == sorted(event["seq"] for event in steps)
    requests = [event["request_id"] for event in steps]
    assert len(set(requests[:5])) == 5 and len(set(requests[5:])) == 1
    assert steps[5]["attrs"]["changes"]["status"] == {"before": "draft", "after": "sent"}
    assert steps[7]["attrs"] == {"action": "send_offer", "emits": "offers.offer.sent"}


def test_every_kind_of_step_is_written_down_with_what_it_was_about(
    ask, api, work, sales, boss, mueller, angebot, structure, log
):
    offer, customer = angebot["id"], mueller["id"]
    on_offer = [{"entity": "offers.offer", "id": offer}]
    ask(sales, "GET", "/api/data/offers/offer?sort=number&limit=10")
    ask(sales, "GET", "/api/data/customers/customer?q=Müller")
    ask(sales, "PATCH", f"/api/data/offers/offer/{offer}", json={"valid_until": "2026-12-31"})
    note = ask(sales, "POST", "/api/notes", json={"about": on_offer, "text": "Ruft Freitag an."})
    upload = {"file": ("Angebot.txt", b"Unser Angebot", "text/plain")}
    file = ask(sales, "POST", "/api/files", files=upload, data={"about": json.dumps(on_offer)})
    api(sales, "GET", f"/api/files/{file['id']}")
    ask(sales, "GET", "/api/graph/search?q=Angebot&kinds=document")
    ask(sales, "GET", "/api/graph/impact?id=entity:offers.offer")
    curated = {"curated": {"description": "Was wir anbieten"}}
    ask(boss, "PATCH", "/api/graph/nodes/entity:offers.offer", json=curated)
    planned = {"params": {"name": "Neu GmbH", "email": "neu@example.test"}}
    visit = ask(sales, "POST", "/api/actions/visits/plan_visit", json=planned)["result"]
    ask(sales, "DELETE", f"/api/data/visits/visit/{visit['id']}")
    ask(sales, "GET", f"/api/data/offers/offer/{offer}")
    api(sales, "PATCH", f"/api/data/offers/offer/{offer}", json={"valid_until": "morgen"})

    written = {event["type"]: event for event in log()}
    assert {kind: (e["module"], e["entity"], e["objects"]) for kind, e in written.items()} == {
        "record.created": ("visits", "visits.visit", [
            ["reference", "customers.customer", visit["customer"]],
            ["subject", "visits.visit", visit["id"]],
        ]),
        "list.viewed": ("offers", "offers.offer", []),
        "search": (None, None, []),
        "record.updated": ("offers", "offers.offer", [["subject", "offers.offer", offer]]),
        "note.added": (None, None, [
            ["result", "graph.node", note["id"]], ["subject", "offers.offer", offer],
        ]),
        "file.uploaded": (None, None, [
            ["result", "platform.file", file["id"]], ["subject", "offers.offer", offer],
        ]),
        "file.opened": (None, None, [["subject", "platform.file", file["id"]]]),
        "graph.asked": (None, None, [["subject", "graph.node", "entity:offers.offer"]]),
        "meaning.changed": (None, None, [["subject", "graph.node", "entity:offers.offer"]]),
        "record.viewed": ("offers", "offers.offer", [["subject", "offers.offer", offer]]),
        "action.run": ("visits", None, [
            ["result", "customers.customer", visit["customer"]],
            ["result", "visits.visit", visit["id"]],
        ]),
        "record.deleted": ("visits", "visits.visit", [["subject", "visits.visit", visit["id"]]]),
        "request.failed": ("offers", "offers.offer", [["subject", "offers.offer", offer]]),
    }  # fmt: skip
    assert written["search"]["attrs"] == {"q": "Angebot", "kinds": ["document"], "results": 1}
    assert written["list.viewed"]["attrs"]["sort"] == "number"
    assert (written["request.failed"]["status"], written["request.failed"]["attrs"]) == (
        "failed",
        {"http": 422, "code": "invalid", "field": "valid_until", "method": "PATCH",
         "message": "„Gültig bis“ ist kein Datum.",
         "route": "/api/data/{module}/{entity}/{record_id}"},
    )  # fmt: skip
    assert written["meaning.changed"]["attrs"]["after"] == curated["curated"]
    assert written["record.deleted"]["attrs"]["title"]
    assert customer != visit["customer"]


def test_the_browser_reports_its_own_steps(api, sales, angebot, log):
    earlier = datetime.now(UTC) - timedelta(minutes=5)
    steps = [
        {"type": "session.started", "time": earlier.isoformat()},
        {"type": "screen.opened", "module": "offers", "screen": "offer",
         "objects": [{"entity": "offers.offer", "id": angebot["id"]}]},
        {"type": "list.filtered", "module": "offers", "screen": "offers",
         "attrs": {"where": {"status": "sent"}}},
        {"type": "form.opened", "module": "offers", "screen": "offer"},
        {"type": "form.cancelled", "module": "offers", "screen": "offer"},
        {"type": "nav.clicked", "attrs": {"to": "customers/customers"}},
    ]  # fmt: skip
    answer = api(sales, "POST", "/api/activity", json={"session": "tab-7", "events": steps})
    assert answer.status_code == 204
    told = log(*(step["type"] for step in steps))[-len(steps) :]
    assert [(e["type"], e["session"], e["source"], e["screen"]) for e in told] == [
        ("session.started", "tab-7", "ui", None),
        ("screen.opened", "tab-7", "ui", "offers/offer"),
        ("list.filtered", "tab-7", "ui", "offers/offers"),
        ("form.opened", "tab-7", "ui", "offers/offer"),
        ("form.cancelled", "tab-7", "ui", "offers/offer"),
        ("nav.clicked", "tab-7", "ui", None),
    ]
    assert told[1]["objects"] == [["subject", "offers.offer", angebot["id"]]]
    assert told[2]["attrs"] == {"where": {"status": "sent"}}


def test_a_reported_step_keeps_its_time_unless_it_is_too_old(api, sales, owner_conn):
    recent = datetime.now(UTC).replace(microsecond=0) - timedelta(minutes=5)
    steps = [
        {"type": "screen.opened", "time": recent.isoformat()},
        {"type": "screen.opened", "time": "2001-01-01T00:00:00Z"},
    ]
    api(sales, "POST", "/api/activity", json={"events": steps})
    times = [
        row["time"] for row in owner_conn.execute("select time from activity.event order by seq")
    ]
    assert times[0] == recent
    assert datetime.now(UTC) - times[1] < timedelta(minutes=1)


@pytest.mark.parametrize(
    ("events", "message"),
    [
        ([{"type": "page.scrolled"}], "Den Schritt „page.scrolled“ kennt die Plattform nicht."),
        ([{"type": "record.created"}], "Den Schritt „record.created“ kennt die Plattform nicht."),
        (
            [{"type": "screen.opened"}] * (load_settings().activity.batch_max + 1),
            f"Mehr als {load_settings().activity.batch_max} Schritte auf einmal gehen nicht.",
        ),
    ],
)
def test_steps_the_browser_may_not_report_are_refused(api, sales, log, events, message):
    answer = api(sales, "POST", "/api/activity", json={"events": events})
    assert (answer.status_code, answer.json()["error"]["message"]) == (422, message)
    assert log("screen.opened", "record.created") == []


def test_the_browser_reports_exactly_the_types_marked_for_it():
    assert {name for name, kind in TYPES.items() if kind.client} == {
        "session.started", "screen.opened", "nav.clicked", "list.filtered", "form.opened",
        "form.cancelled",
    }  # fmt: skip


@pytest.mark.parametrize(
    ("who", "method", "path", "written"),
    [
        ("sales", "GET", "/api/data/offers/offer/{missing}", (404, "not_found")),
        ("bob", "POST", "/api/data/offers/offer", (403, "forbidden")),
        ("sales", "POST", "/api/actions/offers/send_offer", (422, "invalid")),
        (None, "GET", "/api/data/offers/offer", None),
    ],
)
def test_a_request_that_fails_is_written_down(request, api, log, who, method, path, written):
    signed = request.getfixturevalue(who) if who else None
    api(signed, method, path.format(missing="0197b6a2-0000-7000-8000-000000000000"), json={})
    failed = [(e["attrs"]["http"], e["attrs"]["code"], e["person"]) for e in log("request.failed")]
    assert failed == ([(*written, signed.id)] if written else [])


def test_an_admin_looking_as_someone_else_leaves_steps_under_their_own_name(
    api, passes, boss, sales, mueller, log
):
    as_anna = passes.view_as(boss, sales)
    api(as_anna, "GET", f"/api/data/customers/customer/{mueller['id']}")
    viewed = log("record.viewed")[-1]
    assert (viewed["person"], viewed["attrs"]["view_as"]) == (boss.id, sales.id)


@pytest.mark.parametrize("batched", [False, True])
def test_what_the_shell_reads_ahead_is_logged_but_not_shown_as_looked_at(
    api, sales, boss, mueller, log, batched
):
    read = f"/data/customers/customer/{mueller['id']}"
    ahead = {"X-Purpose": "prefetch"}

    def looked_at(quiet: bool) -> int:
        asked = {"type": "record.viewed", "quiet": quiet}
        return len(api(boss, "GET", "/api/admin/activity", params=asked).json())

    if batched:
        api(sales, "POST", "/api/batch", json={"requests": [{"path": read}]}, headers=ahead)
    else:
        api(sales, "GET", f"/api{read}", headers=ahead)
    assert [e["attrs"].get("ahead") for e in log("record.viewed")] == [True]
    assert (looked_at(quiet=False), looked_at(quiet=True)) == (0, 1)
    api(sales, "GET", f"/api{read}")
    assert [e["attrs"].get("ahead") for e in log("record.viewed")] == [True, None]
    assert (looked_at(quiet=False), looked_at(quiet=True)) == (1, 2)


@pytest.mark.parametrize("batched", [False, True])
def test_a_modules_own_route_is_never_read_ahead_and_that_is_no_failure(api, sales, log, batched):
    ahead = {"X-Purpose": "prefetch"}
    if batched:
        lines = api(sales, "POST", "/api/batch", json={"requests": [{"path": "/m/visits/mine"}]},
                    headers=ahead).text.splitlines()  # fmt: skip
        assert json.loads(lines[0])["status"] == 400
    else:
        assert api(sales, "GET", "/api/m/visits/mine", headers=ahead).status_code == 400
    assert log("request.failed") == []
    assert api(sales, "GET", "/api/m/visits/mine").status_code == 200


def test_steps_of_the_system_and_of_assistants_are_told_apart(as_, system, sales, records, log):
    with as_(system) as session:
        made = records(session, "customers.customer").create({"name": "Vom System"})
    with as_(sales) as session, acting("agent", session="chat-1"):
        records(session, "customers.customer").get(made["id"])
    with as_(sales) as session:
        records(session, "customers.customer").get(made["id"])
    assert [(e["type"], e["source"], e["person"], e["session"]) for e in log()] == [
        ("record.created", "system", None, None),
        ("record.viewed", "agent", sales.id, "chat-1"),
        ("record.viewed", "api", sales.id, None),
    ]


def test_an_unknown_type_is_a_mistake_in_our_code(as_, sales):
    with as_(sales) as session, pytest.raises(ValueError, match="not a type of step"):
        record(session, "coffee.made")


@pytest.mark.parametrize(
    "statement",
    [
        "insert into activity.event (type, person, source) values ('search', %(other)s, 'ui')",
        "update activity.event set type = 'search'",
        "delete from activity.event",
        "delete from activity.event_object",
    ],
)
def test_nobody_writes_in_anothers_name_or_changes_the_log(
    runtime_pool, sales, bob, mueller, log, statement
):
    before = log()
    refused = pytest.raises(psycopg.errors.InsufficientPrivilege)
    with refused, transaction(runtime_pool, bob.token) as conn:
        conn.execute(statement, {"other": sales.id})
    assert log() == before


def test_a_person_reads_only_their_own_steps(runtime_pool, api, sales, bob, boss, mueller):
    api(bob, "POST", "/api/activity", json={"events": [{"type": "screen.opened"}]})
    seen = {}
    for name, signed in (("bob", bob), ("sales", sales), ("boss", boss)):
        with transaction(runtime_pool, signed.token) as conn:
            rows = conn.execute("select distinct person::text from activity.event").fetchall()
            seen[name] = {row["person"] for row in rows}
    assert seen == {"bob": {bob.id}, "sales": {sales.id}, "boss": {bob.id, sales.id}}
