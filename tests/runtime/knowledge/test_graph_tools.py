from __future__ import annotations

import json

import pytest

from module_platform.graph import tools
from module_platform.settings import load_settings

CONTRACT = "Rahmenvertrag\n\nDie Schmidt AG liefert zu.\n\nDas Zahlungsziel beträgt 30 Tage."
CUSTOMER = {"kind": "record", "module": "customers", "entity": "customer"}
CUSTOMER_NODE = "record:customers.customer:{customer}"
OFFER_NODE = "record:offers.offer:{offer}"
WORDS = "Name: Müller GmbH\nOrt: Köln\nBetreut von: Anna\nZuständig: Anna"


def screen(name):
    return {"kind": "screen", "module": "offers", "screen": name}


def ids(answer):
    return [node["id"] for node in answer["nodes"]]


def edges(answer):
    return [f"{edge['src']} {edge['kind']} {edge['dst']}" for edge in answer["edges"]]


@pytest.fixture
def known(ask, api, work, sales, structure, mueller, schmidt, angebot):
    on_mueller = json.dumps([{"entity": "customers.customer", "id": mueller["id"]}])
    upload = {"file": ("Rahmenvertrag Müller.txt", CONTRACT.encode())}
    file = api(sales, "POST", "/api/files", files=upload, data={"about": on_mueller}).json()
    on_offer = [{"entity": "offers.offer", "id": angebot["id"]}]
    line = {"offer": angebot["id"], "description": "Schulung vor Ort", "unit_price": "100"}
    for _ in range(2):
        ask(sales, "POST", "/api/data/offers/offer_line", json=line)
    note = ask(
        sales,
        "POST",
        "/api/notes",
        json={"about": on_offer, "text": "Müller GmbH will <b>Rabatt</b>."},
    )
    work()
    made = {"file": file, "note": note, "customer": mueller, "offer": angebot, "schmidt": schmidt}
    return {name: thing["id"] for name, thing in made.items()}


@pytest.mark.parametrize(
    ("q", "found"),
    [
        ("Müller", [CUSTOMER_NODE, "document:{file}", "{note}", OFFER_NODE]),
        ("Müller GmbH", [CUSTOMER_NODE, "{note}", OFFER_NODE, "document:{file}"]),
        ("muller", [CUSTOMER_NODE, "document:{file}", "{note}", OFFER_NODE]),
        ("Entwurf", [OFFER_NODE]),
        ("Schulung", [OFFER_NODE]),
        ("Zahlungsz", ["passage:{file}:1"]),
        ("zahlungsziel tage", ["passage:{file}:1"]),
        ("Rahmenvertag", ["document:{file}"]),
        ("Rabatt", ["{note}"]),
        ("Köln", [CUSTOMER_NODE]),
        ("AN-2026", ["record:offers.offer:{offer}"]),
        ("Pipeline", ["screen:offers.pipeline"]),
        ("Summe", ["field:offers.offer.total", "capability:offers.v1", "entity:offers.offer"]),
        ("gibtesnicht", []),
        ("?! _", []),
    ],
)
def test_one_search_finds_records_texts_and_structure(ask, sales, known, q, found):
    results = ask(sales, "GET", "/api/graph/search", params={"q": q})["results"]
    assert [hit["id"] for hit in results] == [node.format(**known) for node in found]
    assert [hit["score"] for hit in results] == sorted((h["score"] for h in results), reverse=True)


