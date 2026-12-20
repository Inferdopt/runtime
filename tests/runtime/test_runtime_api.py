from __future__ import annotations

import json
from uuid import uuid4

import pytest
from fastapi import APIRouter

from module_platform.manifest.loading import load_modules
from module_platform.manifest.models import FieldSpec
from module_platform.runtime import app as app_module
from module_platform.runtime import meta as meta_module
from module_platform.runtime.http import Signed, reply
from module_platform.runtime.meta import list_screen


def test_meta_shows_what_the_person_may_see(api, sales):
    meta = api(sales, "GET", "/api/meta").json()
    assert meta["organization"] == {"slug": meta["organization"]["slug"], "name": "Sandbox GmbH"}
    assert meta["me"] == {
        "id": sales.id,
        "name": "Anna",
        "email": meta["me"]["email"],
        "admin": False,
        "positions": ["Vertrieb"],
        "view_as": None,
    }
    assert meta["slot"] == {"name": "a", "role": "live", "package": "3f9a17c2"}
    assert meta["navigation"] == [
        {
            "group": "Vertrieb",
            "items": [
                {"module": "customers", "screen": "customers", "label": "Kunden"},
                {"module": "offers", "screen": "overview", "label": "Übersicht"},
                {"module": "offers", "screen": "offers", "label": "Angebote"},
                {"module": "offers", "screen": "pipeline", "label": "Pipeline"},
            ],
        }
    ]
    assert "visits" in meta["modules"]
    offers = meta["modules"]["offers"]
    assert {k: offers[k] for k in ("title", "version", "state")} == {
        "title": "Angebote",
        "version": "1.0.0",
        "state": "ok",
    }
    offer = offers["entities"]["offer"]
    assert {k: v for k, v in offer.items() if k != "fields"} == {
        "label": {"one": "Angebot", "many": "Angebote"},
        "parent": None,
        "list_screen": "offers",
        "record_screen": "offer",
        "titled_by": ["number"],
        "can": {"read": True, "create": True, "update": True},
    }
    assert offer["fields"]["number"] == {
        "type": "text",
        "label": "Nummer",
        "required": True,
        "readonly": True,
    }
    assert offer["fields"]["customer"] == {
        "type": "ref",
        "label": "Kunde",
        "required": True,
        "to": "customers.customer",
    }
    assert offer["fields"]["status"]["default"] == "draft"
    assert offer["fields"]["status"]["options"][0] == {"value": "draft", "label": "Entwurf"}
    assert offer["fields"]["total"] == {"type": "money", "label": "Summe", "readonly": True}
    line = offers["entities"]["offer_line"]
    assert (line["parent"], line["list_screen"], line["record_screen"]) == ("offer", None, None)
    assert line["fields"]["offer"] == {
        "type": "ref",
        "label": "Angebot",
        "required": True,
        "to": "offers.offer",
    }
    assert offers["actions"]["send_offer"] == {
        "label": "Angebot senden",
        "entity": "offer",
        "confirm": "Das Angebot wird per E-Mail an den Kunden gesendet.",
        "set": {"status": "sent"},
        "params": {"message": {"type": "longtext", "label": "Nachricht"}},
    }
    assert offers["screens"]["offers"] == {
        "kind": "list",
        "entity": "offer",
        "title": "Angebote",
        "columns": ["number", "customer", "status", "total", "valid_until"],
        "search": ["number"],
        "filters": ["status", "customer"],
        "sort": "-created_at",
        "where": {},
        "empty": None,
        "totals": [],
        "card": None,
        "group_by": None,
        "side": False,
    }
    assert offer["fields"]["sent_at"] == {
        "type": "datetime",
        "label": "Gesendet am",
        "readonly": True,
    }


def test_meta_tells_the_picker_which_records_a_reference_offers():
    offered = FieldSpec(type="ref", to="product", where={"active": True})
    assert meta_module._field("offers", "article", offered)["where"] == {"active": True}
    assert "where" not in meta_module._field("offers", "article", FieldSpec(type="ref", to="x"))


