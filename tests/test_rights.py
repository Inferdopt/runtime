from __future__ import annotations

import threading
import time
from collections.abc import Iterator
from dataclasses import dataclass, replace
from typing import Any
from uuid import UUID

import psycopg
import pytest
from foundation_support import Passes
from psycopg import errors
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from module_platform.database.pool import open_pool, transaction
from module_platform.database.sync import sync
from module_platform.manifest.loading import load_manifest
from module_platform.manifest.models import ORGANIZATION_SCOPE, ORGANIZATION_SETTINGS
from module_platform.rights.passes import sign_pass
from module_platform.rights.policies import followable

CUSTOMER, OFFER = "customers.customer", "offers.offer"
EVERYONE = {"anna", "ben", "cara"}


@dataclass
class World:
    pool: Any
    passes: Any
    admin: Any
    people: dict[str, Any]
    customers: dict[str, UUID]
    offers: dict[str, UUID]
    lines: dict[str, UUID]
    conn: Any = None

    # a savepoint per statement: a refused statement leaves the test's transaction usable
    def rows(self, who: Any, query: str, *params: Any) -> list[dict[str, Any]]:
        token = who if isinstance(who, str) else who.token
        with self.conn.transaction():
            self.conn.execute("select set_config('app.pass', %s, true)", (token,))
            return self.conn.execute(query, params or None).fetchall()

    def attempt(self, who: Any, query: str, *params: Any) -> str:
        try:
            return "done" if self.rows(who, query + " returning true", *params) else "nothing"
        except errors.InsufficientPrivilege:
            return "refused"

    def rule(
        self,
        entity: str,
        read: str,
        write: str = "none",
        position: str = "Tester",
        *,
        create: str | None = None,
        delete: str | None = None,
    ) -> None:
        self.rows(
            self.admin,
            'insert into platform.position_rule (position_id, entity, read, write, "create", '
            '"delete") select id, %s, %s, %s, %s, %s from platform.position where name = %s '
            "on conflict (position_id, entity) do update set read = excluded.read, "
            'write = excluded.write, "create" = excluded."create", "delete" = excluded."delete" '
            "returning entity",
            entity,
            read,
            write,
            create,
            delete,
            position,
        )

    def choose(self, who: Any, entity: str, record: UUID) -> None:
        self.rows(
            self.admin,
            "insert into platform.person_selection (person_id, entity, record_id) "
            "values (%s, %s, %s) returning entity",
            who.id,
            entity,
            record,
        )

    def seen(self, who: Any, table: str, records: dict[str, UUID]) -> set[str]:
        visible = {row["id"] for row in self.rows(who, f"select id from {table}")}
        return {name for name, record in records.items() if record in visible}


# People and records are created once; every test runs in one transaction that is rolled back.
@pytest.fixture
def world(shared_world: World) -> Iterator[World]:
    with shared_world.pool.connection() as conn, conn.transaction(force_rollback=True):
        yield replace(shared_world, conn=conn)


@pytest.fixture(scope="module")
def shared_world(shared_synced_org) -> Iterator[World]:
    with (
        psycopg.connect(
            shared_synced_org.owner_dsn, autocommit=True, row_factory=dict_row
        ) as owner,
        open_pool(shared_synced_org.runtime_dsn) as pool,
        pool.connection() as conn,
    ):
        yield _populated(World(pool, Passes(shared_synced_org, owner), None, {}, {}, {}, {}, conn))


