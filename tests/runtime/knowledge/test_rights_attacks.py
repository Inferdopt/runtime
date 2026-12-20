from __future__ import annotations

import json
from typing import Any

import pytest

# A weaker person tries to reach what they may not see through every route of the runtime. Each
# row is one attempt; what it must never show are the secret's words and numbers.
SECRET = "Geheimprojekt Zebra"
SECRET_WORDS = ("Zebra", "999")


@pytest.fixture
def scene(ask, api, work, passes, grant, sales, structure, mueller) -> dict[str, Any]:
    rival = passes.person("Bert", positions=("Vertrieb",), teams=("Süd",))
    secret = ask(
        rival,
        "POST",
        "/api/data/offers/offer",
        json={"customer": mueller["id"], "notes": SECRET, "margin": "40"},
    )
    line = {"offer": secret["id"], "description": "Zebrastreifen", "unit_price": "999"}
    ask(rival, "POST", "/api/data/offers/offer_line", json=line)
    visit = ask(sales, "POST", "/api/data/visits/visit", json={"customer": mueller["id"]})
    grant("Revision", "offers.offer", read="all")
    grant("Revision", "visits.visit", read="all")
    grant("Empfang", "customers.customer", read="all", hidden=("name",))
    grant("Empfang", "visits.visit", read="all")
    grant("Lager", "customers.customer", read="all", hidden=("email",))
    grant("Lager", "offers.offer", read="all", hidden=("margin", "notes"))
    work()
    people = {name: passes.person(name, positions=(name,)) for name in ("Revision", "Empfang")}
    return {
        "secret": secret["id"],
        "customer": mueller["id"],
        "visit": visit["id"],
        "anna": sales,
        "lager": passes.person("Lager", positions=("Lager",)),
        **{name.lower(): person for name, person in people.items()},
    }


def where(value: Any) -> dict[str, str]:
    return {"where": json.dumps(value)}


# (method, path, options, status): Anna (Vertrieb, team Nord) and Bert's offer (team Süd)
OUT_OF_SIGHT = [
    ("GET", "/api/data/offers/offer/{secret}", {}, 404),
    ("GET", "/api/data/offers/offer", {"params": where({"id": "{secret}"})}, 200),
    ("GET", "/api/data/offers/offer", {"params": {"q": "AN-2026-0001"}}, 200),
    ("GET", "/api/data/offers/offer_line", {"params": where({"offer": "{secret}"})}, 200),
    (
        "POST",
        "/api/data/offers/offer/aggregate",
        {
            "json": {
                "metrics": [{"op": "count"}, {"op": "sum", "field": "total"}],
                "where": {"id": "{secret}"},
            }
        },
        200,
    ),
    (
        "POST",
        "/api/data/offers/offer/aggregate",
        {"json": {"metrics": [{"op": "max", "field": "total"}], "group_by": "owner"}},
        200,
    ),
    (
        "GET",
        "/api/data/customers/customer",
        {
            "params": where(
                {
                    "id": {
                        "in": {
                            "entity": "offers.offer",
                            "field": "customer",
                            "where": {"notes": {"contains": "Zebra"}},
                        }
                    }
                }
            )
        },
        200,
    ),
    ("GET", "/api/data/offers/offer/{secret}/x", {}, 404),
    ("GET", "/api/records/customers/customer/{customer}/related", {}, 200),
    ("GET", "/api/records/customers/customer/{customer}/timeline", {}, 200),
    ("GET", "/api/records/offers/offer/{secret}/timeline", {}, 404),
    ("GET", "/api/records/offers/offer/{secret}/related", {}, 404),
    ("GET", "/api/graph/search", {"params": {"q": "Zebra"}}, 200),
    ("GET", "/api/graph/search", {"params": {"q": "Zebrastreifen"}}, 200),
    ("GET", "/api/graph/describe", {"params": {"id": "record:offers.offer:{secret}"}}, 404),
    ("GET", "/api/graph/describe", {"params": {"id": "record:customers.customer:{customer}"}}, 200),
    (
        "GET",
        "/api/graph/neighbours",
        {"params": {"id": "record:customers.customer:{customer}", "depth": 3}},
        200,
    ),
    (
        "GET",
        "/api/graph/path",
        {
            "params": {
                "from": "record:customers.customer:{customer}",
                "to": "record:offers.offer:{secret}",
            }
        },
        200,
    ),
    ("GET", "/api/graph/impact", {"params": {"id": "record:offers.offer:{secret}"}}, 404),
    ("GET", "/api/documents", {"params": {"about": "offers.offer:{secret}"}}, 200),
    ("GET", "/api/start", {"params": {"week": "offers"}}, 200),
    (
        "POST",
        "/api/notes",
        {"json": {"about": [{"entity": "offers.offer", "id": "{secret}"}], "text": "x"}},
        404,
    ),
    ("PATCH", "/api/data/offers/offer/{secret}", {"json": {"notes": "x"}}, 404),
    ("DELETE", "/api/data/offers/offer/{secret}", {}, 404),
    ("POST", "/api/actions/offers/send_offer", {"json": {"record_id": "{secret}"}}, 404),
    (
        "POST",
        "/api/data/offers/offer_line",
        {"json": {"offer": "{secret}", "description": "x"}},
        422,
    ),
]