def test_a_modules_preview_holds_its_manifest_and_the_workshops_examples(api, sales, package):
    examples = package / "modules/visits/examples.json"
    bare = api(sales, "GET", "/api/preview/visits").json()
    examples.write_text(json.dumps({"visit": [{"note": "Erstbesuch"}]}), encoding="utf-8")
    try:
        given = api(sales, "GET", "/api/preview/visits").json()
    finally:
        examples.unlink()

    assert (bare["manifest"]["module"], bare["examples"]) == ("visits", {})
    assert given["examples"] == {"visit": [{"note": "Erstbesuch"}]}
    assert api(sales, "GET", "/api/preview/nothing").status_code == 404


def test_meta_names_the_organization_as_its_profile_does(api, sales, owner_conn):
    assert api(sales, "GET", "/api/meta").json()["organization"]["name"] == "Sandbox GmbH"
    owner_conn.execute(
        "insert into platform.setting (scope, key, value) "
        "values ('organization', 'name', '\"Sandkasten AG\"')"
    )
    assert api(sales, "GET", "/api/meta").json()["organization"]["name"] == "Sandkasten AG"


def test_meta_derives_missing_screens(api, sales):
    visits = api(sales, "GET", "/api/meta").json()["modules"]["visits"]
    assert visits["entities"]["visit"]["record_screen"] == "visit_record"
    assert visits["screens"]["visit_record"] == {
        "kind": "record",
        "entity": "visit",
        "title": "Besuch",
        "sections": [
            {
                "title": "Besuch",
                "fields": [
                    "customer",
                    "day",
                    "host",
                    "code",
                    "confirmed",
                    "people",
                    "report",
                    "notes",
                    "photo",
                ],
                "children": None,
                "columns": [],
                "component": None,
                "photos": False,
                "check": None,
            }
        ],
        "header": None,
        "related": [],
        "others": True,
    }
    assert visits["screens"]["visits"]["title"] == "Besuche"
    customers = api(sales, "GET", "/api/meta").json()["modules"]["customers"]
    assert list(customers["screens"]) == ["customers", "customer"]


def test_meta_shows_every_module_and_leaves_out_what_is_hidden(api, passes, grant):
    grant("Prüfung", "offers.offer", read="all", hidden=("total", "status", "margin"))
    auditor = passes.person("Gerd", positions=("Prüfung",))
    meta = api(auditor, "GET", "/api/meta").json()
    assert list(meta["modules"]) == ["customers", "offers", "visits"]
    customer = meta["modules"]["customers"]["entities"]["customer"]
    assert customer["can"] == {"read": False, "create": False, "update": False}
    assert "email" in customer["fields"]
    offers = meta["modules"]["offers"]
    assert offers["entities"]["offer"]["can"] == {"read": True, "create": False, "update": False}
    assert not {"total", "status", "margin"} & set(offers["entities"]["offer"]["fields"])
    assert offers["screens"]["offers"]["columns"] == ["number", "customer", "valid_until"]
    assert offers["screens"]["offers"]["filters"] == ["customer"]
    assert set(offers["screens"]) == {"offers", "offer", "overview"}
    assert offers["screens"]["offer"]["sections"][0]["fields"] == [
        "number",
        "customer",
        "valid_until",
    ]
    overview = offers["screens"]["overview"]
    assert ([tile["label"] for tile in overview["tiles"]], overview["lists"]) == (
        ["Diesen Monat gesendet"],
        [],
    )
    # the customers' list reads nothing Gerd may read: it is not offered (it still opens)
    navigation = [
        (item["module"], item["screen"]) for group in meta["navigation"] for item in group["items"]
    ]
    assert navigation == [("offers", "overview"), ("offers", "offers")]
    assert meta["modules"]["customers"]["unlisted"] is True
    assert "customers" in meta["modules"]["customers"]["screens"]


def test_meta_while_viewing_as_someone(api, passes, sales):
    admin = passes.admin("Ida")
    me = api(passes.view_as(admin, sales), "GET", "/api/meta").json()["me"]
    assert (me["name"], me["admin"], me["view_as"]) == ("Anna", False, admin.id)
    assert api(admin, "GET", "/api/meta").json()["me"]["admin"] is True


