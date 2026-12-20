from __future__ import annotations

import json
import re
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from foundation_support import Signed, changed, picture

from module_platform.activity import timeline
from module_platform.activity.ocel import ATTRIBUTES, export_ocel
from module_platform.activity.types import TYPES
from module_platform.data.schema import Schema
from module_platform.data.session import Session, Wire
from module_platform.database.pool import transaction
from module_platform.events import outbox
from module_platform.settings import load_settings


def texts(entries):
    return [entry["text"] for entry in entries]


@pytest.fixture
def sent(ask, work, sales, angebot):
    offer, on_offer = angebot["id"], [{"entity": "offers.offer", "id": angebot["id"]}]
    line = {"offer": offer, "description": "Beratung", "quantity": 2, "unit_price": "100"}
    ask(sales, "POST", "/api/data/offers/offer_line", json=line)
    extra = ask(
        sales, "POST", "/api/data/offers/offer_line", json=line | {"description": "Anfahrt"}
    )
    changed = {"valid_until": "2026-12-31", "notes": "Rabatt besprochen", "margin": "12.5"}
    ask(sales, "PATCH", f"/api/data/offers/offer/{offer}", json=changed)
    ask(sales, "PATCH", f"/api/data/offers/offer/{offer}", json={"valid_until": None})
    ask(sales, "DELETE", f"/api/data/offers/offer_line/{extra['id']}")
    ask(sales, "POST", "/api/actions/offers/send_offer", json={"record_id": offer})
    work()
    ask(sales, "POST", "/api/notes", json={"about": on_offer, "text": "Ruft Freitag an."})
    upload = {"file": ("Zeichnung.png", picture(), "image/png")}
    ask(sales, "POST", "/api/files", files=upload, data={"about": json.dumps(on_offer)})
    return angebot


def test_a_records_story_reads_as_sentences(ask, sales, sent):
    story = ask(sales, "GET", f"/api/records/offers/offer/{sent['id']}/timeline")
    sent_at = datetime.fromisoformat(story[3]["time"]).astimezone(ZoneInfo("Europe/Berlin"))
    assert texts(story) == [
        "Anna hat die Datei „Zeichnung.png“ hochgeladen",
        "Anna hat eine Notiz geschrieben: „Ruft Freitag an.“",
        "Anna hat „Angebot senden“ ausgeführt",
        "Anna hat „Status“ von Entwurf auf Gesendet gestellt und „Gesendet am“ auf "
        f"{sent_at:%d.%m.%Y %H:%M} gesetzt",
        "Die E-Mail „Angebot AN-2026-0001“ wurde an info@mueller.example gesendet",
        "Anna hat Position „Anfahrt“ gelöscht",
        "Anna hat „Gültig bis“ geleert",
        "Anna hat „Gültig bis“ auf 31.12.2026 gesetzt und „Notizen“ geändert",
        "Anna hat Position „Anfahrt“ angelegt",
        "Anna hat Position „Beratung“ angelegt",
        "Anna hat Angebot „AN-2026-0001“ angelegt",
    ]
    assert story[0].keys() == {"id", "time", "type", "person", "text"}
    assert story[0]["person"] == {"id": sales.id, "name": "Anna"}
    assert [entry["time"] for entry in story] == sorted((e["time"] for e in story), reverse=True)