def _populated(world: World) -> World:
    passes = world.passes
    admin = world.admin = passes.admin()
    people = {
        "anna": passes.person("Anna", positions=("Tester",), teams=("Nord",)),
        "ben": passes.person("Ben", positions=("Tester",), teams=("Nord",)),
        "cara": passes.person("Cara", positions=("Tester",), teams=("Süd",)),
    }
    world.people = people
    # each customer is cared for by the next person: Anna cares for Cara's
    for (name, person), carer in zip(people.items(), ("ben", "cara", "anna"), strict=True):
        world.customers[name] = world.rows(
            admin,
            "insert into m_customers.customer (name, owner, cared_by) values (%s, %s, %s) "
            "returning id",
            f"Firma {name}",
            person.id,
            people[carer].id,
        )[0]["id"]
    # an offer per person on their own customer, and one of Cara's on Anna's customer
    for name, (customer, owner) in {
        **{name: (name, name) for name in people},
        "cara_for_anna": ("anna", "cara"),
    }.items():
        world.offers[name] = world.rows(
            admin,
            "insert into m_offers.offer (number, customer, owner) values (%s, %s, %s) returning id",
            f"AN-{name}",
            world.customers[customer],
            people[owner].id,
        )[0]["id"]
        world.lines[name] = world.rows(
            admin,
            "insert into m_offers.offer_line (offer, description, quantity, unit_price) "
            "values (%s, 'Beratung', 2, 100) returning id",
            world.offers[name],
        )[0]["id"]
    return world


@pytest.mark.parametrize(
    ("rule", "expected"),
    [
        ("none", set()),
        ("own", {"anna"}),
        ("team", {"anna", "ben"}),
        ("selected", set()),
        ("named:cared_by", {"cara"}),
        ("all", EVERYONE),
        ("follows:customer", set()),
    ],
)
def test_the_read_rule_decides_which_rows_a_person_sees(world, rule, expected):
    world.rule(CUSTOMER, rule)
    assert world.seen(world.people["anna"], "m_customers.customer", world.customers) == expected


# An admin's choice of records for one person opens them to read, whatever the person's rules
# say; changing them takes a `selected` write rule, and taking the choice back closes them again.
@pytest.mark.parametrize("rule", ["none", "own", "selected", "named:cared_by"])
def test_records_chosen_for_a_person_are_theirs_to_read_until_the_choice_is_taken_back(world, rule):
    anna = world.people["anna"]
    world.rule(CUSTOMER, rule, rule if rule != "none" else "none")
    before = world.seen(anna, "m_customers.customer", world.customers)
    world.choose(anna, CUSTOMER, world.customers["ben"])
    assert world.seen(anna, "m_customers.customer", world.customers) == before | {"ben"}
    rename = "update m_customers.customer set name = 'Neu' where id = %s"
    changed = world.attempt(anna, rename, world.customers["ben"])
    assert changed == ("done" if rule == "selected" else "nothing")
    world.rows(
        world.admin,
        "delete from platform.person_selection where person_id = %s returning entity",
        anna.id,
    )
    assert world.seen(anna, "m_customers.customer", world.customers) == before


@pytest.mark.parametrize(
    ("customer_rule", "expected"),
    [("none", set()), ("own", {"anna", "cara_for_anna"}), ("all", {*EVERYONE, "cara_for_anna"})],
)
def test_offers_follow_their_customer_and_lines_follow_their_offer(world, customer_rule, expected):
    world.rule(CUSTOMER, customer_rule)
    world.rule(OFFER, "follows:customer")
    anna = world.people["anna"]
    assert world.seen(anna, "m_offers.offer", world.offers) == expected
    assert world.seen(anna, "m_offers.offer_line", world.lines) == expected


def test_without_a_team_the_team_rule_still_covers_own_records(world):
    anna = world.people["anna"]
    world.rule(CUSTOMER, "team")
    world.rows(
        world.admin,
        "delete from platform.team_member where person_id = %s returning person_id",
        anna.id,
    )
    assert world.seen(anna, "m_customers.customer", world.customers) == {"anna"}


