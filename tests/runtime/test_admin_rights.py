from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from psycopg import errors

from module_platform.database.pool import transaction
from module_platform.runtime.http import CLOSED

pytest_plugins = ["admin_support"]

CUSTOMERS, OFFERS = "/api/data/customers/customer", "/api/data/offers/offer"
NOTHING = {"read": "none", "write": "none", "create": None, "delete": None, "hidden": []}


def names(ask, who: Any) -> set[str]:
    return {record["name"] for record in ask("GET", CUSTOMERS, who=who)["items"]}


# What a list shows, without what only says whether the asking person may change a record.
def readable(listed: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {key: value for key, value in item.items() if key not in ("_can", "_actions")}
        for item in listed["items"]
    ]


def shown_fields(meta: dict[str, Any]) -> dict[str, list[str]]:
    return {
        f"{module}.{name}": list(entity["fields"])
        for module, described in meta["modules"].items()
        for name, entity in described["entities"].items()
    }


def test_the_admin_sets_what_a_new_salesperson_sees(ask, boss, passes, position_ids, model):
    customers = {
        name: ask("POST", CUSTOMERS, {"name": name}, status=201)["id"]
        for name in ("Adler AG", "Berg GmbH", "Cramer KG")
    }
    for customer in customers.values():
        ask("POST", OFFERS, {"customer": customer, "margin": "12.5"}, status=201)
    # core creates the invited person; what she may see is the admin's to say
    sara = passes.person("Sara")
    sales = f"/api/admin/positions/{position_ids['Vertrieb']}/rules"
    ask("PUT", f"{sales}/customers.customer", {"read": "selected", "write": "none"})
    ask(
        "PUT",
        f"{sales}/offers.offer",
        {"read": "follows:customer", "write": "follows:customer", "hidden": ["margin"]},
    )
    ask("PUT", f"{sales}/visits.visit", NOTHING)
    reason = "Vertrieb passt: Sie besucht Kunden und schreibt Angebote, mehr braucht sie nicht."
    model.answers.append({"positions": ["Vertrieb"], "new_position": None, "reason": reason})
    proposal = ask("POST", "/api/admin/proposals/person", {"job": "Außendienst"})
    assert proposal == {"positions": ["Vertrieb"], "new_position": None, "reason": reason}
    # nothing is applied until the admin says so
    assert ask("GET", f"/api/admin/people/{sara.id}/rights")["person"]["positions"] == []
    taken = {"positions": proposal["positions"], "from_proposal": True}
    ask("PATCH", f"/api/admin/people/{sara.id}", taken)
    chosen = {"ids": [customers["Adler AG"], customers["Berg GmbH"]]}
    ask("PUT", f"/api/admin/people/{sara.id}/selection/customers.customer", chosen)

    assert names(ask, sara) == {"Adler AG", "Berg GmbH"}
    offers = ask("GET", OFFERS, who=sara)["items"]
    assert {offer["customer"] for offer in offers} == set(chosen["ids"])
    assert all("margin" not in offer for offer in offers)
    meta = ask("GET", "/api/meta", who=sara)["modules"]
    assert set(meta) == {"customers", "offers", "visits"}
    assert meta["visits"]["entities"]["visit"]["can"] == {
        "read": False,
        "create": False,
        "update": False,
    }
    assert "margin" not in meta["offers"]["entities"]["offer"]["fields"]
    ask("GET", f"{CUSTOMERS}/{customers['Cramer KG']}", who=sara, status=404)
    ask("POST", CUSTOMERS, {"name": "Neu"}, who=sara, status=403)

    ask("PUT", f"{sales}/customers.customer", {"read": "all", "write": "none"})

    newest = ask("GET", "/api/admin/rights/log")[0]
    assert newest["title"] == "Rolle „Vertrieb“: Rechte für Kunden geändert"
    assert newest["before"] == "sehen: nur ausgewählte · ändern: nichts"
    assert newest["after"] == "sehen: alle · ändern: nichts"
    assert newest["by"] == {"id": boss.id, "name": "Eric"}
    assert newest["subject"]["name"] == "Vertrieb"
    assert newest["proposal"] is False
    took = next(entry for entry in ask("GET", "/api/admin/rights/log") if entry["proposal"])
    assert (took["title"], took["after"]) == ("Sara: Rollen geändert", "Vertrieb")
    assert names(ask, sara) == {"Adler AG", "Berg GmbH", "Cramer KG"}
    assert ask("GET", OFFERS, who=sara)["total"] == 3


ADMIN_ROUTES = [
    ("GET", "/api/admin/people", None),
    ("PATCH", "/api/admin/people/{person}", {"admin": True}),
    ("GET", "/api/admin/people/{person}/rights", None),
    ("PUT", "/api/admin/people/{person}/rules/offers.offer", {"read": "all", "write": "all"}),
    ("DELETE", "/api/admin/people/{person}/rules/offers.offer", None),
    ("PUT", "/api/admin/people/{person}/selection/customers.customer", {"ids": []}),
    ("GET", "/api/admin/positions", None),
    ("POST", "/api/admin/positions", {"name": "Lager"}),
    ("PATCH", "/api/admin/positions/{position}", {"name": "Verkauf"}),
    ("DELETE", "/api/admin/positions/{position}", None),
    ("PUT", "/api/admin/positions/{position}/rules/offers.offer", {"read": "all", "write": "all"}),
    ("GET", "/api/admin/rights/model", None),
    ("GET", "/api/admin/rights/open", None),
    ("POST", "/api/admin/rights/open/confirm", {"rules": []}),
    ("GET", "/api/admin/rights/log", None),
    ("GET", "/api/admin/teams", None),
    ("POST", "/api/admin/teams", {"name": "Nord"}),
    ("GET", "/api/admin/connectors/lexware/people", None),
    ("PUT", "/api/admin/connectors/lexware/people", {"people": []}),
    ("GET", "/api/admin/modules", None),
    ("PUT", "/api/admin/modules/visits", {"positions": None}),
    ("POST", "/api/admin/proposals/person", {"job": "Vertrieb"}),
    ("GET", "/api/admin/mail", None),
    ("GET", "/api/admin/organization", None),
    ("PUT", "/api/admin/organization", {"city": "Köln"}),
    ("GET", "/api/admin/settings", None),
    ("PUT", "/api/admin/settings/offers", {"validity_days": 14}),
]