@pytest.fixture
def busy(ask, api, boss, sales, structure, mueller, angebot):
    offer = angebot["id"]
    for tab in ("tab-1", "tab-1"):
        steps = [{"type": "session.started"}]
        api(sales, "POST", "/api/activity", json={"session": tab, "events": steps})
    opened = [
        {"type": "screen.opened", "module": "offers", "screen": "pipeline"},
        {"type": "screen.opened", "module": "offers", "screen": "offer",
         "objects": [{"entity": "offers.offer", "id": offer}]},
        {"type": "list.filtered", "module": "offers", "screen": "offers"},
        {"type": "nav.clicked", "attrs": {"target": "home"}},
        {"type": "form.opened", "module": "offers", "attrs": {"form": "create"}},
    ]  # fmt: skip
    api(sales, "POST", "/api/activity", json={"session": "tab-1", "events": opened})
    ask(sales, "GET", "/api/data/offers/offer")
    where = json.dumps(
        {"status": "draft", "valid_until": {"null": True}, "customer": mueller["id"]}
    )
    ask(sales, "GET", "/api/data/offers/offer", params={"where": where})
    ask(sales, "GET", "/api/data/offers/offer_line", params={"where": json.dumps({"offer": offer})})
    ask(sales, "GET", "/api/data/customers/customer", params={"q": "Müller"})
    ask(sales, "GET", "/api/graph/search", params={"q": "Müller"})
    ask(sales, "GET", f"/api/data/offers/offer/{offer}")
    told = {"record_id": offer, "params": {"message": "Bitte bis Freitag."}}
    ask(sales, "POST", "/api/actions/offers/send_offer", json=told)
    customer = f"record:customers.customer:{mueller['id']}"
    for tool, asked in (
        ("describe", {"id": customer}),
        ("neighbours", {"id": "entity:offers.offer"}),
        ("path", {"from": "module:offers", "to": "module:customers"}),
        ("impact", {"id": "field:offers.offer.status"}),
        ("map", {}),
    ):
        ask(boss, "GET", f"/api/graph/{tool}", params=asked)
    meaning = {"curated": {"description": "Was wir anbieten"}}
    ask(boss, "PATCH", "/api/graph/nodes/entity:offers.offer", json=meaning)
    api(sales, "PATCH", f"/api/data/offers/offer/{offer}", json={"valid_until": "morgen"})


def test_the_log_reads_like_what_people_did(ask, boss, busy):
    told = texts(ask(boss, "GET", "/api/admin/activity"))[::-1]
    assert told == [
        "Anna hat Kunde „Müller GmbH“ angelegt",
        "Anna hat Angebot „AN-2026-0001“ angelegt",
        "Anna hat die Plattform geöffnet",
        "Anna hat „Pipeline“ geöffnet",
        "Anna hat Angebote gefiltert: Kunde Müller GmbH, Status Entwurf, Gültig bis leer "
        "(1 Treffer)",
        "Anna hat in „Kunden“ nach „Müller“ gesucht (1 Treffer)",
        "Anna hat nach „Müller“ gesucht (1 Treffer)",
        "Anna hat Angebot „AN-2026-0001“ angesehen",
        "Anna hat bei Angebot „AN-2026-0001“ „Status“ von Entwurf auf Gesendet gestellt und "
        f"„Gesendet am“ auf {told[8].rpartition(' auf ')[2]}",
        "Anna hat bei Angebot „AN-2026-0001“ „Angebot senden“ ausgeführt "
        "(Nachricht: Bitte bis Freitag.)",
        "Eric hat Kunde „Müller GmbH“ angesehen",
        "Eric hat die Beschreibung von „Angebote“ geändert",
        "Bei Anna hat etwas nicht geklappt: „Gültig bis“ ist kein Datum.",
    ]


def test_what_happened_on_the_way_is_kept_and_shown_when_asked(ask, boss, busy):
    everything = texts(ask(boss, "GET", "/api/admin/activity?quiet=true"))
    aside = set(everything) - set(texts(ask(boss, "GET", "/api/admin/activity")))
    assert aside == {
        "Anna hat „Angebot“ geöffnet",
        "Anna hat eine Liste gefiltert",
        "Anna hat weitergeklickt",
        "Anna hat ein Formular geöffnet",
        "Anna hat Angebote angesehen (1 Eintrag)",
        "Anna hat Positionen gefiltert: Angebot AN-2026-0001 (0 Treffer)",
        "Anna hat Kunde „Müller GmbH“ angesehen",
        "Eric hat nachgesehen, was über „Müller GmbH“ bekannt ist",
        "Eric hat nachgesehen, was mit „Angebote“ zusammenhängt",
        "Eric hat nachgesehen, wie „Angebote“ und „Kunden“ zusammenhängen",
        "Eric hat nachgesehen, was sich mit „Status“ ändern würde",
        "Eric hat die Übersicht der Module angesehen",
    }
    identifier = re.compile(r"[a-z]+[._][a-z]+|\(describe|map|path|impact|neighbours\)")
    assert not [text for text in everything if identifier.search(text.split(" nicht geklappt")[0])]