def test_grants_from_positions_and_personal_rules_add_up(world):
    anna = world.people["anna"]
    world.rule(CUSTOMER, "own")
    assert world.seen(anna, "m_customers.customer", world.customers) == {"anna"}
    world.rows(world.admin, "insert into platform.position (name) values ('Zweite') returning id")
    world.rows(
        world.admin,
        "insert into platform.person_position (person_id, position_id) "
        "select %s, id from platform.position where name = 'Zweite' returning person_id",
        anna.id,
    )
    world.rule(CUSTOMER, "named:cared_by", position="Zweite")
    assert world.seen(anna, "m_customers.customer", world.customers) == {"anna", "cara"}
    world.rows(
        world.admin,
        "insert into platform.person_rule (person_id, entity, read) values (%s, %s, 'team') "
        "returning entity",
        anna.id,
        CUSTOMER,
    )
    assert world.seen(anna, "m_customers.customer", world.customers) == EVERYONE
    assert world.seen(world.people["ben"], "m_customers.customer", world.customers) == {"ben"}


UPDATE = "update m_offers.offer set notes = 'geändert' where id = %s"
DELETE = "delete from m_offers.offer where id = %s"
INSERT = "insert into m_offers.offer (number, customer, owner) values ('AN-neu', %s, %s)"


@pytest.mark.parametrize(
    ("rule", "statement", "target", "expected"),
    [
        ("none", UPDATE, "anna", "nothing"),
        ("none", DELETE, "anna", "nothing"),
        ("none", INSERT, "anna", "refused"),
        ("own", UPDATE, "anna", "done"),
        ("own", UPDATE, "ben", "nothing"),
        ("own", DELETE, "ben", "nothing"),
        ("own", DELETE, "anna", "done"),
        ("own", INSERT, "anna", "done"),
        ("own", INSERT, "ben", "refused"),
        ("team", UPDATE, "ben", "done"),
        ("team", UPDATE, "cara", "nothing"),
        ("team", INSERT, "ben", "done"),
        ("team", INSERT, "cara", "refused"),
        ("selected", UPDATE, "ben", "done"),
        ("selected", UPDATE, "anna", "nothing"),
        ("selected", INSERT, "anna", "refused"),
        ("all", DELETE, "cara", "done"),
        ("all", INSERT, "cara", "done"),
        ("follows:customer", UPDATE, "cara_for_anna", "done"),
        ("follows:customer", UPDATE, "ben", "nothing"),
        ("follows:customer", DELETE, "cara", "nothing"),
        ("follows:customer", INSERT, "anna", "done"),
        ("follows:customer", INSERT, "ben", "refused"),
    ],
)
def test_the_write_rule_decides_what_a_person_may_change(world, rule, statement, target, expected):
    anna = world.people["anna"]
    world.rule(CUSTOMER, "all", "own")
    world.rule(OFFER, "all", rule)
    world.rows(
        world.admin,
        "insert into platform.person_selection (person_id, entity, record_id) "
        "values (%s, %s, %s) returning entity",
        anna.id,
        OFFER,
        world.offers["ben"],
    )
    if statement is INSERT:
        owner = world.people[target]
        assert world.attempt(anna, statement, world.customers[target], owner.id) == expected
    else:
        assert world.attempt(anna, statement, world.offers[target]) == expected


# Adding and deleting apart from changing: "only this position adds", "only who added it deletes";
# without a rule of their own both follow the write rule (above).
@pytest.mark.parametrize(
    ("write", "create", "delete", "statement", "target", "expected"),
    [
        ("all", "none", None, INSERT, "anna", "refused"),
        ("all", "none", None, UPDATE, "ben", "done"),
        ("all", "none", None, DELETE, "ben", "done"),
        ("all", None, "own", DELETE, "ben", "nothing"),
        ("all", None, "own", DELETE, "anna", "done"),
        ("all", None, "own", UPDATE, "ben", "done"),
        ("all", None, "none", DELETE, "anna", "nothing"),
        ("none", "own", "none", INSERT, "anna", "done"),
        ("none", "own", "none", INSERT, "ben", "refused"),
        ("none", "own", "none", UPDATE, "anna", "nothing"),
        ("none", "own", "none", DELETE, "anna", "nothing"),
        ("own", "team", "team", INSERT, "ben", "done"),
        ("own", "team", "team", DELETE, "ben", "done"),
        ("own", "team", "team", UPDATE, "ben", "nothing"),
        ("own", "all", "follows:customer", DELETE, "cara_for_anna", "done"),
        ("own", "all", "follows:customer", DELETE, "ben", "nothing"),
    ],
)
def test_adding_and_deleting_are_decided_apart_from_changing(
    world, write, create, delete, statement, target, expected
):
    anna = world.people["anna"]
    world.rule(CUSTOMER, "all", "own")
    world.rule(OFFER, "all", write, create=create, delete=delete)
    if statement is INSERT:
        owner = world.people[target]
        assert world.attempt(anna, statement, world.customers[target], owner.id) == expected
    else:
        assert world.attempt(anna, statement, world.offers[target]) == expected