def test_records_over_http(api, sales, customer, offer):
    listed = api(
        sales,
        "GET",
        "/api/data/customers/customer",
        params={"where": json.dumps({"city": "Köln"}), "q": "müller", "sort": "name", "limit": 5},
    )
    assert listed.status_code == 200
    assert [item["name"] for item in listed.json()["items"]] == ["Müller GmbH"]
    assert listed.json()["total"] == 1
    address = f"/api/data/customers/customer/{customer['id']}"
    changed = api(sales, "PATCH", address, json={"phone": "0221 123456"}).json()
    assert (changed["phone"], changed["_refs"]["updated_by"]["title"]) == ("0221 123456", "Anna")
    counted = api(
        sales,
        "POST",
        "/api/data/offers/offer/aggregate",
        json={"metrics": [{"op": "count"}, {"op": "sum", "field": "total"}], "group_by": "status"},
    )
    assert counted.json() == {
        "rows": [{"group": "draft", "count": 1, "sum_total": "0.00", "title": "Entwurf"}]
    }
    related = api(sales, "GET", f"/api/records/customers/customer/{customer['id']}/related").json()
    assert [(g["module"], g["entity"], g["via"], g["label"], g["total"]) for g in related] == [
        ("offers", "offer", "customer", "Angebote", 1),
        ("visits", "visit", "customer", "Besuche", 0),
    ]
    assert related[0]["items"][0]["number"] == offer["number"]
    in_use = api(sales, "DELETE", address)
    assert (in_use.status_code, in_use.json()["error"]["code"]) == (409, "in_use")
    assert api(sales, "DELETE", f"/api/data/offers/offer/{offer['id']}").status_code == 204
    assert api(sales, "DELETE", address).status_code == 204
    assert api(sales, "GET", address).status_code == 404


@pytest.mark.parametrize(
    ("method", "path", "body", "status", "error"),
    [
        ("POST", "/api/data/customers/customer", {"email": "a@b.example"}, 422,
         {"code": "invalid", "message": "Füll „Name“ aus.", "field": "name"}),
        ("POST", "/api/data/customers/customer", ["name"], 422,
         {"code": "invalid", "message": "Die Anfrage ist unvollständig oder falsch aufgebaut."}),
        ("GET", "/api/data/customers/customer?where=%7Bkaputt", None, 422,
         {"code": "invalid", "message": "„where“ ist nicht richtig aufgebaut."}),
        ("GET", "/api/data/customers/customer?limit=viele", None, 422,
         {"code": "invalid", "message": "Die Anfrage ist unvollständig oder falsch aufgebaut."}),
        ("GET", "/api/data/customers/supplier", None, 404,
         {"code": "not_found", "message": "Diesen Bereich gibt es nicht."}),
        ("GET", "/api/data/warehouse/item", None, 404,
         {"code": "not_found", "message": "Diesen Bereich gibt es nicht."}),
        ("GET", f"/api/data/customers/customer/{uuid4()}", None, 404,
         {"code": "not_found",
          "message": "Das gibt es nicht (mehr) oder du darfst es nicht sehen."}),
        ("POST", "/api/actions/offers/shred", {}, 404,
         {"code": "not_found",
          "message": "Das lässt sich hier nicht tun: Diese Aktion gibt es nicht."}),
        ("POST", "/api/actions/offers/send_offer", {"params": {}}, 422,
         {"code": "invalid", "message": "Es fehlt der Eintrag, um den es geht."}),
        ("POST", "/api/actions/visits/plan_visit", {"params": {"name": "A", "email": "x"}}, 422,
         {"code": "invalid", "message": "„E-Mail“ sieht nicht wie eine E-Mail-Adresse aus.",
          "field": "email"}),
        ("POST", "/api/actions/visits/plan_visit", {"params": {}}, 422,
         {"code": "invalid", "message": "Füll „Kunde“ aus.", "field": "name"}),
        ("POST", "/api/actions/visits/plan_visit", {"params": {"name": "A", "colour": "rot"}}, 422,
         {"code": "invalid", "message": "Die Angabe „colour“ gibt es hier nicht.",
          "field": "colour"}),
        ("GET", "/api/nothing/here", None, 404,
         {"code": "not_found", "message": "Diese Adresse gibt es nicht."}),
        ("PUT", "/api/meta", None, 405, {"code": "not_found", "message": "Das geht hier nicht."}),
        ("GET", "/api/m/visits/unknown", None, 404,
         {"code": "not_found", "message": "Diese Adresse gibt es nicht."}),
        ("GET", "/api/m/visits/confirm/abc", None, 404,
         {"code": "not_found", "message": "Diese Adresse gibt es nicht."}),
        ("GET", "/public/visits/mine", None, 404,
         {"code": "not_found", "message": "Diese Adresse gibt es nicht."}),
        ("GET", "/public/visits/confirm/nope", None, 404,
         {"code": "not_found", "message": "Diesen Besuch gibt es nicht."}),
    ],
)  # fmt: skip
def test_errors_have_one_shape(api, sales, method, path, body, status, error):
    answer = api(sales, method, path, json=body) if body is not None else api(sales, method, path)
    assert (answer.status_code, answer.json()) == (status, {"error": error})