def filled(value: Any, scene: dict[str, Any]) -> Any:
    if isinstance(value, str):
        for key, known in scene.items():
            value = value.replace(f"{{{key}}}", known) if isinstance(known, str) else value
        return value
    if isinstance(value, dict):
        return {key: filled(item, scene) for key, item in value.items()}
    if isinstance(value, list):
        return [filled(item, scene) for item in value]
    return value


@pytest.mark.parametrize(("method", "path", "options", "status"), OUT_OF_SIGHT)
def test_a_record_out_of_sight_stays_out_of_every_answer(api, scene, method, path, options, status):
    answer = api(scene["anna"], method, filled(path, scene), **filled(options, scene))
    assert answer.status_code == status, answer.text
    assert not [word for word in (*SECRET_WORDS, scene["secret"]) if word in answer.text]


# (who, method, path, options, words that must not show): a field hidden from someone, or the
# title of a record they may not see, does not come back through links, search or the graph.
VEILED = [
    (
        "lager",
        "GET",
        "/api/graph/describe",
        {"params": {"id": "record:offers.offer:{secret}"}},
        ["Zebra"],
    ),
    ("lager", "GET", "/api/graph/search", {"params": {"q": "AN-2026-0001"}}, ["Zebra"]),
    (
        "lager",
        "GET",
        "/api/graph/neighbours",
        {"params": {"id": "record:customers.customer:{customer}", "depth": 2}},
        ["Zebra", "@"],
    ),
    (
        "lager",
        "GET",
        "/api/data/customers/customer",
        {"params": {"q": "mueller.example"}},
        ["Müller"],
    ),
    (
        "lager",
        "GET",
        "/api/data/offers/offer/{secret}",
        {"params": {"expand": "customer"}},
        ["Zebra", "mueller.example"],
    ),
    ("empfang", "GET", "/api/data/visits/visit", {"params": {"q": "Müller"}}, ["{visit}"]),
    ("empfang", "GET", "/api/data/visits/visit", {}, ["Müller"]),
    ("empfang", "GET", "/api/graph/search", {"params": {"q": "Müller"}}, ["Müller"]),
    (
        "empfang",
        "GET",
        "/api/graph/neighbours",
        {"params": {"id": "record:visits.visit:{visit}"}},
        ["Müller"],
    ),
    (
        "empfang",
        "GET",
        "/api/graph/describe",
        {"params": {"id": "record:visits.visit:{visit}"}},
        ["Müller"],
    ),
    ("revision", "GET", "/api/graph/search", {"params": {"q": "Müller"}}, ["Müller"]),
    ("revision", "GET", "/api/graph/search", {"params": {"q": "Zebra"}}, ["Müller"]),
    (
        "revision",
        "GET",
        "/api/graph/describe",
        {"params": {"id": "record:offers.offer:{secret}"}},
        ["Müller"],
    ),
    ("revision", "GET", "/api/data/offers/offer", {"params": {"q": "Müller"}}, ["{secret}"]),
    (
        "revision",
        "POST",
        "/api/data/offers/offer/aggregate",
        {"json": {"metrics": [{"op": "count"}], "group_by": "customer"}},
        ["Müller"],
    ),
    (
        "revision",
        "GET",
        "/api/graph/path",
        {"params": {"from": "record:offers.offer:{secret}", "to": "record:visits.visit:{visit}"}},
        ["Müller"],
    ),
]


@pytest.mark.parametrize(("who", "method", "path", "options", "words"), VEILED)
def test_what_is_hidden_does_not_come_back_through_links_search_or_the_graph(
    api, scene, who, method, path, options, words
):
    answer = api(scene[who], method, filled(path, scene), **filled(options, scene))
    assert answer.status_code == 200, answer.text
    assert not [word for word in filled(words, scene) if word in answer.text]


def test_what_may_be_seen_is_still_found(ask, scene):
    titled = ask(scene["revision"], "GET", "/api/graph/search", params={"q": "AN-2026-0001"})
    assert [hit["label"] for hit in titled["results"]] == ["AN-2026-0001"]
    seen = ask(
        scene["empfang"],
        "GET",
        "/api/graph/describe",
        params={"id": f"record:visits.visit:{scene['visit']}"},
    )
    assert seen["node"]["label"] == seen["record"]["_title"]
    assert ask(scene["anna"], "GET", "/api/graph/search", params={"q": "Müller"})["results"]


def test_an_action_needs_the_right_to_change_its_record(ask, api, passes, sales, mueller):
    teammate = passes.person("Dora", positions=("Vertrieb",), teams=("Nord",))
    theirs = ask(teammate, "POST", "/api/data/offers/offer", json={"customer": mueller["id"]})
    seen = ask(sales, "GET", f"/api/data/offers/offer/{theirs['id']}")
    assert (seen["_actions"], seen["_can"]) == ([], {"update": False, "delete": False})
    sent = api(sales, "POST", "/api/actions/offers/send_offer", json={"record_id": theirs["id"]})
    assert sent.status_code == 403
    assert ask(teammate, "GET", f"/api/data/offers/offer/{theirs['id']}")["status"] == "draft"