# Lines follow their offer's write rule for adding and deleting too, whatever its own `create` and
# `delete` say: changing the lines changes the offer.
@pytest.mark.parametrize(
    ("statement", "expected"),
    [
        ("insert into m_offers.offer_line (offer, description) values (%s, 'Neu')", "done"),
        ("delete from m_offers.offer_line where offer = %s", "done"),
    ],
)
def test_a_childs_lines_follow_the_write_rule_of_its_parent_not_its_create(
    world, statement, expected
):
    world.rule(OFFER, "all", "own", create="none", delete="none")
    assert world.attempt(world.people["anna"], statement, world.offers["anna"]) == expected


def test_seeing_as_someone_adds_and_deletes_nothing(world):
    world.rule(OFFER, "all", "all", create="all", delete="all")
    seeing = world.passes.view_as(world.admin, world.people["anna"])
    assert world.attempt(seeing, DELETE, world.offers["anna"]) == "nothing"
    owner = world.people["anna"]
    assert world.attempt(seeing, INSERT, world.customers["anna"], owner.id) == "refused"


LINE_INSERT = (
    "insert into m_offers.offer_line (offer, description, quantity, unit_price) "
    "select id, 'Neu', 1, 1 from m_offers.offer where id = %s"
)
LINE_UPDATE = "update m_offers.offer_line set quantity = 3 where offer = %s"
LINE_DELETE = "delete from m_offers.offer_line where offer = %s"


@pytest.mark.parametrize(
    ("rule", "statement", "target", "expected"),
    [
        ("own", LINE_INSERT, "anna", "done"),
        ("own", LINE_INSERT, "ben", "refused"),
        ("own", LINE_UPDATE, "anna", "done"),
        ("own", LINE_UPDATE, "ben", "nothing"),
        ("own", LINE_DELETE, "ben", "nothing"),
        ("team", LINE_DELETE, "ben", "done"),
        ("none", LINE_INSERT, "anna", "refused"),
        ("none", LINE_UPDATE, "anna", "nothing"),
        ("follows:customer", LINE_UPDATE, "cara_for_anna", "done"),
        ("follows:customer", LINE_INSERT, "cara", "refused"),
    ],
)
def test_a_child_may_be_changed_by_whoever_may_change_its_parent(
    world, rule, statement, target, expected
):
    world.rule(CUSTOMER, "all", "own")
    world.rule(OFFER, "all", rule)
    assert world.attempt(world.people["anna"], statement, world.offers[target]) == expected


def test_a_line_cannot_be_moved_to_an_offer_of_someone_else(world):
    world.rule(OFFER, "all", "own")
    move = "update m_offers.offer_line set offer = %s where id = %s"
    anna = world.people["anna"]
    assert world.attempt(anna, move, world.offers["ben"], world.lines["anna"]) == "refused"
    assert world.attempt(anna, move, world.offers["anna"], world.lines["ben"]) == "nothing"


CARE = "update m_customers.customer set cared_by = %s where id = %s"
NEW_CUSTOMER = "insert into m_customers.customer (name, cared_by) values ('Neu', %s)"