def test_only_admins_get_past_the_door(ask, api, boss, passes, position_ids, log_titles):
    anna = passes.person("Anna", positions=("Vertrieb",))
    through_annas_eyes = passes.view_as(boss, anna)
    before = ask("GET", "/api/admin/positions"), ask("GET", "/api/admin/people")
    for method, path, body in ADMIN_ROUTES:
        path = path.format(person=anna.id, position=position_ids["Vertrieb"])
        for who, status, code in (
            (anna, 403, "forbidden"),
            (through_annas_eyes, 403, "forbidden"),
            (None, 401, "unauthenticated"),
        ):
            answer = api(who, method, path, json=body)
            assert (answer.status_code, answer.json()["error"]["code"]) == (status, code), path
    assert (ask("GET", "/api/admin/positions"), ask("GET", "/api/admin/people")) == before
    assert log_titles() == []


# Each statement as Anna, straight at the database: the runtime's own checks are not in the way.
DIRECT_WRITES = [
    "insert into platform.position (name) values ('Chefin')",
    "insert into platform.position_rule (position_id, entity, read, write) "
    "select id, 'offers.offer', 'all', 'all' from platform.position limit 1",
    "update platform.position_rule set read = 'all', write = 'all'",
    "delete from platform.position_rule",
    "insert into platform.person_position (person_id, position_id) "
    "select %(me)s, id from platform.position where name = 'Buchhaltung'",
    "insert into platform.person_rule (person_id, entity, read, write) "
    "values (%(me)s, 'offers.offer', 'all', 'all')",
    "insert into platform.person_selection (person_id, entity, record_id) "
    "values (%(me)s, 'customers.customer', uuidv7())",
    "insert into platform.team (name) values ('Alle')",
    "insert into platform.team_member (team_id, person_id) select id, %(me)s from platform.team",
    "update platform.person set admin = true",
    "update platform.person set active = false",
    "delete from platform.change_log",
    "update platform.setting set value = '\"x\"'",
    "insert into platform.setting (scope, key, value) values ('organization', 'name', '\"x\"')",
]


def test_the_database_itself_refuses_who_is_no_admin(synced_org, passes, runtime_pool, owner_conn):
    anna = passes.person("Anna", positions=("Vertrieb",), teams=("Nord",))
    boss = passes.admin("Eric")
    owner_conn.execute(
        "insert into platform.setting (scope, key, value) "
        "values ('organization', 'city', '\"Köln\"')"
    )
    owner_conn.execute(
        "insert into platform.change_log (title, details) values ('x', '{\"kind\": \"rights\"}')"
    )
    tables = "position position_rule person_position person_rule person_selection team team_member"
    counts = " union all ".join(
        f"select '{table}', count(*)::text from platform.{table}" for table in tables.split()
    )
    state = (
        f"{counts} union all select 'person', string_agg(admin::text || active::text, ',') "
        "from platform.person union all select 'rule', string_agg(read || write, ',' order by "
        "entity) from platform.position_rule union all select 'log', count(*)::text from "
        "platform.change_log union all select 'setting', string_agg(value::text, ',') from "
        "platform.setting"
    )
    before = owner_conn.execute(state).fetchall()
    for who in (anna, passes.view_as(boss, anna)):
        for statement in DIRECT_WRITES:
            try:
                with transaction(runtime_pool, who.token) as conn:
                    changed = conn.execute(statement, {"me": anna.id}).rowcount
            except errors.InsufficientPrivilege:
                changed = 0
            assert changed == 0, statement
    assert owner_conn.execute(state).fetchall() == before
    with transaction(runtime_pool, boss.token) as conn:
        assert conn.execute(DIRECT_WRITES[0]).rowcount == 1


def test_the_rights_log_is_for_admins_only(ask, passes, runtime_pool, position_ids, log_titles):
    anna = passes.person("Anna", positions=("Vertrieb",))
    ask("POST", "/api/admin/teams", {"name": "Nord"}, status=201)
    assert log_titles() == ["Neues Team „Nord“"]
    with transaction(runtime_pool, anna.token) as conn:
        assert conn.execute("select count(*) as rows from platform.change_log").fetchone() == {
            "rows": 0
        }


