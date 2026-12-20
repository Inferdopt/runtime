from __future__ import annotations

from typing import Any

import pytest
from psycopg import errors

from module_platform.database.pool import transaction
from module_platform.rights.admin import ADMINS_ONLY, BEYOND, NOT_YOURS

pytest_plugins = ["admin_support"]

# App A brought offers and visits; app B brought customers, which A's modules only use.
BROUGHT = {"offers": "a", "visits": "a", "customers": "b"}
OWN_RULE = {"read": "own", "write": "own"}
ALL_RULE = {"read": "all", "write": "all"}


@pytest.fixture
def mara(passes, owner_conn):
    managing = passes.person("Mara")
    for module, app in BROUGHT.items():
        owner_conn.execute(
            "insert into platform.module_app (module, app) values (%s, %s)", (module, app)
        )
    owner_conn.execute(
        "insert into platform.app_manager (app, person_id) values ('a', %s)", (managing.id,)
    )
    return managing


@pytest.fixture
def anna(passes):
    return passes.person("Anna", positions=("Vertrieb",), teams=("Nord",))


# What a manager of app A may decide, and what only an admin may: (path, method, body, status for
# Mara, the sentence she gets, status for the admin).
DECISIONS = [
    ("/positions/{Vertrieb}/rules/offers.offer", "PUT", ALL_RULE, 200, None, 200),
    ("/positions/{Vertrieb}/rules/customers.customer", "PUT", OWN_RULE, 403, "Kunden", 200),
    (
        "/positions",
        "POST",
        {"name": "X", "rules": {"customers.customer": OWN_RULE}},
        403,
        "Kunden",
        201,
    ),
    ("/positions", "POST", {"name": "Y", "rules": {"visits.visit": OWN_RULE}}, 201, None, 201),
    ("/positions/{Vertrieb}", "PATCH", {"name": "Verkauf"}, 403, "Vertrieb", 200),
    ("/positions/{Buchhaltung}", "DELETE", None, 403, "Buchhaltung", 204),
    ("/people/{anna}", "PATCH", {"positions": []}, 403, "Vertrieb", 200),
    ("/people/{mara}", "PATCH", {"positions": ["Vertrieb"]}, 403, "Vertrieb", 200),
    ("/people/{anna}", "PATCH", {"teams": []}, 403, ADMINS_ONLY, 200),
    ("/people/{anna}", "PATCH", {"admin": True}, 403, ADMINS_ONLY, 200),
    ("/people/{anna}", "PATCH", {"active": False}, 403, ADMINS_ONLY, 200),
    ("/people/{anna}/rules/offers.offer", "PUT", ALL_RULE, 200, None, 200),
    ("/people/{mara}/rules/customers.customer", "PUT", ALL_RULE, 403, "Kunden", 200),
    ("/people/{anna}/rules/customers.customer", "DELETE", None, 403, "Kunden", 200),
    ("/people/{mara}/selection/customers.customer", "PUT", {"ids": []}, 403, "Kunden", 200),
    ("/teams", "GET", None, 403, ADMINS_ONLY, 200),
    ("/organization", "GET", None, 403, ADMINS_ONLY, 200),
    ("/mail", "GET", None, 403, ADMINS_ONLY, 200),
]


@pytest.mark.parametrize(("path", "method", "body", "status", "said", "admin"), DECISIONS)
def test_a_manager_decides_the_rights_of_their_apps_modules_and_nothing_else(
    ask, boss, mara, anna, position_ids, path, method, body, status, said, admin
):
    filled = "/api/admin" + path.format(**position_ids, anna=anna.id, mara=mara.id)
    answer = ask(method, filled, body, who=mara, status=status)
    if said == ADMINS_ONLY:
        assert answer["error"]["message"] == said
    elif said in position_ids:
        assert answer["error"]["message"] == BEYOND.format(name=said)
    elif said:
        assert answer["error"]["message"] == NOT_YOURS.format(many=said)
    else:
        return
    ask(method, filled, body, who=boss, status=admin)


def _rules_shown(positions: list[dict[str, Any]]) -> set[str]:
    return {key for position in positions for key in position["rules"]}


def test_a_manager_reads_only_the_rights_on_their_apps_modules(ask, boss, mara, anna):
    assert _rules_shown(ask("GET", "/api/admin/positions", who=mara)) == {
        "offers.offer",
        "visits.visit",
    }
    assert "customers.customer" in _rules_shown(ask("GET", "/api/admin/positions"))
    modules = [each["module"] for each in ask("GET", "/api/admin/rights/model", who=mara)]
    assert modules == ["offers", "visits"]
    rights = ask("GET", f"/api/admin/people/{anna.id}/rights", who=mara)
    assert [entity["entity"] for entity in rights["entities"]] == ["offers.offer", "visits.visit"]
    opened = ask("GET", "/api/admin/rights/open", who=mara)["positions"]
    assert {module["module"] for p in opened for module in p["modules"]} <= {"offers", "visits"}
    # someone who manages nothing is no steward
    ask("GET", "/api/admin/positions", who=anna, status=403)