def test_a_session_starts_once_per_sign_in(api, passes, sales, log):
    first, second = (
        Signed(passes.sign(person=sales.id, session=sign_in), sales.id)
        for sign_in in ("montag", "dienstag")
    )
    for who, tab in ((first, "tab-1"), (first, "tab-2"), (second, "tab-3"), (first, "tab-4")):
        started = {"session": tab, "events": [{"type": "session.started"}]}
        assert api(who, "POST", "/api/activity", json=started).status_code == 204
    assert [(e["session"], e["attrs"]["sign_in"]) for e in log("session.started")] == [
        ("tab-1", "montag"),
        ("tab-3", "dienstag"),
    ]


def test_every_type_has_a_sentence_that_can_be_filled():
    names = {"person", "record", "at", "changes", "action", "given", "note", "file", "entities",
             "within", "filter", "count", "hits", "screen", "asked", "node", "q", "message",
             "subject", "to", "fact", "job", "said"}  # fmt: skip
    for kind in TYPES.values():
        assert kind.sentence.format_map(dict.fromkeys(names, "x"))


def test_the_story_of_a_customer_names_what_refers_to_it(ask, sales, mueller, sent):
    story = ask(sales, "GET", f"/api/records/customers/customer/{mueller['id']}/timeline")
    assert texts(story) == [
        "Anna hat Angebot „AN-2026-0001“ angelegt",
        "Anna hat Kunde „Müller GmbH“ angelegt",
    ]


def test_hidden_fields_and_records_stay_out_of_the_story(
    ask, api, passes, grant, sales, mueller, sent
):
    grant("Lager", "customers.customer", read="all")
    grant("Einkauf", "customers.customer", read="all")
    grant("Einkauf", "offers.offer", read="all", hidden=("margin",))
    lager, einkauf = (passes.person(name, positions=(name,)) for name in ("Lager", "Einkauf"))

    offer_story = f"/api/records/offers/offer/{sent['id']}/timeline"
    assert api(lager, "GET", offer_story).status_code == 404
    seen = texts(ask(einkauf, "GET", offer_story))
    assert "Anna hat „Gültig bis“ auf 31.12.2026 gesetzt und „Notizen“ geändert" in seen
    assert not [text for text in seen if "Marge" in text or "@" in text]
    assert "Die E-Mail „Angebot AN-2026-0001“ wurde gesendet" in seen
    assert len(seen) == len(texts(ask(sales, "GET", offer_story)))
    customer_story = f"/api/records/customers/customer/{mueller['id']}/timeline"
    assert texts(ask(lager, "GET", customer_story)) == ["Anna hat Kunde „Müller GmbH“ angelegt"]