# „Kunden, die sie betreut“: what names her in the person field is hers to change, and stays so.
@pytest.mark.parametrize(
    ("statement", "values", "expected"),
    [
        (UPDATE.replace("m_offers.offer", "m_customers.customer"), ("cara",), "done"),
        (UPDATE.replace("m_offers.offer", "m_customers.customer"), ("anna",), "nothing"),
        (CARE, ("@anna", "cara"), "done"),
        (CARE, ("@ben", "cara"), "refused"),
        (CARE, ("@anna", "ben"), "nothing"),
        (NEW_CUSTOMER, ("@anna",), "done"),
        (NEW_CUSTOMER, ("@ben",), "refused"),
    ],
)
def test_a_person_field_rule_lets_her_change_what_names_her(world, statement, values, expected):
    world.rule(CUSTOMER, "named:cared_by", "named:cared_by")
    given = [
        world.people[value[1:]].id if value.startswith("@") else world.customers[value]
        for value in values
    ]
    statement = statement.replace("notes = 'geändert'", "city = 'Bonn'")
    assert world.attempt(world.people["anna"], statement, *given) == expected


def test_a_record_cannot_be_handed_to_someone_outside_the_rule(world):
    world.rule(OFFER, "all", "team")
    hand_over = "update m_offers.offer set owner = %s where id = %s"
    anna, offer = world.people["anna"], world.offers["anna"]
    assert world.attempt(anna, hand_over, world.people["cara"].id, offer) == "refused"
    assert world.attempt(anna, hand_over, world.people["ben"].id, offer) == "done"


@pytest.mark.parametrize("role", ["admin", "system"])
def test_admin_and_system_read_and_write_everything(world, role):
    who = world.admin if role == "admin" else world.passes.system()
    assert world.seen(who, "m_offers.offer", world.offers) == world.offers.keys()
    assert world.seen(who, "m_offers.offer_line", world.lines) == world.lines.keys()
    assert world.attempt(who, UPDATE, world.offers["cara"]) == "done"
    assert world.attempt(who, LINE_DELETE, world.offers["ben"]) == "done"
    assert world.attempt(who, DELETE, world.offers["ben"]) == "done"


def test_a_view_as_pass_counts_only_while_its_holder_is_an_admin_and_the_person_active(world):
    world.rule(CUSTOMER, "own")
    anna = world.people["anna"]
    viewer = world.passes.view_as(world.admin, anna)
    assert world.seen(viewer, "m_customers.customer", world.customers) == {"anna"}
    switch = "update platform.person set {} = %s where id = %s returning id"
    world.rows(world.admin, switch.format("active"), False, anna.id)
    assert world.seen(viewer, "m_customers.customer", world.customers) == set()
    world.rows(world.admin, switch.format("active"), True, anna.id)
    world.rows(world.admin, switch.format("admin"), False, world.admin.id)
    assert world.seen(viewer, "m_customers.customer", world.customers) == set()
    assert world.rows(viewer, "select auth.person() as person") == [{"person": None}]


def test_viewing_as_a_person_shows_what_they_see_and_writes_nothing(world):
    world.rule(CUSTOMER, "own", "own")
    world.rule(OFFER, "own", "own")
    viewer = world.passes.view_as(world.admin, world.people["anna"])
    assert world.seen(viewer, "m_customers.customer", world.customers) == {"anna"}
    assert world.rows(viewer, "select auth.is_admin() as admin, auth.person() as person") == [
        {"admin": False, "person": UUID(world.people["anna"].id)}
    ]
    assert world.attempt(viewer, UPDATE, world.offers["anna"]) == "nothing"
    assert world.attempt(viewer, LINE_UPDATE, world.offers["anna"]) == "nothing"
    insert = "insert into m_customers.customer (name) values ('Neu')"
    assert world.attempt(viewer, insert) == "refused"
    assert world.attempt(viewer, "insert into platform.team (name) values ('Neu')") == "refused"


def _tampered(world: World) -> str:
    body, signature = world.admin.token.split(".")
    return f"{body[:-2]}AA.{signature}"