def test_people_are_listed_and_changed(ask, boss, passes, owner_conn):
    anna = passes.person("Anna", positions=("Vertrieb",), teams=("Nord",))
    passes.person("Ben", teams=("Süd",))
    # seen is someone's newest step that worked; a request that was refused does not count
    for kind, status, seen in (
        ("screen.opened", "ok", "2026-11-19T08:00:00Z"),
        ("screen.opened", "ok", "2026-11-20T10:30:00Z"),
        ("request.failed", "failed", "2026-11-20T11:00:00Z"),
    ):
        owner_conn.execute(
            "insert into activity.event (type, person, source, status, time) "
            "values (%s, %s, 'ui', %s, %s)",
            (kind, anna.id, status, seen),
        )
    listed = {person["name"]: person for person in ask("GET", "/api/admin/people")}
    assert listed["Anna"] | {"email": None} == {
        "id": anna.id,
        "name": "Anna",
        "email": None,
        "admin": False,
        "active": True,
        "positions": ["Vertrieb"],
        "teams": ["Nord"],
        "manages": [],
        "last_seen": "2026-11-20T10:30:00Z",
    }
    assert listed["Eric"]["admin"] is True
    assert listed["Ben"]["last_seen"] is None

    path = f"/api/admin/people/{anna.id}"
    changed = ask("PATCH", path, {"positions": ["Buchhaltung", "Vertrieb"], "teams": ["Süd"]})
    assert (changed["positions"], changed["teams"]) == (["Buchhaltung", "Vertrieb"], ["Süd"])
    assert ask("PATCH", path, {"positions": ["Buchhaltung", "Vertrieb"]}) == changed
    assert ask("GET", "/api/admin/rights/log") == [
        {
            "id": entry["id"],
            "time": entry["time"],
            "by": {"id": boss.id, "name": "Eric"},
            "title": title,
            "what": what,
            "subject": {"kind": "person", "id": anna.id, "name": "Anna"},
            "entity": None,
            "before": before,
            "after": after,
            "proposal": False,
        }
        for entry, (title, what, before, after) in zip(
            ask("GET", "/api/admin/rights/log"),
            [
                ("Anna: Teams geändert", "person.teams", "Nord", "Süd"),
                ("Anna: Rollen geändert", "person.positions", "Vertrieb", "Buchhaltung, Vertrieb"),
            ],
            strict=True,
        )
    ]


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"positions": ["Einkauf"]}, "Die Rolle „Einkauf“ gibt es nicht."),
        ({"teams": ["West"]}, "Das Team „West“ gibt es nicht."),
    ],
)
def test_a_person_gets_only_what_exists(ask, passes, change, message):
    anna = passes.person("Anna", positions=("Vertrieb",))
    answer = ask("PATCH", f"/api/admin/people/{anna.id}", change, status=422)
    assert answer["error"]["message"] == message
    assert ask("GET", f"/api/admin/people/{anna.id}/rights")["person"]["positions"] == ["Vertrieb"]
    ask("PATCH", "/api/admin/people/not-an-id", change, status=404)


def test_switching_a_person_off_counts_at_once_and_on_again(ask, boss, passes, log_titles):
    anna = passes.person("Anna", positions=("Vertrieb",))
    path = f"/api/admin/people/{anna.id}"
    ask("GET", CUSTOMERS, who=anna)
    assert ask("PATCH", path, {"active": False})["active"] is False
    ask("GET", CUSTOMERS, who=anna, status=401)
    ask("GET", "/api/meta", who=anna, status=401)
    assert ask("PATCH", path, {"active": True})["active"] is True
    ask("GET", CUSTOMERS, who=anna)
    assert log_titles() == ["Anna: Zugang wieder eingeschaltet", "Anna: Zugang abgeschaltet"]


def test_admins_are_made_and_unmade_by_admins(ask, boss, passes, log_titles):
    anna = passes.person("Anna")
    path = f"/api/admin/people/{anna.id}"
    ask("GET", "/api/admin/people", who=anna, status=403)
    assert ask("PATCH", path, {"admin": True})["admin"] is True
    assert ask("GET", "/api/meta", who=anna)["me"]["admin"] is True
    ask("GET", "/api/admin/people", who=anna)
    rights = ask("GET", f"{path}/rights")["entities"]
    assert {entity["text"] for entity in rights} == {"sehen: alle · ändern: alle"}
    assert rights[0]["sources"][0]["from"] == "admin"
    assert ask("PATCH", path, {"admin": False})["admin"] is False
    ask("GET", "/api/admin/people", who=anna, status=403)
    assert log_titles() == ["Anna ist kein Admin mehr", "Anna ist jetzt Admin"]


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"admin": False}, "Du kannst dir die Admin-Rechte nicht selbst nehmen."),
        ({"active": False}, "Du kannst deinen eigenen Zugang nicht abschalten."),
    ],
)
def test_an_admin_cannot_lock_themselves_out(ask, boss, change, message):
    answer = ask("PATCH", f"/api/admin/people/{boss.id}", change, status=422)
    assert answer["error"]["message"].startswith(message)
    ask("GET", "/api/admin/people")