# What happened lately (the platform's chat reads it for a person): every entry checked like a
# timeline's, a step about no record only for who sees its module, the system's runs for nobody.
def test_what_happened_lately_is_what_the_person_may_see(ask, passes, grant, sales, mueller, sent):
    ask(sales, "POST", "/api/actions/offers/expire_offers", json={"params": {}})
    grant("Lager", "customers.customer", read="all")
    lager = passes.person("Lager", positions=("Lager",))

    for_sales = ask(sales, "GET", "/api/activity/recent")
    for_lager = texts(ask(lager, "GET", "/api/activity/recent"))

    assert for_sales[0]["text"] == "Anna hat „Abgelaufene Angebote schließen“ ausgeführt"
    assert for_sales[0]["about"] is None
    assert {
        "entity": "offers.offer", "id": sent["id"], "title": "AN-2026-0001"
    } in [entry["about"] for entry in for_sales]  # fmt: skip
    assert "Anna hat eine Notiz geschrieben: „Ruft Freitag an.“" in texts(for_sales)
    assert for_lager == ["Anna hat Kunde „Müller GmbH“ angelegt"]
    assert len(ask(sales, "GET", "/api/activity/recent", params={"limit": 2})) == 2


def test_what_a_module_announces_shows_once(ask, as_, sales, sent):
    with as_(sales) as session:
        outbox.emit(session, "offers", "offer", "accepted", {"id": sent["id"]})
    announced = [
        entry["text"]
        for entry in ask(sales, "GET", f"/api/records/offers/offer/{sent['id']}/timeline")
        if entry["type"] == "event.announced"
    ]
    assert announced == ["Für Angebot „AN-2026-0001“ wurde „accepted“ gemeldet"]


def test_a_declared_label_names_what_was_announced(
    as_, setup, runtime_pool, sales, records, fixture_manifests, offer
):
    facts = [{"name": "offer.sent", "label": "Angebot gesendet"},
             {"name": "offer.accepted", "label": "Angebot angenommen"}]  # fmt: skip
    labelled = Schema(changed(fixture_manifests, [("offers", "events.emits", facts)]))
    with as_(sales) as session:
        outbox.emit(session, "offers", "offer", "accepted", {"id": offer["id"]})
    with transaction(runtime_pool, sales.token) as conn:
        session = Session(replace(setup, schema=labelled), Wire(conn, sales.token), sales.token)
        story = timeline.timeline(session, labelled.entity("offers.offer"), offer["id"])
    assert texts(story)[0] == "Für Angebot „AN-2026-0001“ wurde „Angebot angenommen“ gemeldet"


def test_a_field_no_screen_shows_is_kept_but_not_told(ask, sales, boss, angebot, log):
    offer = f"/api/data/offers/offer/{angebot['id']}"
    ask(sales, "PATCH", offer, json={"margin": "12.5"})
    ask(sales, "PATCH", offer, json={"margin": "15", "valid_until": "2026-12-31"})
    kept = [event["attrs"]["changes"] for event in log("record.updated")]
    assert [sorted(changes) for changes in kept] == [["margin"], ["margin", "valid_until"]]
    assert kept[0]["margin"] == {"before": None, "after": "12.50"}
    told = "Anna hat „Gültig bis“ auf 31.12.2026 gesetzt"
    story = texts(ask(sales, "GET", f"/api/records/offers/offer/{angebot['id']}/timeline"))
    assert story == [told, "Anna hat Angebot „AN-2026-0001“ angelegt"]
    updates = texts(ask(boss, "GET", "/api/admin/activity?type=record.updated"))
    assert updates == [told.replace("hat", "hat bei Angebot „AN-2026-0001“")]


@pytest.mark.parametrize(
    ("filters", "expected"),
    [
        ("type=action.run", ["Anna hat bei Angebot „AN-2026-0001“ „Angebot senden“ ausgeführt"]),
        ("type=record.created&module=customers", ["Anna hat Kunde „Müller GmbH“ angelegt"]),
        ("type=file.uploaded", ["Anna hat die Datei „Zeichnung.png“ hochgeladen"]),
        ("person=00000000-0000-7000-8000-000000000000", []),
    ],
)
def test_admins_read_the_whole_log_with_filters(ask, boss, sent, filters, expected):
    assert texts(ask(boss, "GET", f"/api/admin/activity?{filters}")) == expected