@pytest.mark.parametrize(
    "path", ["/api/meta", "/api/data/customers/customer", "/api/connectors", "/api/m/visits/mine"]
)
@pytest.mark.parametrize("token", [None, "abc.def"])
def test_without_a_pass_nothing_is_served(client, path, token):
    answer = client.get(path, headers={"X-Pass": token} if token else {})
    assert (answer.status_code, answer.json()["error"]) == (
        401,
        {"code": "unauthenticated", "message": "Melde dich neu an."},
    )


def test_a_person_who_was_switched_off_is_not_served(api, passes, owner_conn):
    for gone in (passes.person("Weg"), passes.admin("Auch weg")):
        assert api(gone, "GET", "/api/meta").status_code == 200
        owner_conn.execute("update platform.person set active = false where id = %s", (gone.id,))
        assert api(gone, "GET", "/api/meta").status_code == 401
        assert api(gone, "GET", "/api/data/customers/customer").status_code == 401


def test_actions_declared_set_handler_and_event(api, sales, customer, owner_conn):
    planned = api(
        sales,
        "POST",
        "/api/actions/visits/plan_visit",
        json={"params": {"name": "Neu & Co", "email": "neu@co.example", "day": "2027-03-01"}},
    ).json()
    assert planned["record"] is None and planned["message"] == "Erledigt."
    visit = planned["result"]
    assert (visit["day"], visit["_title"], visit["people"]) == (
        "2027-03-01",
        "Neu & Co am 01.03.2027",
        1,
    )
    confirmed = api(
        sales, "POST", "/api/actions/visits/confirm", json={"record_id": visit["id"]}
    ).json()
    assert (confirmed["record"]["confirmed"], confirmed["record"]["host"]) == (True, sales.id)
    assert confirmed["record"]["_actions"] == ["cancel"]
    refused = api(sales, "POST", "/api/actions/visits/cancel", json={"record_id": visit["id"]})
    assert (refused.status_code, refused.json()["error"]) == (
        409,
        {
            "code": "not_available",
            "message": "Ein bestätigter Besuch lässt sich nicht mehr absagen.",
        },
    )
    other = api(
        sales,
        "POST",
        "/api/data/visits/visit",
        json={"customer": customer["id"], "day": "2027-04-02"},
    )
    cancelled = api(
        sales, "POST", "/api/actions/visits/cancel", json={"record_id": other.json()["id"]}
    )
    assert cancelled.json() == {"record": None, "message": "Der Besuch am 02.04.2027 ist abgesagt."}
    events = owner_conn.execute(
        "select name from platform.event where module = 'visits' order by id"
    ).fetchall()
    assert [event["name"] for event in events] == [
        "visits.visit.created",
        "visits.visit.updated",
        "visits.visit.confirmed",
        "visits.visit.created",
        "visits.visit.deleted",
    ]