def test_positions_are_created_renamed_described_and_deleted(ask, passes, owner_conn, log_titles):
    created = ask(
        "POST",
        "/api/admin/positions",
        {
            "name": " Lager ",
            "description": "Packt und verschickt.",
            "rules": {"customers.customer": {"read": "all", "write": "none", "hidden": ["email"]}},
        },
        status=201,
    )
    assert created["name"] == "Lager"
    assert created["people"] == []
    # every entity has a rule, so the next publish proposes nothing for this position
    assert created["rules"] == {
        "customers.customer": {
            "read": "all",
            "write": "none",
            "create": None,
            "delete": None,
            "hidden": ["email"],
            "open": False,
            "text": "sehen: alle · ändern: nichts · verborgen: E-Mail",
        },
        **{
            key: NOTHING | {"open": False, "text": "sehen: nichts · ändern: nichts"}
            for key in ("offers.offer", "visits.visit")
        },
    }
    path = f"/api/admin/positions/{created['id']}"
    for body in ({"name": "lager"}, {"name": "Vertrieb"}):
        answer = ask("POST", "/api/admin/positions", body, status=422)
        assert answer["error"]["message"] == "Eine Rolle mit diesem Namen gibt es schon."
    assert ask("PATCH", path, {"name": "Vertrieb"}, status=422)["error"]["field"] == "name"
    assert ask("POST", "/api/admin/positions", {"name": " "}, status=422)["error"] == {
        "code": "invalid",
        "message": "Wie heißt die Rolle?",
        "field": "name",
    }
    renamed = ask("PATCH", path, {"name": "Versand", "description": "Verschickt Ware."})
    assert (renamed["name"], renamed["description"]) == ("Versand", "Verschickt Ware.")

    carl = passes.person("Carl")
    ask("PATCH", f"/api/admin/people/{carl.id}", {"positions": ["Versand"]})
    held = ask("DELETE", path, status=409)["error"]
    assert held["code"] == "in_use"
    assert held["message"].startswith("Die Rolle „Versand“ haben noch: Carl.")
    ask("PATCH", f"/api/admin/people/{carl.id}", {"positions": []})
    ask("DELETE", path, status=204)
    ask("DELETE", path, status=404)
    assert "Versand" not in {position["name"] for position in ask("GET", "/api/admin/positions")}
    assert log_titles() == [
        "Rolle „Versand“ gelöscht",
        "Carl: Rollen geändert",
        "Carl: Rollen geändert",
        "Rolle „Versand“: Beschreibung geändert",
        "Rolle „Lager“ heißt jetzt „Versand“",
        "Neue Rolle „Lager“",
    ]
    first = ask("GET", "/api/admin/rights/log")[-1]
    assert first["after"] == "Kunden: sehen: alle · ändern: nichts · verborgen: E-Mail"


@pytest.mark.parametrize(
    ("entity", "rule", "status", "field", "message"),
    [
        (
            "offers.offer",
            {"read": "follows:status", "write": "none"},
            422,
            "read",
            "„status“ ist bei Angeboten kein Verweis, nach dem sich Rechte richten können. "
            "Möglich ist: Angebote von Kunden, die man sehen darf.",
        ),
        (
            "customers.customer",
            {"read": "all", "write": "follows:offer"},
            422,
            "write",
            "„offer“ ist bei Kunden kein Verweis, nach dem sich Rechte richten können. "
            "Hier gibt es keinen.",
        ),
        (
            "offers.offer",
            {"read": "everything", "write": "none"},
            422,
            "read",
            "„everything“ ist kein Recht, das es gibt.",
        ),
        (
            "offers.offer",
            {"read": "none", "write": "own"},
            422,
            "read",
            "Wer Angebote ändern darf, muss sie auch sehen dürfen.",
        ),
        (
            "offers.offer",
            {"read": "all", "write": "none", "hidden": ["profit"]},
            422,
            "hidden",
            "Angebote haben kein Feld „profit“, das sich verbergen ließe.",
        ),
        (
            "offers.offer_line",
            {"read": "all", "write": "all"},
            422,
            None,
            "Positionen haben keine eigenen Rechte: Wer Angebote sehen oder ändern darf, darf "
            "das auch bei ihnen.",
        ),
        (
            "offers.invoice",
            {"read": "all", "write": "all"},
            404,
            None,
            "Diese Daten gibt es nicht.",
        ),
    ],
)
def test_a_rule_must_fit_what_the_modules_declare(
    ask, passes, position_ids, entity, rule, status, field, message, log_titles
):
    anna = passes.person("Anna")
    for holder in (f"positions/{position_ids['Vertrieb']}", f"people/{anna.id}"):
        error = ask("PUT", f"/api/admin/{holder}/rules/{entity}", rule, status=status)["error"]
        assert (error["message"], error.get("field")) == (message, field)
    assert log_titles() == []


def test_the_rights_model_says_what_can_be_granted(ask):
    model = {module["module"]: module for module in ask("GET", "/api/admin/rights/model")}
    assert list(model) == ["customers", "offers", "visits"]
    assert model["offers"]["title"] == "Angebote"
    offer, line = model["offers"]["entities"]
    assert offer == {
        "entity": "offer",
        "label": {"one": "Angebot", "many": "Angebote"},
        "parent": None,
        "rules": ["none", "own", "team", "selected", "follows:customer", "all"],
        "labels": {
            "none": "nichts",
            "own": "nur eigene",
            "team": "eigene und die des Teams",
            "selected": "nur ausgewählte",
            "follows:customer": "Angebote von Kunden, die man sehen darf",
            "all": "alle",
        },
        **{
            key: {
                "none": "nichts",
                "own": "nur eigene",
                "team": "eigene und die des Teams",
                "selected": "nur ausgewählte",
                "follows:customer": "Angebote von Kunden, die man ändern darf",
                "all": "alle",
            }
            for key in ("write_labels", "create_labels", "delete_labels")
        },
        "sensitive": [{"field": "margin", "label": "Marge", "sensitivity": "financial"}],
    }
    assert line == {
        "entity": "offer_line",
        "label": {"one": "Position", "many": "Positionen"},
        "parent": "offer",
        "rules": [],
        "labels": {},
        "write_labels": {},
        "create_labels": {},
        "delete_labels": {},
        "sensitive": [],
    }
    customer = model["customers"]["entities"][0]
    assert customer["rules"] == ["none", "own", "team", "selected", "named:cared_by", "all"]
    visit = model["visits"]["entities"][0]
    named = "nur die, bei denen die Person als „Gastgeber“ eingetragen ist"
    assert visit["labels"]["named:host"] == named
    assert [field["field"] for field in customer["sensitive"]] == ["email", "phone"]