@pytest.mark.parametrize(
    ("q", "kinds", "kind", "link", "snippet"),
    [
        ("Müller", "record", "record", CUSTOMER, WORDS.replace("Müller", "<b>Müller</b>")),
        ("Rabatt", "note", "note", {"kind": "record", "module": "offers", "entity": "offer"},
         "Müller GmbH will  <b>Rabatt</b>"),
        ("liefert", "document", "passage", CUSTOMER,
         "Rahmenvertrag\n\nDie Schmidt AG <b>liefert</b> zu.\n\nDas Zahlungsziel beträgt 30 Tage"),
        ("Angebote", "entity", "entity", {"kind": "entity", "module": "offers", "entity": "offer"},
         "<b>Angebot</b> an einen Kunden mit Positionen und Summe"),
        ("Angebote", "module", "module", screen("overview"),
         "<b>Angebote</b> an Kunden schreiben, senden und nachverfolgen"),
        ("Pipeline", "screen", "screen", screen("pipeline"),
         "<b>Pipeline</b>"),
    ],
)  # fmt: skip
def test_a_hit_says_what_it_is_and_where_a_click_leads(
    ask, sales, known, q, kinds, kind, link, snippet
):
    hit = ask(sales, "GET", "/api/graph/search", params={"q": q, "kinds": kinds})["results"][0]
    assert hit.keys() == {"id", "kind", "layer", "label", "snippet", "score", "link"}
    assert (hit["kind"], hit["snippet"]) == (kind, snippet)
    assert {key: value for key, value in hit["link"].items() if key != "id"} == link


def test_search_keeps_to_what_the_person_may_see(ask, grant, passes, bob, known):
    grant("Lager", "customers.customer", read="all", hidden=("city",))
    lager = passes.person("Lars", positions=("Lager",))

    def kinds(who, q):
        results = ask(who, "GET", "/api/graph/search", params={"q": q})["results"]
        return [hit["id"].partition(":")[0] for hit in results]

    asked = ("Müller", "Köln", "Rabatt", "Angebote", "Ort")
    assert [kinds(lager, q) for q in asked] == [["record", "document"], [], [], [], []]
    assert "entity" in kinds(lager, "Kunden")
    assert [kinds(bob, q) for q in (*asked, "Kunden")] == [[], [], [], [], [], []]


def test_a_record_is_in_the_graph_with_its_words_and_people_with_their_name(
    ask, sales, bob, owner_conn, known
):
    offer = owner_conn.execute(
        "select text from graph.node where id = %s", (OFFER_NODE.format(**known),)
    ).fetchone()["text"]
    assert offer == (
        "Nummer: AN-2026-0001\nKunde: Müller GmbH\nStatus: Entwurf\nZuständig: Anna\n"
        "Positionen: Schulung vor Ort; Schulung vor Ort"
    )
    customer = owner_conn.execute(
        "select text from graph.node where id = %s", (CUSTOMER_NODE.format(**known),)
    ).fetchone()["text"]
    assert customer == WORDS
    people = ask(sales, "GET", "/api/graph/search?q=Bob&kinds=person")["results"]
    assert [(hit["id"], hit["label"]) for hit in people] == [(f"person:{bob.id}", "Bob")]


def test_the_organizations_own_words_are_found(ask, api, boss, sales, known):
    meaning = {
        "description": "Was wir Kunden anbieten",
        "synonyms": ["Offerte"],
        "rules": ["Gilt 30 Tage"],
    }
    assert (
        api(
            sales, "PATCH", "/api/graph/nodes/entity:offers.offer", json={"curated": meaning}
        ).status_code
        == 403
    )
    node = ask(boss, "PATCH", "/api/graph/nodes/entity:offers.offer", json={"curated": meaning})[
        "node"
    ]
    assert (node["label"], node["curated"]) == ("Angebote", meaning)
    assert (
        ask(sales, "GET", "/api/graph/search?q=Offerte")["results"][0]["id"]
        == "entity:offers.offer"
    )
    wrong = {"curated": {"synonyms": "Offerte"}}
    refused = api(boss, "PATCH", "/api/graph/nodes/entity:offers.offer", json=wrong)
    assert (refused.status_code, refused.json()["error"]["code"]) == (422, "invalid")
    assert (
        api(boss, "PATCH", "/api/graph/nodes/entity:x.y", json={"curated": {}}).status_code == 404
    )