def test_a_declared_event_carries_the_record_as_the_handler_left_it(
    api, sales, offer, runtime, owner_conn, monkeypatch
):
    def notes_it(ctx, record, params):
        ctx.records("offer").update(record["id"], {"notes": "vom Handler"})

    monkeypatch.setitem(runtime.registry.modules["offers"].actions, "send_offer", notes_it)
    sent = api(sales, "POST", "/api/actions/offers/send_offer", json={"record_id": offer["id"]})
    assert sent.json()["record"]["notes"] == "vom Handler"
    event = owner_conn.execute(
        "select record from platform.event where name = 'offers.offer.sent'"
    ).fetchone()
    assert (event["record"]["notes"], event["record"]["status"]) == ("vom Handler", "sent")
    assert "margin" in event["record"]


def test_a_failing_action_changes_nothing(api, sales, customer, owner_conn):
    customer_without_mail = api(
        sales, "POST", "/api/data/customers/customer", json={"name": "Ohne"}
    ).json()
    offer = api(
        sales, "POST", "/api/data/offers/offer", json={"customer": customer_without_mail["id"]}
    ).json()
    failed = api(sales, "POST", "/api/actions/offers/send_offer", json={"record_id": offer["id"]})
    assert (failed.status_code, failed.json()["error"]["message"]) == (
        422,
        "Es fehlt die E-Mail-Adresse, an die die Nachricht gehen soll.",
    )
    assert api(sales, "GET", f"/api/data/offers/offer/{offer['id']}").json()["status"] == "draft"
    assert owner_conn.execute("select count(*) as n from platform.mail").fetchone()["n"] == 0


def test_actions_need_the_right_to_change_the_record(api, passes, offer):
    accountant = passes.person("Clara", positions=("Buchhaltung",))
    refused = api(
        accountant, "POST", "/api/actions/offers/send_offer", json={"record_id": offer["id"]}
    )
    assert (refused.status_code, refused.json()["error"]["code"]) == (403, "forbidden")


def test_module_routes(api, client, sales, customer):
    visit = api(
        sales,
        "POST",
        "/api/data/visits/visit",
        json={"customer": customer["id"], "code": "k7", "day": "2027-05-06"},
    ).json()
    page = client.get("/public/visits/confirm/k7")
    assert (page.status_code, page.headers["content-type"]) == (200, "text/html; charset=utf-8")
    assert page.text.startswith("<h1>Besuch am 06.05.2027</h1>")
    assert page.headers["content-security-policy"].startswith(
        "sandbox allow-forms; default-src 'none'"
    )
    moved = client.post("/public/visits/confirm/k7", headers={"X-Pass": sales.token})
    assert (moved.status_code, moved.headers["location"]) == (
        303,
        "http://testserver/o/sandbox/public/visits/confirm/k7",
    )
    confirmed = api(sales, "GET", f"/api/data/visits/visit/{visit['id']}").json()
    assert (confirmed["confirmed"], confirmed["host"]) == (True, None)
    mine = api(sales, "GET", "/api/m/visits/mine", params={"limit": 1}).json()
    assert (mine["person"], [v["id"] for v in mine["visits"]]) == ("Anna", [visit["id"]])
    assert mine["visits"][0]["day"] == "2027-05-06"
    echoed = api(sales, "POST", "/api/m/visits/echo", json={"a": 1}, headers={"Cookie": "s=1"})
    assert echoed.status_code == 201
    assert (echoed.json()["json"], echoed.json()["form"]) == ({"a": 1}, {})
    assert not {"x-pass", "cookie", "authorization"} & set(echoed.json()["headers"])
    form = api(sales, "POST", "/api/m/visits/echo", data={"name": "Müller"})
    assert form.json()["form"] == {"name": "Müller"}
    assert client.get("/public/visits/nothing").status_code == 204
    big = api(sales, "POST", "/api/m/visits/echo", content=b"x" * 1_100_000)
    assert big.status_code == 413