def test_a_persons_rights_name_where_each_grant_comes_from(ask, passes, position_ids, log_titles):
    anna = passes.person("Anna", positions=("Vertrieb", "Buchhaltung"))
    path = f"/api/admin/people/{anna.id}"
    ask(
        "PUT",
        f"/api/admin/positions/{position_ids['Vertrieb']}/rules/offers.offer",
        {"read": "team", "write": "own", "hidden": ["margin", "notes"]},
    )
    ask(
        "PUT",
        f"/api/admin/positions/{position_ids['Buchhaltung']}/rules/offers.offer",
        {"read": "all", "write": "none", "hidden": ["margin"]},
    )
    rights = ask("GET", f"{path}/rights")
    assert rights["person"]["name"] == "Anna"
    offers = next(entity for entity in rights["entities"] if entity["entity"] == "offers.offer")
    assert offers == {
        "entity": "offers.offer",
        "module": "offers",
        "label": {"one": "Angebot", "many": "Angebote"},
        "read": ["team", "all"],
        "write": ["own"],
        "create": ["own"],
        "delete": ["own"],
        "hidden": ["margin"],
        "text": "sehen: eigene und die des Teams und alle · ändern: nur eigene · verborgen: Marge",
        "sources": [
            {
                "from": "position",
                "name": "Buchhaltung",
                "read": "all",
                "write": "none",
                "create": None,
                "delete": None,
                "hidden": ["margin"],
                "text": "sehen: alle · ändern: nichts · verborgen: Marge",
            },
            {
                "from": "position",
                "name": "Vertrieb",
                "read": "team",
                "write": "own",
                "create": None,
                "delete": None,
                "hidden": ["margin", "notes"],
                "text": "sehen: eigene und die des Teams · ändern: nur eigene · "
                "verborgen: Marge, Notizen",
            },
        ],
    }
    assert rights["personal"] == {}

    # a personal rule adds to the positions: it also lifts what they hide
    personal = {"read": "selected", "write": "selected"}
    rights = ask("PUT", f"{path}/rules/offers.offer", personal)
    offers = next(entity for entity in rights["entities"] if entity["entity"] == "offers.offer")
    assert (offers["read"], offers["write"]) == (["team", "selected", "all"], ["own", "selected"])
    assert offers["hidden"] == []
    assert offers["sources"][-1]["from"] == "personal"
    assert rights["personal"] == {
        "offers.offer": {
            "read": "selected",
            "write": "selected",
            "create": None,
            "delete": None,
            "hidden": [],
            "text": "sehen: nur ausgewählte · ändern: nur ausgewählte",
        }
    }
    assert ask("GET", OFFERS, who=anna)["total"] == 0
    assert (
        "margin"
        in ask("GET", "/api/meta", who=anna)["modules"]["offers"]["entities"]["offer"]["fields"]
    )
    rights = ask("DELETE", f"{path}/rules/offers.offer")
    assert rights["personal"] == {}
    ask("DELETE", f"{path}/rules/offers.offer")
    assert log_titles()[:2] == [
        "Anna: eigene Rechte für Angebote geändert",
        "Anna: eigene Rechte für Angebote geändert",
    ]
    removed, added = ask("GET", "/api/admin/rights/log")[:2]
    assert (added["before"], added["after"]) == (
        None,
        "sehen: nur ausgewählte · ändern: nur ausgewählte",
    )
    assert (removed["before"], removed["after"], removed["entity"]) == (
        added["after"],
        None,
        "offers.offer",
    )


def test_selected_records_are_picked_per_person(ask, passes, position_ids, log_titles):
    anna = passes.person("Anna", positions=("Vertrieb",))
    ids = {
        name: ask("POST", CUSTOMERS, {"name": name}, status=201)["id"]
        for name in ("Adler AG", "Berg GmbH")
    }
    rule = f"/api/admin/positions/{position_ids['Vertrieb']}/rules/customers.customer"
    ask("PUT", rule, {"read": "selected", "write": "selected"})
    path = f"/api/admin/people/{anna.id}/selection/customers.customer"
    assert names(ask, anna) == set()
    picked = ask("PUT", path, {"ids": list(ids.values())})
    assert picked == {
        "records": [{"id": ids[name], "title": name} for name in ("Adler AG", "Berg GmbH")]
    }
    assert names(ask, anna) == {"Adler AG", "Berg GmbH"}
    rights = ask("GET", f"/api/admin/people/{anna.id}/rights")
    assert rights["selections"] == {"customers.customer": picked["records"]}
    ask("PUT", path, {"ids": [ids["Berg GmbH"]]})
    ask("PUT", path, {"ids": [ids["Berg GmbH"]]})
    assert names(ask, anna) == {"Berg GmbH"}
    newest = ask("GET", "/api/admin/rights/log")[0]
    assert (newest["title"], newest["before"], newest["after"]) == (
        "Anna: ausgewählte Kunden geändert",
        "Adler AG, Berg GmbH",
        "Berg GmbH",
    )
    assert log_titles().count("Anna: ausgewählte Kunden geändert") == 2
    gone = "Einen der ausgewählten Einträge gibt es nicht (mehr)."
    for wrong in (anna.id, "no-id"):
        answer = ask("PUT", path, {"ids": [wrong]}, status=422 if wrong == anna.id else 404)
        assert answer["error"]["message"] == gone
    line = f"/api/admin/people/{anna.id}/selection/offers.offer_line"
    assert ask("PUT", line, {"ids": []}, status=422)["error"]["message"].startswith("Positionen")
    assert names(ask, anna) == {"Berg GmbH"}