@pytest.mark.parametrize(
    "token_of",
    [
        lambda world: "",
        lambda world: "not a pass",
        lambda world: "abc.def",
        _tampered,
        lambda world: world.admin.token.split(".")[0],
        lambda world: sign_pass(
            "another secret", org=world.passes.org.slug, admin=True, ttl_seconds=60
        ),
        lambda world: world.passes.sign(admin=True, org="elsewhere"),
        lambda world: world.passes.sign(admin=True, ttl_seconds=-1),
        lambda world: world.passes.sign(),
    ],
    ids=[
        "none",
        "text",
        "short",
        "tampered",
        "unsigned",
        "forged",
        "other org",
        "expired",
        "nobody",
    ],
)
def test_without_a_valid_pass_there_is_nothing_to_see_or_change(world, token_of):
    token = token_of(world)
    assert world.rows(
        token,
        "select auth.person() as person, auth.is_admin() as admin, auth.is_system() as system, "
        "auth.signed_in() as signed_in, auth.scopes('offers.offer', 'read') as scopes, "
        "(select count(*) from m_customers.customer) as customers, "
        "(select count(*) from m_offers.offer_line) as lines, "
        "(select count(*) from platform.person) as people",
    ) == [
        {
            "person": None,
            "admin": False,
            "system": False,
            "signed_in": False,
            "scopes": [],
            "customers": 0,
            "lines": 0,
            "people": 0,
        }
    ]
    with pytest.raises(errors.InsufficientPrivilege):
        world.rows(token, "insert into m_customers.customer (name) values ('Neu') returning id")
    assert world.rows(token, UPDATE + " returning id", world.offers["anna"]) == []


def test_the_pass_ends_with_its_transaction(world):
    with world.pool.connection() as conn:
        assert conn.execute("select count(*) as people from platform.person").fetchone() == {
            "people": 0
        }


@pytest.mark.parametrize(
    ("statement", "error"),
    [
        ("select * from auth.secret", errors.InsufficientPrivilege),
        ("update m_offers.offer set total = 1", errors.InsufficientPrivilege),
        ("update m_offers.offer set created_at = now()", errors.InsufficientPrivilege),
        ("update m_offers.offer_line set amount = 1", errors.GeneratedAlways),
        ("truncate m_offers.offer_line", errors.InsufficientPrivilege),
        ("alter table m_offers.offer disable row level security", errors.InsufficientPrivilege),
        ("drop policy can_read on m_offers.offer", errors.InsufficientPrivilege),
        ("create table m_offers.mine (id int)", errors.InsufficientPrivilege),
        ("create table public.mine (id int)", errors.InsufficientPrivilege),
        ("create temporary table mine (id int)", errors.InsufficientPrivilege),
        ("create schema mine", errors.InsufficientPrivilege),
        ("set row_security = off; select * from m_offers.offer", errors.InsufficientPrivilege),
        ("select auth.stamp()", errors.Error),
        (
            "create or replace function auth.is_admin() returns boolean language sql as 'select "
            "true'",
            errors.InsufficientPrivilege,
        ),
    ],
)
def test_the_runtime_role_cannot_step_around_the_rules(world, statement, error):
    with pytest.raises(error):
        world.rows(world.admin, statement)


def test_the_runtime_role_cannot_become_the_owner(world):
    owner = world.passes.owner_conn.execute("select current_user as name").fetchone()["name"]
    with pytest.raises(errors.InsufficientPrivilege):
        world.rows(
            world.admin, psycopg.sql.SQL("set role {}").format(psycopg.sql.Identifier(owner))
        )


def test_the_database_stamps_who_wrote(world):
    world.rule(CUSTOMER, "all", "all")
    anna, ben = world.people["anna"], world.people["ben"]
    created = world.rows(
        anna,
        "insert into m_customers.customer (name, created_by, updated_by) values ('Neu', %s, %s) "
        "returning id, created_by, updated_by, owner",
        ben.id,
        ben.id,
    )[0]
    assert {created["created_by"], created["updated_by"], created["owner"]} == {UUID(anna.id)}
    updated = world.rows(
        ben,
        "update m_customers.customer set city = 'Kiel', created_by = %s where id = %s "
        "returning created_by, updated_by, owner",
        ben.id,
        created["id"],
    )[0]
    assert updated == {
        "created_by": UUID(anna.id),
        "updated_by": UUID(ben.id),
        "owner": UUID(anna.id),
    }