def test_a_list_screens_own_filter_holds_with_the_persons(api, passes, sales, customer):
    other = passes.person("Dora", positions=("Vertrieb",), teams=("Nord",))
    for person, status in (
        (sales, "draft"),
        (sales, "sent"),
        (sales, "declined"),
        (other, "draft"),
    ):
        made = api(person, "POST", "/api/data/offers/offer", json={"customer": customer["id"]})
        address = f"/api/data/offers/offer/{made.json()['id']}"
        assert api(person, "PATCH", address, json={"status": status}).status_code == 200
    assert api(sales, "GET", "/api/data/offers/offer").json()["total"] == 4
    mine = api(sales, "GET", "/api/data/offers/offer", params={"screen": "my_offers"}).json()
    assert (mine["total"], {item["status"] for item in mine["items"]}) == (2, {"draft", "sent"})
    both = {"screen": "my_offers", "where": '{"status": "sent"}'}
    assert api(sales, "GET", "/api/data/offers/offer", params=both).json()["total"] == 1
    conflicting = {"screen": "my_offers", "where": '{"status": "declined"}'}
    assert api(sales, "GET", "/api/data/offers/offer", params=conflicting).json()["total"] == 0
    wrong = api(sales, "GET", "/api/data/offers/offer", params={"screen": "pipeline"})
    assert (wrong.status_code, wrong.json()["error"]["message"]) == (
        422,
        "Die Ansicht „pipeline“ gibt es für diese Liste nicht.",
    )
    closed = api(sales, "PATCH", f"/api/data/offers/offer/{mine['items'][0]['id']}", json={})
    assert closed.status_code == 200
    meta = api(sales, "GET", "/api/meta").json()["modules"]["offers"]["screens"]["my_offers"]
    assert meta["where"] == {"owner": "me", "status": {"in": ["draft", "sent"]}}


def test_internal_actions_are_for_code_only(api, client, runtime, sales, system, customer):
    visits = api(sales, "GET", "/api/meta").json()["modules"]["visits"]
    assert list(visits["actions"]) == ["plan_visit", "confirm", "cancel"]
    visit = api(sales, "POST", "/api/data/visits/visit", json={"customer": customer["id"]}).json()
    assert visit["_actions"] == ["confirm", "cancel"]
    for name, body in (("tidy", {}), ("stamp", {"record_id": visit["id"]})):
        hidden = api(sales, "POST", f"/api/actions/visits/{name}", json=body)
        assert (hidden.status_code, hidden.json()["error"]) == (
            404,
            {
                "code": "not_found",
                "message": "Das lässt sich hier nicht tun: Diese Aktion gibt es nicht.",
            },
        )
    assert api(system, "POST", "/api/actions/visits/tidy", json={}).json()["result"] == {
        "visits": 1
    }
    with runtime.session(sales.token) as session:
        ctx = runtime.context(session, "visits")
        assert ctx.call("tidy") == {"visits": 1}
        assert ctx.call("stamp", visit["id"])["people"] == 2


def test_a_locked_record_answers_409(api, sales, customer, offer):
    address = f"/api/data/offers/offer/{offer['id']}"
    assert "_locked" not in offer
    line = api(
        sales,
        "POST",
        "/api/data/offers/offer_line",
        json={"offer": offer["id"], "description": "A"},
    ).json()
    assert "_locked" not in line
    assert api(sales, "PATCH", address, json={"status": "sent"}).json()["_can"]["update"] is False
    for refused in (
        api(sales, "PATCH", address, json={"notes": "x"}),
        api(sales, "DELETE", address),
    ):
        assert (refused.status_code, refused.json()["error"]) == (
            409,
            {
                "code": "not_available",
                "message": "Angebot ist abgeschlossen und lässt sich nicht mehr ändern.",
            },
        )
    closed = api(sales, "GET", address).json()
    assert (closed["_locked"], closed["_can"]) == (True, {"update": False, "delete": False})
    lines = api(sales, "GET", "/api/data/offers/offer_line").json()["items"]
    assert [(item["id"], item["_locked"], item["_can"]["update"]) for item in lines] == [
        (line["id"], True, False)
    ]