def test_teams_are_made_of_people(ask, passes, position_ids):
    anna, ben = passes.person("Anna", positions=("Vertrieb",)), passes.person("Ben")
    offer_rule = f"/api/admin/positions/{position_ids['Vertrieb']}/rules/offers.offer"
    ask("PUT", offer_rule, {"read": "team", "write": "none"})
    customer = ask("POST", CUSTOMERS, {"name": "Adler AG"}, status=201)["id"]
    ask("POST", OFFERS, {"customer": customer, "owner": ben.id}, status=201)
    assert ask("GET", OFFERS, who=anna)["total"] == 0

    team = ask("POST", "/api/admin/teams", {"name": "Nord", "members": [anna.id, ben.id]},
               status=201)  # fmt: skip
    assert team["members"] == [{"id": anna.id, "name": "Anna"}, {"id": ben.id, "name": "Ben"}]
    assert ask("GET", "/api/admin/teams") == [team]
    assert ask("GET", OFFERS, who=anna)["total"] == 1
    path = f"/api/admin/teams/{team['id']}"
    changed = ask("PATCH", path, {"name": "Süd", "members": [anna.id]})
    assert (changed["name"], changed["members"]) == ("Süd", [{"id": anna.id, "name": "Anna"}])
    assert ask("GET", OFFERS, who=anna)["total"] == 0
    for body, message in (
        ({"members": [team["id"]]}, "Eine der Personen gibt es nicht."),
        ({"name": ""}, "Wie heißt das Team?"),
    ):
        assert ask("PATCH", path, body, status=422)["error"]["message"] == message
    taken = ask("POST", "/api/admin/teams", {"name": "süd"}, status=422)["error"]["message"]
    assert taken == "Ein Team mit diesem Namen gibt es schon."
    ask("DELETE", path, status=204)
    ask("PATCH", path, {"name": "Ost"}, status=404)
    assert ask("GET", "/api/admin/teams") == []
    log = ask("GET", "/api/admin/rights/log")
    assert [(entry["title"], entry["before"], entry["after"]) for entry in log[:5]] == [
        ("Team „Süd“ gelöscht", "Anna", None),
        ("Team „Süd“: Mitglieder geändert", "Anna, Ben", "Anna"),
        ("Team „Nord“ heißt jetzt „Süd“", "Nord", "Süd"),
        ("Team „Nord“: Mitglieder geändert", "niemand", "Anna, Ben"),
        ("Neues Team „Nord“", None, "Nord"),
    ]


# What is open, as position -> module -> entities.
def still_open(opened: dict[str, Any]) -> dict[str, dict[str, list[str]]]:
    return {
        position["name"]: {
            module["module"]: [rule["entity"] for rule in module["rules"]]
            for module in position["modules"]
        }
        for position in opened["positions"]
    }


def test_what_modules_propose_waits_for_the_admin(ask, position_ids):
    opened = ask("GET", "/api/admin/rights/open")
    assert opened["hint"].startswith("Diese Rechte haben die Module selbst vorgeschlagen")
    # `visits` names a rule for Vertrieb only, so nothing is proposed for Buchhaltung there
    assert still_open(opened) == {
        "Buchhaltung": {"customers": ["customers.customer"], "offers": ["offers.offer"]},
        "Vertrieb": {
            "customers": ["customers.customer"],
            "offers": ["offers.offer"],
            "visits": ["visits.visit"],
        },
    }
    sales = opened["positions"][1]
    assert (sales["id"], sales["name"]) == (position_ids["Vertrieb"], "Vertrieb")
    assert sales["modules"][1] == {
        "module": "offers",
        "title": "Angebote",
        "rules": [
            {
                "entity": "offers.offer",
                "label": {"one": "Angebot", "many": "Angebote"},
                "read": "team",
                "write": "own",
                "create": None,
                "delete": None,
                "hidden": [],
                "text": "sehen: eigene und die des Teams · ändern: nur eigene",
            }
        ],
    }
    positions = {position["name"]: position for position in ask("GET", "/api/admin/positions")}
    assert positions["Vertrieb"]["rules"]["offers.offer"]["open"] is True

    # one step decides everything a module proposed for a position
    whole_module = [
        {"position": sales["id"], "entity": rule["entity"]} for rule in sales["modules"][1]["rules"]
    ]
    left = ask("POST", "/api/admin/rights/open/confirm", {"rules": whole_module})
    assert still_open(left)["Vertrieb"] == {
        "customers": ["customers.customer"],
        "visits": ["visits.visit"],
    }
    assert ask("POST", "/api/admin/rights/open/confirm", {"rules": whole_module}) == left
    # changing a proposal decides it as well
    ask("PUT", f"/api/admin/positions/{sales['id']}/rules/visits.visit", NOTHING)
    assert still_open(ask("GET", "/api/admin/rights/open")) == {
        "Buchhaltung": {"customers": ["customers.customer"], "offers": ["offers.offer"]},
        "Vertrieb": {"customers": ["customers.customer"]},
    }
    changed, kept = ask("GET", "/api/admin/rights/log")
    assert (kept["title"], kept["proposal"], kept["before"] == kept["after"]) == (
        "Rolle „Vertrieb“: Vorschlag für Angebote bestätigt",
        True,
        True,
    )
    assert (changed["title"], changed["proposal"]) == (
        "Rolle „Vertrieb“: Rechte für Besuche geändert",
        False,
    )
    missing = [{"position": sales["id"], "entity": "offers.invoice"}]
    ask("POST", "/api/admin/rights/open/confirm", {"rules": missing}, status=404)
    everything = [
        {"position": position["id"], "entity": rule["entity"]}
        for position in ask("GET", "/api/admin/rights/open")["positions"]
        for module in position["modules"]
        for rule in module["rules"]
    ]
    assert ask("POST", "/api/admin/rights/open/confirm", {"rules": everything})["positions"] == []