def test_the_admins_log_names_every_object(ask, boss, sales, mueller, sent):
    created = ask(boss, "GET", "/api/admin/activity?type=record.created&module=offers")[-1]
    assert created | {"id": "", "time": ""} == {
        "id": "",
        "time": "",
        "type": "record.created",
        "person": {"id": sales.id, "name": "Anna"},
        "module": "offers",
        "screen": "offers/offer",
        "source": "ui",
        "status": "ok",
        "text": "Anna hat Angebot „AN-2026-0001“ angelegt",
        "objects": [
            {"entity": "offers.offer", "id": sent["id"], "role": "subject",
             "title": "AN-2026-0001"},
            {"entity": "customers.customer", "id": mueller["id"], "role": "reference",
             "title": "Müller GmbH"},
        ],
    }  # fmt: skip


def test_pages_of_the_log_follow_each_other_without_gaps(ask, boss, sent, log):
    everything = len(log())
    pages, before = [], ""
    while page := ask(boss, "GET", f"/api/admin/activity?quiet=true&limit=4{before}"):
        pages.append(page)
        before = f"&before={page[-1]['id']}"
    ids = [entry["id"] for page in pages for entry in page]
    # reading the log is a step itself, so later pages may hold a few more than there were
    assert len(ids) == len(set(ids)) and len(ids) >= everything


@pytest.mark.parametrize(
    "path", ["/api/admin/activity", "/api/admin/activity/ocel?since=2026-01-01&until=2027-01-01"]
)
def test_the_log_is_for_admins(api, sales, path):
    assert api(sales, "GET", path).status_code == 403


def test_the_log_exports_as_ocel(runtime_pool, boss, sales, mueller, sent):
    now = datetime.now(UTC)
    with transaction(runtime_pool, boss.token) as conn:
        ocel = export_ocel(conn, now - timedelta(hours=1), now + timedelta(hours=1))
    assert ocel.keys() == {"eventTypes", "objectTypes", "events", "objects"}
    declared = [{"name": name, "type": kind} for name, kind in ATTRIBUTES.items()]
    assert {"name": "record.created", "attributes": declared} in ocel["eventTypes"]
    assert {"name": "offers.offer", "attributes": []} in ocel["objectTypes"]
    objects = {thing["id"]: thing for thing in ocel["objects"]}
    types = {kind["name"] for kind in ocel["objectTypes"]}
    assert {thing["type"] for thing in objects.values()} == types
    for event in ocel["events"]:
        assert datetime.fromisoformat(event["time"]).tzinfo
        assert {attribute["name"] for attribute in event["attributes"]} <= ATTRIBUTES.keys()
        assert {related["objectId"] for related in event["relationships"]} <= objects.keys()
    offer = f"offers.offer:{sent['id']}"
    created = next(
        event for event in ocel["events"]
        if event["type"] == "record.created"
        and {"objectId": offer, "qualifier": "subject"} in event["relationships"]
    )  # fmt: skip
    assert created["relationships"] == [
        {"objectId": offer, "qualifier": "subject"},
        {"objectId": f"customers.customer:{mueller['id']}", "qualifier": "reference"},
        {"objectId": f"platform.person:{sales.id}", "qualifier": "actor"},
    ]
    assert {"objectId": f"customers.customer:{mueller['id']}", "qualifier": "reference"} in objects[
        offer
    ]["relationships"]
    line = next(thing for thing in objects.values() if thing["type"] == "offers.offer_line")
    assert line["relationships"] == [{"objectId": offer, "qualifier": "parent"}]
    assert [e["id"] for e in ocel["events"]] == [
        e["id"] for e in sorted(ocel["events"], key=lambda e: e["time"])
    ]
    with transaction(runtime_pool, sales.token) as conn:
        own = export_ocel(conn, now - timedelta(hours=1), now + timedelta(hours=1))
    assert len(own["events"]) == len(ocel["events"]) and load_settings().activity.admin_limit