def test_people_for_the_picker(api, passes, sales, owner_conn):
    passes.person("Anton Berg")
    gone = passes.person("Anna Alt")
    owner_conn.execute("update platform.person set active = false where id = %s", (gone.id,))
    found = api(sales, "GET", "/api/people", params={"q": "an"}).json()
    assert [person["name"] for person in found["items"]] == ["Anna", "Anton Berg"]
    assert found["total"] == 2 and set(found["items"][0]) == {"id", "name", "email"}
    first, second = (
        api(sales, "GET", "/api/people", params={"q": "an", "limit": 1, "offset": offset}).json()
        for offset in (0, 1)
    )
    assert [first["items"][0]["name"], second["items"][0]["name"]] == ["Anna", "Anton Berg"]
    assert first["total"] == second["total"] == 2
    assert api(sales, "GET", "/api/people", params={"q": "100%"}).json() == {
        "items": [],
        "total": 0,
    }


def test_the_picker_names_people_without_an_address_that_reaches_nobody(
    api, passes, sales, owner_conn
):
    guest = passes.person("Gast")
    hidden = passes.person("Bea Still")
    for person, address in (
        (guest, "x7k2m9q4w1e5r8t3y6u0i2o4@guest.invalid"),
        (hidden, f"{hidden.id}@people.inferdopt.INVALID"),
    ):
        owner_conn.execute(
            "update platform.person set email = %s where id = %s", (address, person.id)
        )
    found = api(sales, "GET", "/api/people", params={"q": ""}).json()["items"]
    shown = {person["name"]: person["email"].rpartition("@")[2] for person in found}
    assert shown == {"Anna": "example.test", "Bea Still": "", "Gast": ""}


def test_a_modules_own_screens_are_served_to_people_signed_in(api, client, config, sales):
    folder = config.package / "bundles"
    folder.mkdir(exist_ok=True)
    (folder / "visits.js").write_text("export const Visits = () => null;")
    bundle = api(sales, "GET", "/api/ui/visits")
    assert (bundle.status_code, bundle.text) == (200, "export const Visits = () => null;")
    assert bundle.headers["content-type"].startswith("text/javascript")
    assert bundle.headers["cache-control"] == "no-cache"
    package = api(sales, "GET", "/api/meta").json()["slot"]["package"]
    kept = api(sales, "GET", "/api/ui/visits", params={"package": package})
    assert kept.headers["cache-control"] == "private, max-age=31536000, immutable"
    other = api(sales, "GET", "/api/ui/visits", params={"package": "an-older-one"})
    assert other.headers["cache-control"] == "no-cache"
    assert client.get("/api/ui/visits").status_code == 401
    for address in ("/api/ui/missing", "/api/ui/Visits", "/api/m/visits/ui/visits.js"):
        assert api(sales, "GET", address).status_code == 404


def test_connectors_in_use(api, sales):
    assert api(sales, "GET", "/api/connectors").json() == [
        {
            "connector": "lexware",
            "definition": None,
            "used_by": [
                {
                    "module": "offers",
                    "operations": ["quotations.read"],
                    "access": "read",
                    "purpose": "Angebote mit Lexware abgleichen",
                }
            ],
        }
    ]


def test_healthz_reports_modules_and_the_system_pass(client, config, passes, monkeypatch):
    healthy = client.get("/healthz")
    assert (healthy.status_code, healthy.json()) == (
        200,
        {
            "status": "ok",
            "organization": config.organization,
            "slot": {"name": "a", "role": "live"},
            "package": "3f9a17c2",
            "modules": {name: {"state": "ok"} for name in ("customers", "offers", "visits")},
        },
    )
    assert healthy.headers["x-runtime-slot"] == "a"
    assert client.get("/healthz", params={"ready": "true"}).status_code == 200
    monkeypatch.setattr(client.app.state.runtime, "config", config.__class__(
        **{**config.__dict__, "system_pass": passes.person("Niemand").token}
    ))  # fmt: skip
    refused = client.get("/healthz")
    assert (refused.status_code, refused.json()["status"]) == (503, "system pass refused")