def test_the_system_names_the_person_it_acts_for(world):
    anna = world.people["anna"]
    created = world.rows(
        world.passes.system(),
        "insert into m_customers.customer (name, created_by, updated_by) values ('Neu', %s, %s) "
        "returning created_by, updated_by, owner",
        anna.id,
        anna.id,
    )
    assert created == [
        {"created_by": UUID(anna.id), "updated_by": UUID(anna.id), "owner": UUID(anna.id)}
    ]


def test_people_read_the_directory_and_only_their_own_rights(world):
    world.rule(CUSTOMER, "own")
    world.rule(OFFER, "all", position="Vertrieb")
    anna = world.people["anna"]
    counts = (
        "select (select count(*) from platform.person) as people, "
        "(select count(*) from platform.team) as teams, "
        "(select array_agg(name order by name) from platform.position) as positions, "
        "(select array_agg(distinct entity order by entity) from platform.position_rule) as rules, "
        "(select count(*) from platform.person_position) as held, "
        "(select count(*) from platform.person_selection) as selections"
    )
    assert world.rows(anna, counts) == [
        {
            "people": 4,
            "teams": 2,
            "positions": ["Tester"],
            "rules": [CUSTOMER],
            "held": 1,
            "selections": 0,
        }
    ]
    assert world.rows(world.people["ben"], counts)[0]["selections"] == 0
    everything = world.rows(world.admin, counts)[0]
    assert everything["held"] == 3
    assert everything["positions"] == ["Buchhaltung", "Tester", "Vertrieb"]


@pytest.mark.parametrize(
    "statement",
    [
        "insert into platform.person (name, email) values ('Neu', 'neu@example.test')",
        "update platform.person set name = 'Anders'",
        "delete from platform.team",
        "insert into platform.person_position (person_id, position_id) "
        "select p.id, o.id from platform.person p, platform.position o where o.name = 'Vertrieb'",
        "update platform.position_rule set read = 'all', write = 'all'",
        "insert into platform.person_rule (person_id, entity, read) "
        "select id, 'offers.offer', 'all' from platform.person",
        "insert into platform.setting (scope, key, value) values ('platform', 'x', '1')",
        "insert into platform.change_log (title) values ('Neu')",
    ],
)
def test_only_admin_and_system_write_platform_tables(world, statement):
    assert world.attempt(world.people["anna"], statement) in ("refused", "nothing")
    assert world.rows(world.admin, statement + " returning true as done")


CIRCLE = """
module: circle
title: Kreis
description: Bezüge im Kreis.
version: 1.0.0
entities:
  folder:
    label: {one: Ordner, many: Ordner}
    title: "{name}"
    fields:
      name: {type: text}
      inside: {type: ref, to: folder}
      cover: {type: ref, to: sheet}
      shelf: {type: ref, to: shelf}
  sheet:
    label: {one: Blatt, many: Blätter}
    title: "{name}"
    fields:
      name: {type: text}
      folder: {type: ref, to: folder}
  shelf:
    label: {one: Regal, many: Regale}
    title: "{name}"
    fields:
      name: {type: text}
rights:
  default: {read: all, write: all}
  positions:
    Leser: {shelf: {read: all, write: all}}
"""