def test_everything_known_about_a_customer_comes_in_one_call(ask, sales, known):
    customer = f"record:customers.customer:{known['customer']}"
    told = ask(sales, "GET", "/api/graph/describe", params={"id": customer})
    assert told["node"] == {
        "id": customer, "kind": "record", "layer": "knowledge", "label": "Müller GmbH",
        "text": WORDS,
        "props": {"entity": "customers.customer", "record": known["customer"]}, "curated": {},
    }  # fmt: skip
    assert told["out"] == []
    assert told["in"] == [
        {"kind": "attached_to",
         "node": {"id": f"document:{known['file']}", "kind": "document",
                  "label": "Rahmenvertrag Müller.txt"}},
        {"kind": "mentions",
         "node": {"id": known["note"], "kind": "note", "label": "Notiz von Anna",
                  "text": "Müller GmbH will <b>Rabatt</b>."}},
    ]  # fmt: skip
    assert (told["record"]["name"], told["record"]["city"]) == ("Müller GmbH", "Köln")
    assert {
        "module": "offers",
        "entity": "offer",
        "via": "customer",
        "label": "Angebote",
        "total": 1,
    } in told["related"]


def test_a_node_of_the_structure_is_described_with_its_links(ask, sales, bob, api, known):
    told = ask(sales, "GET", "/api/graph/describe?id=field:offers.offer.customer")
    assert (told["node"]["label"], told["node"]["props"]["to"]) == ("Kunde", "customers.customer")
    assert told["out"] == [
        {"kind": "references",
         "node": {"id": "entity:customers.customer", "kind": "entity", "label": "Kunden",
                  "text": "Eine Firma oder Person, mit der wir Geschäfte machen."}}
    ]  # fmt: skip
    assert ("has", "entity:offers.offer") in {
        (link["kind"], link["node"]["id"]) for link in told["in"]
    }
    assert {(link["kind"], link["node"]["kind"]) for link in told["in"]} == {
        ("has", "entity"), ("uses", "screen"), ("depends_on", "capability"),
        ("promises", "module"),
    }  # fmt: skip
    for unseen in (bob, sales):
        missing = "field:offers.offer.customer" if unseen is bob else "note:nothing"
        assert api(unseen, "GET", f"/api/graph/describe?id={missing}").status_code == 404


def test_neighbours_within_a_few_steps(ask, api, sales, known):
    schmidt = f"record:customers.customer:{known['schmidt']}"
    near = ask(sales, "GET", "/api/graph/neighbours", params={"id": schmidt})
    assert ids(near) == [schmidt, f"passage:{known['file']}:1"]
    assert edges(near) == [f"passage:{known['file']}:1 mentions {schmidt}"]
    wider = ask(
        sales,
        "GET",
        "/api/graph/neighbours",
        params={"id": schmidt, "depth": 2, "kinds": "document"},
    )
    assert ids(wider) == [schmidt, f"document:{known['file']}"]
    too_far = load_settings().graph.neighbour_depth + 1
    assert (
        api(sales, "GET", f"/api/graph/neighbours?id={schmidt}&depth={too_far}").status_code == 422
    )


@pytest.mark.parametrize(
    ("start", "end", "way"),
    [
        ("screen:offers.pipeline", "entity:customers.customer",
         ["screen:offers.pipeline uses field:offers.offer.customer",
          "field:offers.offer.customer references entity:customers.customer"]),
        # what a module uses of another is a link of its own (manifest/contracts.py)
        ("entity:customers.customer", "screen:offers.pipeline",
         ["module:offers uses entity:customers.customer",
          "module:offers owns screen:offers.pipeline"]),
        ("module:offers", "module:customers",
         ["module:offers uses entity:customers.customer",
          "module:customers owns entity:customers.customer"]),
        ("module:offers", "module:offers", []),
        ("module:offers", "module:nothing", []),
    ],
)  # fmt: skip
def test_the_shortest_way_between_two_nodes(ask, sales, known, start, end, way):
    found = ask(sales, "GET", "/api/graph/path", params={"from": start, "to": end})
    assert edges(found) == way
    assert len(ids(found)) == (len(way) + 1 if way or start == end else 0)