@pytest.fixture
def extended(config, monkeypatch, owner_conn):
    from fastapi.testclient import TestClient

    router = APIRouter()
    seen: list[int] = []

    @router.post("/api/test/customers")
    def add(session: Signed):
        session.execute("insert into m_customers.customer (name) values ('Eilig')")
        return reply({"ok": True})

    @router.get("/api/test/sleep")
    def sleep(session: Signed, seconds: float, times: int = 1):
        for _ in range(times):
            session.execute("select pg_sleep(%s)", (seconds,))
        return reply({"ok": True})

    monkeypatch.setattr(app_module, "EXTRA_ROUTERS", [router])
    app = app_module.create_app(config)

    async def watched(scope, receive, send):
        async def sending(message):
            if message["type"] == "http.response.start":
                count = owner_conn.execute("select count(*) as n from m_customers.customer")
                seen.append(count.fetchone()["n"])
            await send(message)

        await app(scope, receive, sending)

    with TestClient(watched) as client:
        yield client, seen, app.state.runtime


def test_other_parts_add_routers_and_writes_commit_before_the_answer(extended, sales):
    client, seen, _ = extended
    assert client.post("/api/test/customers", headers={"X-Pass": sales.token}).json() == {
        "ok": True
    }
    assert seen == [1]
    assert client.post("/api/test/customers").status_code == 401


@pytest.mark.parametrize(
    ("limits", "seconds", "times"),
    [({"statement_timeout_ms": 50}, 1, 1), ({"request_timeout_ms": 150}, 0.1, 5)],
)
def test_requests_that_take_too_long_end_with_a_message(extended, sales, limits, seconds, times):
    client, _, runtime = extended
    settings = runtime.settings
    runtime.settings = settings.model_copy(
        update={"runtime": settings.runtime.model_copy(update=limits)}
    )
    slow = client.get(
        "/api/test/sleep",
        params={"seconds": seconds, "times": times},
        headers={"X-Pass": sales.token},
    )
    assert (slow.status_code, slow.json()["error"]) == (
        504,
        {"code": "timeout", "message": "Das hat zu lange gedauert. Versuch es noch einmal."},
    )
    # the next request, under the usual limits, is served as if nothing had happened
    runtime.settings = settings
    assert client.get("/api/meta", headers={"X-Pass": sales.token}).status_code == 200


DERIVED = """module: chores
title: Hausarbeiten
description: Was im Haus zu tun ist.
version: 1.0.0
entities:
  chore:
    label: {one: Hausarbeit, many: Hausarbeiten}
    title: "{title}"
    fields: {title: {type: text, label: Titel}}
  step:
    label: {one: Schritt, many: Schritte}
    title: "{title}"
    parent: chore
    fields: {title: {type: text, label: Titel}}
  room:
    label: {one: Raum, many: Räume}
    title: "{name}"
    fields: {name: {type: text, label: Name}}
screens:
  rooms: {kind: list, entity: room, columns: [name], where: {name: {ne: Keller}}}
  room: {kind: record, entity: room, sections: [{title: Raum, fields: [name]}]}
"""


# The list meta derives for a top-level entity without one is a screen the data API takes too;
# a declared list keeps its own filter; a child, a record screen or another name is none.
@pytest.mark.parametrize(
    ("name", "entity", "where"),
    [
        ("chore_list", "chore", {}),
        ("rooms", "room", {"name": {"ne": "Keller"}}),
        ("room_list", None, None),
        ("step_list", None, None),
        ("room", None, None),
        ("chore", None, None),
    ],
)
def test_a_list_screen_is_found_by_the_name_meta_gives_it(
    tmp_path, name: str, entity: str | None, where: dict | None
) -> None:
    (tmp_path / "modules" / "chores").mkdir(parents=True)
    (tmp_path / "modules" / "chores" / "module.yaml").write_text(DERIVED)
    found = list_screen(load_modules(tmp_path)["chores"], name)
    assert (found and found.entity, found and dict(found.where)) == (entity, where)