def test_references_in_a_circle_are_not_followed_and_break_nothing(
    org, owner_conn, passes, runtime_pool, tmp_path
):
    (tmp_path / "module.yaml").write_text(CIRCLE)
    manifests = {"circle": load_manifest(tmp_path / "module.yaml")}
    assert followable(manifests) == {
        "circle.folder": {"shelf": "circle.shelf"},
        "circle.sheet": {},
        "circle.shelf": {},
    }
    reader = passes.person("Rita", positions=("Leser",))
    sync(owner_conn, manifests)
    admin = passes.admin()
    with transaction(runtime_pool, admin.token) as conn:
        shelf = conn.execute(
            "insert into m_circle.shelf (name) values ('A') returning id"
        ).fetchone()
        outer = conn.execute(
            "insert into m_circle.folder (name, shelf) values ('außen', %s) returning id",
            (shelf["id"],),
        ).fetchone()
        conn.execute(
            "insert into m_circle.folder (name, inside) values ('innen', %s)", (outer["id"],)
        )
        conn.execute(
            "update platform.position_rule set read = %s where entity = 'circle.folder'",
            ("follows:inside",),
        )
    with transaction(runtime_pool, reader.token) as conn:
        assert conn.execute("select name from m_circle.folder").fetchall() == []
        assert len(conn.execute("select name from m_circle.shelf").fetchall()) == 1
    with transaction(runtime_pool, admin.token) as conn:
        conn.execute(
            "update platform.position_rule set read = %s where entity = 'circle.folder'",
            ("follows:shelf",),
        )
    with transaction(runtime_pool, reader.token) as conn:
        assert conn.execute("select name from m_circle.folder").fetchall() == [{"name": "außen"}]


def test_the_organization_profile_is_read_by_all_and_written_by_admins(world):
    insert = "insert into platform.setting (scope, key, value) values ('organization', %s, %s)"
    for key in ORGANIZATION_SETTINGS:
        assert world.attempt(world.admin, insert, key, Jsonb(f"Wert {key}")) == "done"
    anna = world.people["anna"]
    profile = world.rows(
        anna, "select key from platform.setting where scope = %s", ORGANIZATION_SCOPE
    )
    assert [row["key"] for row in profile] == list(ORGANIZATION_SETTINGS)
    assert world.attempt(anna, insert, "name", Jsonb("Andere GmbH")) == "refused"
    assert world.attempt(anna, "update platform.setting set value = '\"x\"'") == "nothing"
    for key, value in (("slogan", Jsonb("x")), ("name", Jsonb(5)), ("name", Jsonb({"de": "x"}))):
        with pytest.raises(errors.CheckViolation):
            world.rows(world.admin, insert + " returning key", key, value)
    assert world.attempt(world.admin, insert.replace("'organization'", "'offers'"), "x", Jsonb(5))


# A revoke counts from the next statement on, whatever pass is still valid: the pass names who
# asks, never what they may. Readers keep asking with one pass signed before the revoke; nothing
# that starts after the revoke is committed sees a row, and a transaction that began before sees
# none from its next statement on.
def test_a_revoke_holds_from_the_next_statement_while_requests_run(
    synced_org, owner_conn, passes, runtime_pool
):
    owner_conn.execute("insert into platform.position (name) values ('Prüfung')")
    owner_conn.execute(
        "insert into platform.position_rule (position_id, entity, read) "
        "select id, 'customers.customer', 'all' from platform.position where name = 'Prüfung'"
    )
    owner_conn.execute("insert into m_customers.customer (name) values ('Adler AG'), ('Berg KG')")
    paula = passes.person("Paula", positions=("Prüfung",))
    count = "select count(*) as n from m_customers.customer"
    seen: list[tuple[float, int]] = []
    stop = threading.Event()

    def read() -> None:
        while not stop.is_set():
            started = time.monotonic()
            with transaction(runtime_pool, paula.token) as conn:
                seen.append((started, conn.execute(count).fetchone()["n"]))

    with transaction(runtime_pool, paula.token) as held:
        assert held.execute(count).fetchone()["n"] == 2
        readers = [threading.Thread(target=read) for _ in range(4)]
        for reader in readers:
            reader.start()
        time.sleep(0.3)
        owner_conn.execute("delete from platform.person_position where person_id = %s", (paula.id,))
        done = time.monotonic()
        time.sleep(0.3)
        stop.set()
        for reader in readers:
            reader.join()
        assert held.execute(count).fetchone()["n"] == 0
    after = [n for started, n in seen if started > done]
    assert after and set(after) == {0}
    assert {n for started, n in seen if started < done} >= {2}