# Mara may do everything in her app's modules; customers, which they use, she sees by her
# positions only, and she cannot give herself more there.
def test_a_manager_cannot_widen_their_own_access_to_another_apps_modules(ask, mara):
    def reads() -> set[str]:
        modules = ask("GET", "/api/meta", who=mara)["modules"]
        return {
            name
            for name, module in modules.items()
            if any(entity["can"]["read"] for entity in module["entities"].values())
        }

    assert reads() == {"offers", "visits"}
    made = ask(
        "POST", "/api/admin/positions", {"name": "Außendienst", "rules": {}}, who=mara, status=201
    )
    ask("PATCH", f"/api/admin/people/{mara.id}", {"positions": ["Außendienst"]}, who=mara)
    rule = f"/api/admin/positions/{made['id']}/rules/customers.customer"
    ask("PUT", rule, ALL_RULE, who=mara, status=403)
    assert reads() == {"offers", "visits"}
    assert ask("GET", "/api/data/customers/customer", who=mara) == {"items": [], "total": 0}


# The database holds the same line without the API: statements as Mara's pass on the runtime's
# connection. `None`: refused; a number: the rows it touched.
STATEMENTS = [
    ("update platform.position_rule set read = 'all' where entity = 'customers.customer'", 0),
    ("update platform.position_rule set read = 'all' where entity = 'offers.offer'", 2),
    (
        "insert into platform.person_position (person_id, position_id) "
        "select (select auth.person()), id from platform.position where name = 'Vertrieb'",
        None,
    ),
    (
        "insert into platform.position_rule (position_id, entity, read, write) "
        "select id, 'customers.order', 'all', 'all' from platform.position where name = 'Vertrieb'",
        None,
    ),
    ("delete from platform.person_position", 0),
    ("update platform.person set admin = true where id = (select auth.person())", 0),
    (
        "insert into platform.app_manager (app, person_id) values ('b', (select auth.person()))",
        None,
    ),
    ("delete from platform.module_app", 0),
    ("select * from platform.position_rule where entity = 'customers.customer'", 0),
]


@pytest.mark.parametrize(("statement", "touched"), STATEMENTS)
def test_the_database_keeps_a_manager_to_their_apps_modules(
    synced_org, runtime_pool, mara, anna, statement, touched
):
    with transaction(runtime_pool, mara.token) as conn:
        if touched is None:
            with pytest.raises(errors.InsufficientPrivilege):
                conn.execute(statement)
            return
        assert conn.execute(statement).rowcount == touched


# The rights log names who was made an admin and how the rules of every app changed: a manager
# reads what they did themselves and what touches their apps' modules.
def test_a_manager_reads_the_rights_log_of_their_apps_modules_only(
    ask, boss, mara, anna, position_ids, synced_org, runtime_pool
):
    rules = "/api/admin/positions/{}/rules/{}"
    ask("PUT", rules.format(position_ids["Vertrieb"], "customers.customer"), OWN_RULE)
    ask("PATCH", f"/api/admin/people/{anna.id}", {"admin": True})
    ask("PUT", rules.format(position_ids["Vertrieb"], "offers.offer"), ALL_RULE)
    ask("PUT", f"/api/admin/people/{anna.id}/rules/visits.visit", OWN_RULE, who=mara)
    seen = [entry["title"] for entry in ask("GET", "/api/admin/rights/log", who=mara)]
    assert seen == [
        "Anna: eigene Rechte für Besuche geändert",
        "Rolle „Vertrieb“: Rechte für Angebote geändert",
    ]
    assert len(ask("GET", "/api/admin/rights/log")) == 4
    with transaction(runtime_pool, mara.token) as conn:
        assert conn.execute("select count(*) from platform.change_log").fetchone()["count"] == 2


# The settings of a module are changed by an admin and by who manages the app that brought it,
# effective at once and written to the activity log; a manager of another app neither sees nor
# changes them, and the database holds the same line.
def test_who_manages_the_app_changes_its_modules_settings(
    ask, mara, passes, runtime, runtime_pool, owner_conn
):
    shown = ask("GET", "/api/admin/settings", who=mara)
    assert [entry["module"] for entry in shown] == ["offers", "visits"]
    kept = ask("PUT", "/api/admin/settings/visits", {"reminder_days": "5"}, who=mara)
    assert {s["key"]: s["value"] for s in kept["settings"]}["reminder_days"] == 5
    with runtime.session(mara.token) as session:
        assert session.module_settings("visits")["reminder_days"] == 5
    logged = owner_conn.execute(
        "select person, module, attrs from activity.event where type = 'settings.changed'"
    ).fetchone()
    assert (str(logged["person"]), logged["module"]) == (mara.id, "visits")
    assert logged["attrs"]["changes"] == {"reminder_days": {"before": 2, "after": 5}}
    anna = passes.person("Anna")
    ask("PUT", "/api/admin/settings/visits", {"reminder_days": "1"}, who=anna, status=403)
    with transaction(runtime_pool, mara.token) as conn, pytest.raises(errors.InsufficientPrivilege):
        conn.execute(
            "insert into platform.setting (scope, key, value) values ('organization', 'name', "
            "'\"X\"')"
        )
