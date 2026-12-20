from __future__ import annotations

from typing import Any

import pytest

pytest_plugins = ["admin_support"]

CUSTOMERS = "/api/data/customers/customer"


@pytest.fixture
def customers(ask) -> dict[str, str]:
    return {
        name: ask("POST", CUSTOMERS, {"name": name}, status=201)["id"]
        for name in ("Adler AG", "Berg GmbH", "Cramer KG")
    }


def entity(rights: dict[str, Any], key: str) -> dict[str, Any]:
    return next(each for each in rights["entities"] if each["entity"] == key)


# Every source of a person's access, in one answer: managing the app that brought a module, a
# position, a personal rule, records an admin chose; and the organization's mapping at once.
def test_a_persons_access_names_every_source(ask, passes, owner_conn, customers):
    lisa = passes.person("Lisa", positions=("Buchhaltung",))
    owner_conn.execute("insert into platform.module_app (module, app) values ('visits', 'touren')")
    owner_conn.execute(
        "insert into platform.app_manager (app, person_id) values ('touren', %s)", (lisa.id,)
    )
    path = f"/api/admin/people/{lisa.id}"
    ask("PUT", f"{path}/rules/offers.offer", {"read": "own", "write": "own"})
    ask("PUT", f"{path}/selection/customers.customer", {"ids": [customers["Adler AG"]]})

    rights = ask("GET", f"{path}/rights")
    assert rights["person"]["manages"] == ["touren"]
    sources = {
        key: [
            (grant["from"], grant["name"], grant["read"])
            for grant in entity(rights, key)["sources"]
        ]
        for key in ("customers.customer", "offers.offer", "visits.visit")
    }
    assert sources == {
        "customers.customer": [("position", "Buchhaltung", "all"), ("selection", None, "selected")],
        "offers.offer": [("position", "Buchhaltung", "all"), ("personal", None, "own")],
        "visits.visit": [("manager", "touren", "all")],
    }
    assert entity(rights, "visits.visit")["module"] == "visits"
    assert [record["title"] for record in rights["selections"]["customers.customer"]] == [
        "Adler AG"
    ]

    everyone = ask("GET", "/api/admin/access")["people"]
    assert {each["person"]["name"] for each in everyone} == {"Eric", "Lisa"}
    eric = next(each for each in everyone if each["person"]["name"] == "Eric")
    assert {grant["from"] for each in eric["entities"] for grant in each["sources"]} == {"admin"}


# A preview tries the change in the admin's transaction, counts through the person's eyes, and
# takes it back: nothing is saved and the rights log says nothing.
def test_a_preview_counts_what_a_person_would_see_and_saves_nothing(
    ask, passes, position_ids, customers, log_titles
):
    sara = passes.person("Sara")
    logged, positions = log_titles(), ask("GET", "/api/admin/positions")
    tried = ask(
        "POST",
        "/api/admin/access/preview",
        {
            "person": sara.id,
            "positions": ["Buchhaltung"],
            "position_rules": [
                {
                    "position": position_ids["Buchhaltung"],
                    "entity": "offers.offer",
                    "read": "all",
                    "write": "none",
                    "hidden": ["margin"],
                }
            ],
            "selections": [{"entity": "visits.visit", "ids": []}],
        },
    )
    counted = {
        moment: {each["entity"]: each["records"] for each in tried[moment]["entities"]}
        for moment in ("before", "after")
    }
    assert counted["before"] == {"customers.customer": 0, "offers.offer": 0, "visits.visit": 0}
    assert counted["after"]["customers.customer"] == len(customers)
    assert entity(tried["after"], "offers.offer")["hidden"] == ["margin"]
    assert tried["after"]["person"]["positions"] == ["Buchhaltung"]

    assert ask("GET", f"/api/admin/people/{sara.id}/rights")["person"]["positions"] == []
    assert ask("GET", CUSTOMERS, who=sara)["total"] == 0
    assert log_titles() == logged
    assert ask("GET", "/api/admin/positions") == positions


def test_records_are_chosen_and_taken_back_one_by_one(ask, passes, customers):
    tom = passes.person("Tom")
    path = f"/api/admin/people/{tom.id}/selection/customers.customer"
    chosen = ask("PATCH", path, {"add": [customers["Adler AG"], customers["Berg GmbH"]]})
    assert [record["title"] for record in chosen["records"]] == ["Adler AG", "Berg GmbH"]
    assert ask("GET", CUSTOMERS, who=tom)["total"] == 2
    ask("PATCH", path, {"remove": [customers["Adler AG"]]})
    assert [each["name"] for each in ask("GET", CUSTOMERS, who=tom)["items"]] == ["Berg GmbH"]
    assert ask("GET", "/api/admin/rights/log")[0]["after"] == "Berg GmbH"


# Previewing looks through another person's eyes: only admins; the mapping is for stewards.
def test_only_admins_preview_and_only_stewards_read_the_mapping(ask, passes, owner_conn):
    anna = passes.person("Anna", positions=("Vertrieb",))
    mara = passes.person("Mara")
    owner_conn.execute("insert into platform.module_app (module, app) values ('visits', 'touren')")
    owner_conn.execute(
        "insert into platform.app_manager (app, person_id) values ('touren', %s)", (mara.id,)
    )
    trial = {"person": anna.id, "positions": []}
    ask("POST", "/api/admin/access/preview", trial, who=mara, status=403)
    ask("GET", "/api/admin/access", who=anna, status=403)
    seen = ask("GET", "/api/admin/access", who=mara)["people"]
    assert {each["entity"] for person in seen for each in person["entities"]} == {"visits.visit"}