def test_view_as_reads_what_the_person_reads_and_writes_nothing(
    ask, api, boss, passes, position_ids, runtime_pool
):
    anna = passes.person("Anna", positions=("Vertrieb",))
    ben = passes.person("Ben", positions=("Buchhaltung",))
    sales = f"/api/admin/positions/{position_ids['Vertrieb']}/rules"
    ask("PUT", f"{sales}/customers.customer", {"read": "selected", "write": "selected"})
    ask(
        "PUT",
        f"{sales}/offers.offer",
        {"read": "follows:customer", "write": "own", "hidden": ["margin"]},
    )
    customers = [
        ask("POST", CUSTOMERS, {"name": name, "owner": owner}, status=201)["id"]
        for name, owner in (("Adler AG", anna.id), ("Berg GmbH", ben.id), ("Cramer KG", boss.id))
    ]
    offers = [
        ask("POST", OFFERS, {"customer": customer, "margin": "9", "owner": anna.id}, status=201)
        for customer in customers
    ]
    ask("PUT", f"/api/admin/people/{anna.id}/selection/customers.customer", {"ids": customers[:2]})

    for person in (anna, ben):
        viewing = passes.view_as(boss, person)
        for path in (CUSTOMERS, OFFERS, "/api/data/visits/visit", "/api/data/offers/offer_line"):
            seen, own = (api(who, "GET", f"{path}?sort=id") for who in (viewing, person))
            assert seen.status_code == own.status_code
            if own.status_code == 200:
                assert readable(seen.json()) == readable(own.json()), path
        meta, own = (ask("GET", "/api/meta", who=who) for who in (viewing, person))
        assert meta["me"] | {"view_as": None} == own["me"]
        assert meta["me"]["view_as"] == boss.id
        assert shown_fields(meta) == shown_fields(own)
    assert names(ask, passes.view_as(boss, anna)) == {"Adler AG", "Berg GmbH"}

    viewing = passes.view_as(boss, anna)
    own_offer = f"{OFFERS}/{offers[0]['id']}"
    assert ask("PATCH", own_offer, {"notes": "x"}, who=anna)["notes"] == "x"
    for method, path, body in (
        ("POST", CUSTOMERS, {"name": "Neu"}),
        ("PATCH", own_offer, {"notes": "y"}),
        ("DELETE", own_offer, None),
    ):
        ask(method, path, body, who=viewing, status=403)
    with transaction(runtime_pool, viewing.token) as conn:
        updated = conn.execute("update m_offers.offer set notes = 'z'").rowcount
        assert updated == 0
        with pytest.raises(errors.InsufficientPrivilege):
            conn.execute("insert into m_customers.customer (name) values ('Neu')")
    assert ask("GET", own_offer)["notes"] == "x"


def test_the_admin_reads_the_mail_the_organization_sent(ask, api, passes, owner_conn):
    for number in (1, 2, 3):
        owner_conn.execute(
            "insert into platform.mail (module, recipient, subject, text, html, status) "
            "values ('offers', %s, %s, 'Hallo', '<p>Hallo</p>', 'delivered')",
            (f"kunde{number}@example.test", f"Angebot {number}"),
        )
    mails = ask("GET", "/api/admin/mail")
    assert [mail["subject"] for mail in mails] == ["Angebot 3", "Angebot 2", "Angebot 1"]
    assert mails[0] | {"id": None, "created_at": None} == {
        "id": None,
        "created_at": None,
        "module": "offers",
        "to": "kunde3@example.test",
        "subject": "Angebot 3",
        "text": "Hallo",
        "html": "<p>Hallo</p>",
        "status": "delivered",
        "error": None,
        "about_entity": None,
        "about_id": None,
    }
    older = ask("GET", f"/api/admin/mail?limit=1&before={mails[0]['id']}")
    assert [mail["subject"] for mail in older] == ["Angebot 2"]