def test_a_way_through_knowledge_leads_from_customer_to_customer(ask, sales, bob, known):
    mueller, schmidt = (
        f"record:customers.customer:{known[name]}" for name in ("customer", "schmidt")
    )
    found = ask(sales, "GET", "/api/graph/path", params={"from": mueller, "to": schmidt})
    assert ids(found) == [
        mueller,
        f"document:{known['file']}",
        f"passage:{known['file']}:1",
        schmidt,
    ]
    assert ask(bob, "GET", "/api/graph/path", params={"from": mueller, "to": schmidt}) == {
        "nodes": [],
        "edges": [],
    }


@pytest.mark.parametrize(
    ("node", "hit", "spared"),
    [
        (
            "entity:customers.customer",
            {"field:customers.customer.email", "entity:customers.contact",
             "field:offers.offer.customer", "field:visits.visit.customer",
             "screen:offers.pipeline", "screen:customers.customers",
             "capability:customers.v1", "module:offers", "module:visits",
             "event:customers.customer.updated", "entity:offers.offer"},
            {"field:offers.offer.notes", "action:offers.send_offer", "connector:lexware"},
        ),
        (
            "field:offers.offer_line.unit_price",
            {"field:offers.offer_line.amount", "field:offers.offer.total", "screen:offers.pipeline",
             "capability:offers.v1", "screen:offers.offer"},
            {"field:offers.offer.customer", "entity:customers.customer", "module:customers"},
        ),
        (
            "capability:customers.v1",
            {"module:offers", "module:visits"},
            {"module:customers", "entity:customers.customer"},
        ),
        (
            "field:offers.offer.status",
            {"action:offers.send_offer", "screen:offers.pipeline", "capability:offers.v1"},
            {"field:offers.offer.total"},
        ),
    ],
)  # fmt: skip
def test_what_a_change_would_touch(ask, sales, known, node, hit, spared):
    touched = ask(sales, "GET", "/api/graph/impact", params={"id": node})
    assert ids(touched)[0] == node
    assert hit <= set(ids(touched))
    assert not spared & set(ids(touched))
    assert all(
        edge["src"] in ids(touched) and edge["dst"] in ids(touched) for edge in touched["edges"]
    )


def test_the_map_shows_modules_entities_and_links(ask, boss, sales, bob, known):
    whole = ask(boss, "GET", "/api/graph/map")
    assert {"id": "module:offers", "label": "Angebote", "entities": [
        {"id": "entity:offers.offer", "label": "Angebote", "fields": 8, "records": 1},
        {"id": "entity:offers.offer_line", "label": "Positionen", "fields": 4, "records": 2},
    ]} in whole["modules"]  # fmt: skip
    assert {"src": "entity:offers.offer", "dst": "entity:customers.customer", "kind": "references",
            "label": "Kunde"} in whole["links"]  # fmt: skip
    assert {"src": "entity:offers.offer", "dst": "entity:offers.offer_line", "kind": "owns",
            "label": "Positionen"} in whole["links"]  # fmt: skip
    own = ask(sales, "GET", "/api/graph/map")
    assert "records" not in own["modules"][0]["entities"][0]
    assert [module["id"] for module in own["modules"]] == [
        module["id"] for module in whole["modules"]
    ]
    assert ask(bob, "GET", "/api/graph/map") == {"modules": [], "links": []}


def test_the_tools_are_plain_functions_too(as_, sales, known):
    with as_(sales) as session:
        found = tools.search(session, "Zahlungsziel", kinds=["document"], limit=1)["results"]
        assert tools.describe(session, found[0]["id"])["out"][0]["kind"] == "mentions"
        assert tools.impact(session, "connector:lexware")["nodes"][0]["label"] == "lexware"