# „Nur der Innendienst legt Angebote an, löschen darf nur, wer es angelegt hat“: adding and deleting
# are set like changing, said only where they differ, and a person holds what the rule says.
def test_adding_and_deleting_are_set_apart_from_changing(ask, passes, position_ids, log_titles):
    sales = f"/api/admin/positions/{position_ids['Vertrieb']}/rules/offers.offer"
    rule = ask("PUT", sales, {"read": "all", "write": "all", "create": "none", "delete": "own"})
    assert (rule["create"], rule["delete"]) == ("none", "own")
    assert rule["text"] == "sehen: alle · ändern: alle · anlegen: nichts · löschen: nur eigene"
    assert log_titles()[0] == "Rolle „Vertrieb“: Rechte für Angebote geändert"
    anna = passes.person("Anna", positions=("Vertrieb",))
    rights = ask("GET", f"/api/admin/people/{anna.id}/rights")
    offers = next(entity for entity in rights["entities"] if entity["entity"] == "offers.offer")
    assert (offers["write"], offers["create"], offers["delete"]) == (["all"], [], ["own"])
    # left out again, both follow the write rule as before
    back = ask("PUT", sales, {"read": "all", "write": "own"})
    assert (back["create"], back["delete"], back["text"]) == (
        None,
        None,
        "sehen: alle · ändern: nur eigene",
    )


@pytest.mark.parametrize(
    ("rule", "field", "message"),
    [
        (
            {"read": "none", "write": "none", "create": "own"},
            "read",
            "Wer Angebote anlegen darf, muss sie auch sehen dürfen.",
        ),
        (
            {"read": "all", "write": "none", "delete": "mine"},
            "delete",
            "„mine“ ist kein Recht, das es gibt.",
        ),
    ],
)
def test_adding_and_deleting_are_checked_like_changing(ask, position_ids, rule, field, message):
    path = f"/api/admin/positions/{position_ids['Vertrieb']}/rules/offers.offer"
    error = ask("PUT", path, rule, status=422)["error"]
    assert (error["field"], error["message"]) == (field, message)


def test_admins_say_who_besides_them_may_use_a_connector(ask, passes):
    anna, ben = passes.person("Anna", positions=("Vertrieb",)), passes.person("Ben")
    path = "/api/admin/connectors/lexware/people"
    assert ask("GET", path) == {"connector": "lexware", "people": []}
    listed = ask("PUT", path, {"people": [ben.id, anna.id, anna.id]})
    assert listed["people"] == [{"id": anna.id, "name": "Anna"}, {"id": ben.id, "name": "Ben"}]
    assert ask("PUT", path, {"people": [anna.id]})["people"] == [{"id": anna.id, "name": "Anna"}]
    gone = ask("PUT", path, {"people": [str(uuid4())]}, status=422)["error"]["message"]
    assert gone == "Eine der Personen gibt es nicht."
    ask("GET", "/api/admin/connectors/Lexware/people", status=422)
    log = ask("GET", "/api/admin/rights/log")
    assert [(entry["title"], entry["before"], entry["after"]) for entry in log[:2]] == [
        ("Verbindung „lexware“: wer sie nutzen darf geändert", "Anna, Ben", "Anna"),
        ("Verbindung „lexware“: wer sie nutzen darf geändert", "nur Admins", "Anna, Ben"),
    ]


# A module the admins closed to all but some positions: the others find it nowhere, its own
# routes refuse them with a sentence, and its records stay what the data rights say, for the
# other modules' pages. Nothing stored is everyone, as before.
def test_admins_open_a_module_only_to_some_positions(ask, api, boss, passes, position_ids):
    anna, ben = passes.person("Anna", positions=("Vertrieb",)), passes.person("Ben")
    path, mine = "/api/admin/modules/visits", "/api/m/visits/mine"
    opened = {module["module"]: module for module in ask("GET", "/api/admin/modules")}
    assert (opened["visits"]["title"], opened["visits"]["positions"]) == ("Besuche", None)
    assert ask("GET", mine, who=ben)["person"] == "Ben"
    sales = position_ids["Vertrieb"]
    assert ask("PUT", path, {"positions": [sales]})["positions"] == [sales]
    refused = ask("GET", mine, who=ben, status=403)["error"]["message"]
    assert refused == CLOSED
    planned = {"params": {"name": "Kunde"}}
    for action in ("/api/actions/visits/plan_visit", "/api/actions/visits/plan_visit/preview"):
        assert ask("POST", action, planned, who=ben, status=403)["error"]["message"] == CLOSED
    assert ask("GET", mine, who=anna)["person"] == "Anna"
    for who in (ben, passes.view_as(boss, ben)):
        meta = ask("GET", "/api/meta", who=who)
        visits = meta["modules"]["visits"]
        assert (visits["closed"], visits["unlisted"]) == (True, True)
        assert visits["entities"]["visit"]["record_screen"] is None
        assert all(item["module"] != "visits" for g in meta["navigation"] for item in g["items"])
    ask("GET", "/api/data/visits/visit", who=ben)
    # no position left: only admins open it
    ask("PUT", path, {"positions": []})
    ask("GET", mine, who=anna, status=403)
    ask("GET", mine)
    ask("PUT", path, {"positions": None})
    assert ask("GET", mine, who=ben)["person"] == "Ben"
    gone = ask("PUT", path, {"positions": [str(uuid4())]}, status=422)["error"]["message"]
    assert gone == "Eine der Rollen gibt es nicht."
    ask("PUT", "/api/admin/modules/elsewhere", {"positions": None}, status=404)
    log = ask("GET", "/api/admin/rights/log")
    assert [(entry["title"], entry["before"], entry["after"]) for entry in log[:3]] == [
        ("Modul „Besuche“: wer es öffnet geändert", "nur Admins", "alle"),
        ("Modul „Besuche“: wer es öffnet geändert", "Vertrieb", "nur Admins"),
        ("Modul „Besuche“: wer es öffnet geändert", "alle", "Vertrieb"),
    ]
