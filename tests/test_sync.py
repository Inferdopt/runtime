from __future__ import annotations

import sys
import threading
import time
from decimal import Decimal
from typing import Any

import psycopg
import pytest
from foundation_support import REMOVE, changed
from psycopg import sql

from module_platform.data.errors import Invalid
from module_platform.data.records import Records
from module_platform.data.schema import Schema
from module_platform.data.session import Session, Setup, Wire
from module_platform.database.introspect import read_structure
from module_platform.database.pool import transaction
from module_platform.database.sync import SyncError, SyncRefused, plan, sync
from module_platform.settings import load_settings

LINE = "entities.offer_line.fields"
OFFER = "entities.offer.fields"
NOTE = {
    "label": {"one": "Notiz", "many": "Notizen"},
    "title": "{text}",
    "fields": {"text": {"type": "text", "required": True}, "about": {"type": "ref", "to": "offer"}},
}


def test_the_tables_follow_the_manifests(shared_synced_org):
    with psycopg.connect(shared_synced_org.owner_dsn) as conn:
        tables = read_structure(conn)
    assert list(tables) == [
        "m_customers.contact",
        "m_customers.customer",
        "m_offers.offer",
        "m_offers.offer_line",
    ]
    offer, line = tables["m_offers.offer"], tables["m_offers.offer_line"]
    assert {name: (c.type, c.nullable, c.default) for name, c in offer.columns.items()} == {
        "id": ("uuid", False, "uuidv7()"),
        "created_at": ("timestamp with time zone", False, "now()"),
        "created_by": ("uuid", True, None),
        "updated_at": ("timestamp with time zone", False, "now()"),
        "updated_by": ("uuid", True, None),
        "owner": ("uuid", True, None),
        "number": ("text", False, None),
        "customer": ("uuid", False, None),
        "status": ("text", True, "'draft'::text"),
        "valid_until": ("date", True, None),
        "sent_at": ("timestamp with time zone", True, None),
        "total": ("numeric(14,2)", True, "0"),
        "margin": ("numeric(7,2)", True, None),
        "notes": ("text", True, None),
    }
    assert {
        name: (c.type, c.nullable, c.default, c.generated) for name, c in line.columns.items()
    } | {
        "id": 0,
        "created_at": 0,
        "created_by": 0,
        "updated_at": 0,
        "updated_by": 0,
        "owner": 0,
    } == {
        **dict.fromkeys(("id", "created_at", "created_by", "updated_at", "updated_by", "owner"), 0),
        "offer": ("uuid", False, None, None),
        "description": ("text", False, None, None),
        "quantity": ("numeric(18,6)", True, "1", None),
        "unit_price": ("numeric(14,2)", True, None, None),
        "amount": ("numeric(14,2)", True, None, "(quantity * unit_price)"),
    }
    assert {
        (k.column, k.target, k.on_delete, k.validated) for k in offer.foreign_keys.values()
    } == {
        ("customer", "m_customers.customer", "restrict", True),
        ("created_by", "platform.person", "no action", True),
        ("updated_by", "platform.person", "no action", True),
        ("owner", "platform.person", "no action", True),
    }
    assert [
        (k.column, k.target, k.on_delete) for k in line.foreign_keys.values() if k.column == "offer"
    ] == [("offer", "m_offers.offer", "cascade")]
    assert {(index.columns, index.unique) for index in offer.indexes.values()} == {
        (("id",), True),
        (("number",), True),
        (("customer",), False),
        (("owner",), False),
        (("created_at",), False),
    }
    assert (("offer",), False) in {(index.columns, index.unique) for index in line.indexes.values()}
    assert list(offer.checks.values()) == [
        "CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'accepted'::text, "
        "'declined'::text])))"
    ]
    assert line.triggers == ["rollup_delete", "rollup_insert", "rollup_update", "stamp"]
    assert offer.row_security and sorted(offer.policies.values()) == [
        "delete",
        "insert",
        "select",
        "update",
    ]


def test_syncing_again_changes_nothing(synced_org, owner_conn, fixture_manifests):
    assert plan(owner_conn, fixture_manifests).items == ()
    report = sync(owner_conn, fixture_manifests)
    assert (report.applied, report.leftovers, report.notes) == ((), (), ())


def test_the_first_plan_says_what_is_new_and_what_waits_for_the_admin(
    org, owner_conn, fixture_manifests
):
    planned = plan(owner_conn, fixture_manifests)
    kinds = {item.what: item.kind for item in planned.items}
    assert kinds["New table for offers.offer."] == "additive"
    assert kinds["Keep total of offers.offer up to date from offers.offer_line."] == "additive"
    assert kinds["Vertrieb on offers.offer: read team, write own."] == "significant"
    assert planned.significant and not planned.refused and not planned.leftovers
    assert read_structure(owner_conn) == {}


def column(conn: psycopg.Connection[Any], table: str, name: str) -> Any:
    return read_structure(conn)[table].columns.get(name)


@pytest.mark.parametrize(
    ("changes", "applied", "kind", "shape"),
    [
        (
            [("offers", f"{OFFER}.discount", {"type": "percent"})],
            "New field offers.offer.discount.",
            "additive",
            ("numeric(7,2)", True, None),
        ),
        (
            [("offers", f"{OFFER}.contact", {"type": "text", "required": True})],
            "New field offers.offer.contact.",
            "additive",
            ("text", True, None),
        ),
        (
            [
                (
                    "offers",
                    f"{OFFER}.kind",
                    {"type": "text", "required": True, "default": "standard"},
                )
            ],
            "New field offers.offer.kind.",
            "additive",
            ("text", False, "'standard'::text"),
        ),
        (
            [("offers", f"{OFFER}.due", {"type": "date", "default": "today"})],
            "New field offers.offer.due.",
            "additive",
            ("date", True, None),
        ),
        (
            [
                (
                    "offers",
                    f"{OFFER}.booked",
                    {"type": "datetime", "default": "now", "required": True},
                )
            ],
            "New field offers.offer.booked.",
            "additive",
            ("timestamp with time zone", True, None),
        ),
        (
            [("customers", "entities.customer.fields.helper", {"type": "person", "default": "me"})],
            "New field customers.customer.helper.",
            "additive",
            ("uuid", True, None),
        ),
        (
            [("offers", f"{OFFER}.word", {"type": "text", "default": "today"})],
            "New field offers.offer.word.",
            "additive",
            ("text", True, "'today'::text"),
        ),
        (
            [("offers", f"{OFFER}.seen", {"type": "bool", "default": False})],
            "New field offers.offer.seen.",
            "additive",
            ("boolean", True, "false"),
        ),
        (
            [
                (
                    "offers",
                    f"{LINE}.net",
                    {"type": "money", "formula": "round(quantity * unit_price / 1.19, 2)"},
                )
            ],
            "New field offers.offer_line.net.",
            "additive",
            ("numeric(14,2)", True, None),
        ),
        (
            [("offers", f"{LINE}.description.type", "longtext")],
            "Change the field offers.offer_line.description.",
            "additive",
            ("text", False, None),
        ),
        (
            [("offers", f"{OFFER}.status.default", "sent")],
            "Change the field offers.offer.status.",
            "additive",
            ("text", True, "'sent'::text"),
        ),
        (
            [("offers", f"{OFFER}.status.default", None)],
            "Change the field offers.offer.status.",
            "additive",
            ("text", True, None),
        ),
        (
            [("offers", f"{OFFER}.number.required", False)],
            "Change the field offers.offer.number.",
            "additive",
            ("text", True, None),
        ),
        (
            [("offers", f"{LINE}.amount.formula", "quantity * unit_price * 2")],
            "Change the field offers.offer_line.amount.",
            "significant",
            ("numeric(14,2)", True, None),
        ),
    ],
)
def test_a_changed_manifest_grows_the_table(
    synced_org, owner_conn, fixture_manifests, changes, applied, kind, shape
):
    manifests = changed(fixture_manifests, changes)
    planned = plan(owner_conn, manifests)
    # a field people may write also changes the grants of its table, and a person field the
    # policies that may name it (`named:`) and those that follow its entity
    module, path, _ = changes[0]
    entity, _, name = path.removeprefix("entities.").split(".")[:3]
    grants = "Set who may read and write "
    links = ("Link ", "Check that every ", grants)
    found = [(i.what, i.kind) for i in planned.items if not i.what.startswith(links)]
    assert found == [(applied, kind)]
    policies = {i.what: i.kind for i in planned.items if i.what.startswith(grants)}
    assert set(policies.values()) <= {"additive"}
    assert not policies or f"{grants}{module}.{entity}." in policies
    sync(owner_conn, manifests)
    found = column(owner_conn, f"m_{module}.{entity}", name)
    assert (found.type, found.nullable, found.default) == shape
    assert plan(owner_conn, manifests).items == ()


def test_a_required_field_added_later_stays_optional_and_the_plan_says_so(
    synced_org, owner_conn, fixture_manifests
):
    manifests = changed(
        fixture_manifests, [("offers", f"{OFFER}.contact", {"type": "text", "required": True})]
    )
    assert sync(owner_conn, manifests).notes == (
        "`contact` of `offers.offer` is required, but its column stays optional because existing "
        "records have no value; the data layer asks for it on every write.",
    )


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        (
            [("offers", f"{OFFER}.margin.type", "text")],
            "`margin` of `offers.offer` changes from percent to text; a field's type never "
            "changes (only text to longtext and int to decimal). Add a new field instead.",
        ),
        (
            [("offers", f"{OFFER}.notes.type", "int")],
            "`notes` of `offers.offer` changes from longtext to int",
        ),
        (
            [("offers", f"{OFFER}.customer.to", "offer")],
            "`customer` of `offers.offer` changes from ref to customers.customer to ref to "
            "offers.offer",
        ),
        (
            [
                (
                    "offers",
                    f"{OFFER}.status.options",
                    [
                        {"value": "draft", "label": "Entwurf"},
                        {"value": "sent", "label": "Gesendet"},
                    ],
                )
            ],
            "`status` of `offers.offer` loses the option `accepted`, `declined`; options can "
            "only be added",
        ),
        (
            [("offers", f"{LINE}.amount", {"type": "money"})],
            "`amount` of `offers.offer_line` cannot become or stop being a formula or rollup. "
            "Add a new field instead.",
        ),
        (
            [("offers", f"{LINE}.unit_price", {"type": "money", "formula": "quantity * 2"})],
            "`unit_price` of `offers.offer_line` cannot become or stop being a formula or rollup.",
        ),
        (
            [("offers", f"{OFFER}.total", {"type": "money"})],
            "`total` of `offers.offer` cannot become or stop being a formula or rollup.",
        ),
        (
            [("customers", "entities.customer.fields.contact_count.type", "decimal")],
            "`contact_count` of `customers.customer` cannot become a decimal while it is computed",
        ),
        (
            [("offers", f"{OFFER}.notes.type", "text")],
            "`notes` of `offers.offer` changes from longtext to text",
        ),
        (
            [("offers", "entities.offer_line.parent", None), ("offers", f"{OFFER}.total", REMOVE)],
            "`offers.offer_line` no longer names its parent `offer`; an entity's parent never "
            "changes. Declare a new entity instead.",
        ),
        (
            [
                ("customers", "entities.customer.parent", "contact"),
                ("customers", "entities.contact.parent", None),
                ("customers", "entities.customer.fields.contact_count", REMOVE),
                ("customers", "rights.positions", {}),
            ],
            "`customers.customer` already has records without a parent; an entity cannot gain "
            "the parent `contact` later.",
        ),
        (
            [("offers", f"{OFFER}.customer.to", "customers.client")],
            "`customer` of `offers.offer` references `customers.client`, which no module declares.",
        ),
        (
            [("offers", f"{OFFER}.xmin", {"type": "int"})],
            "`xmin` of `offers.offer` is a reserved name; give the field another name.",
        ),
        (
            [("offers", f"{LINE}.amount.formula", "quantity >")],
            "The formula of `amount` of `offers.offer_line` cannot be used: A value is expected",
        ),
        (
            [("offers", f"{OFFER}.total.rollup.entity", "offer")],
            "`total` of `offers.offer` must sum up a field of one of its child entities, or with "
            "`via` of an entity whose ref field points here.",
        ),
    ],
)
def test_what_would_change_or_lose_data_is_refused(
    synced_org, owner_conn, fixture_manifests, changes, expected
):
    manifests = changed(fixture_manifests, changes)
    before = read_structure(owner_conn)
    assert any(expected in reason for reason in plan(owner_conn, manifests).refused)
    with pytest.raises(SyncRefused) as raised:
        sync(owner_conn, manifests)
    assert raised.value.plan.refused
    assert read_structure(owner_conn) == before


def test_a_column_nobody_declared_is_not_adopted(synced_org, owner_conn, fixture_manifests):
    owner_conn.execute("alter table m_offers.offer add column discount numeric")
    manifests = changed(fixture_manifests, [("offers", f"{OFFER}.discount", {"type": "percent"})])
    assert plan(owner_conn, manifests).refused == (
        "The table of `offers.offer` already has a column `discount` that no module declared; "
        "give the field another name.",
    )


def test_what_is_no_longer_declared_stays_as_a_leftover(
    synced_org, owner_conn, fixture_manifests, passes, runtime_pool
):
    manifests = changed(
        {"customers": fixture_manifests["customers"], "offers": fixture_manifests["offers"]},
        [
            ("offers", f"{LINE}.description", REMOVE),
            ("offers", f"{OFFER}.notes", REMOVE),
            ("offers", "entities.offer_line.title", "{quantity}"),
            ("offers", "screens", {}),
            ("offers", "navigation", None),
        ],
    )
    del manifests["customers"]
    manifests = changed(
        manifests,
        [
            ("offers", f"{OFFER}.customer", REMOVE),
            ("offers", "requires", []),
            ("offers", "events.listens", []),
        ],
    )
    report = sync(owner_conn, manifests)
    assert report.leftovers == (
        "The table m_customers.contact is not declared any more; it stays as it is.",
        "The table m_customers.customer is not declared any more; it stays as it is.",
        "The column m_offers.offer.customer is not declared any more; it stays as it is.",
        "The column m_offers.offer.notes is not declared any more; it stays as it is.",
        "The column m_offers.offer_line.description is not declared any more; it stays as it is.",
    )
    assert report.applied == (
        "Set who may read and write offers.offer.",
        "Set who may read and write offers.offer_line.",
        "The undeclared column m_offers.offer.customer no longer has to be filled.",
        "The undeclared column m_offers.offer_line.description no longer has to be filled.",
    )
    with transaction(runtime_pool, passes.admin().token) as conn:
        offer = conn.execute(
            "insert into m_offers.offer (number) values ('AN-1') returning id"
        ).fetchone()
        conn.execute(
            "insert into m_offers.offer_line (offer, quantity) values (%s, 1)", (offer["id"],)
        )
    assert sync(owner_conn, manifests).applied == ()


def test_a_new_entity_and_a_new_module_arrive_with_links_and_rules(
    synced_org, owner_conn, fixture_manifests, passes
):
    passes.person("Lea", positions=("Lager",))
    owner_conn.execute(
        "update platform.position_rule set read = 'none' "
        "where entity = 'offers.offer' and position_id = (select id from platform.position where "
        "name = 'Vertrieb')"
    )
    notes = (
        fixture_manifests["offers"]
        .model_copy(update={"module": "notes", "provides": (), "requires": ("offers.v1",)})
        .model_dump(mode="json")
    )
    notes |= {
        "entities": {
            "note": {
                **NOTE,
                "fields": {**NOTE["fields"], "about": {"type": "ref", "to": "offers.offer"}},
            }
        },
        "actions": {},
        "events": {},
        "screens": {},
        "navigation": None,
        "schedules": [],
        "rights": {"default": {"read": "team", "write": "own"}},
    }
    manifests = changed(fixture_manifests, [("offers", "entities.memo", NOTE)])
    manifests["notes"] = type(manifests["offers"]).model_validate(notes)
    report = sync(owner_conn, manifests)
    assert report.applied == (
        "New schema m_notes.",
        "New table for offers.memo.",
        "New table for notes.note.",
        "Link offers.memo.about to offers.offer.",
        "Check that every offers.memo.about names an existing record.",
        "Link notes.note.about to offers.offer.",
        "Check that every notes.note.about names an existing record.",
        "Set who may read and write offers.memo.",
        "Set who may read and write notes.note.",
        # the default goes to the positions a module names, so a module naming none stays
        # with the admins, and Lager, which no module names, gets nothing new
        "Buchhaltung on offers.memo: read own, write own.",
        "Vertrieb on offers.memo: read own, write own.",
    )
    rules = owner_conn.execute(
        "select p.name, r.entity, r.read, r.write from platform.position_rule r "
        "join platform.position p on p.id = r.position_id where p.name in ('Vertrieb', 'Lager') "
        "order by 1, 2"
    ).fetchall()
    assert [tuple(rule.values()) for rule in rules] == [
        ("Vertrieb", "customers.customer", "all", "all"),
        ("Vertrieb", "offers.memo", "own", "own"),
        ("Vertrieb", "offers.offer", "none", "own"),
    ]
    assert plan(owner_conn, manifests).items == ()


def test_choices_grow_and_numbers_widen_with_their_data(
    synced_org, owner_conn, fixture_manifests, passes, runtime_pool
):
    admin = passes.admin()
    with_rank = changed(
        fixture_manifests, [("customers", "entities.customer.fields.rank", {"type": "int"})]
    )
    sync(owner_conn, with_rank)
    with transaction(runtime_pool, admin.token) as conn:
        customer = conn.execute(
            "insert into m_customers.customer (name, rank) values ('Müller', 3) returning id"
        ).fetchone()["id"]
        with pytest.raises(psycopg.errors.CheckViolation), conn.transaction():
            conn.execute(
                "insert into m_offers.offer (number, customer, status) values ('AN-1', %s, 'lost')",
                (customer,),
            )
    options = [
        *fixture_manifests["offers"].model_dump(mode="json")["entities"]["offer"]["fields"][
            "status"
        ]["options"],
        {"value": "lost", "label": "Verloren"},
    ]
    grown = changed(
        with_rank,
        [
            ("offers", f"{OFFER}.status.options", options),
            ("customers", "entities.customer.fields.rank.type", "decimal"),
        ],
    )
    assert sync(owner_conn, grown).applied == (
        "Change the field customers.customer.rank.",
        "Change the field offers.offer.status.",
    )
    with transaction(runtime_pool, admin.token) as conn:
        conn.execute(
            "insert into m_offers.offer (number, customer, status) values ('AN-1', %s, 'lost')",
            (customer,),
        )
        rank = conn.execute(
            "update m_customers.customer set rank = rank + 0.5 returning rank"
        ).fetchone()
    assert rank == {"rank": Decimal("3.500000")}
    assert sync(owner_conn, grown).applied == ()


def test_unique_is_added_only_without_duplicates_and_dropped_when_no_longer_declared(
    synced_org, owner_conn, fixture_manifests, passes, runtime_pool
):
    unique = changed(
        fixture_manifests,
        [
            ("customers", "entities.customer.fields.email.unique", True),
            ("offers", f"{OFFER}.number.unique", False),
        ],
    )
    with transaction(runtime_pool, passes.admin().token) as conn:
        for _ in range(2):
            conn.execute(
                "insert into m_customers.customer (name, email) values ('A', 'a@example.test')"
            )
    assert plan(owner_conn, unique).refused == (
        "`email` of `customers.customer` cannot become unique: records already share a value.",
    )
    owner_conn.execute("update m_customers.customer set email = id::text")
    assert sync(owner_conn, unique).applied == (
        "Keep customers.customer.email unique.",
        "offers.offer.number no longer has to be unique.",
    )
    indexes = read_structure(owner_conn)
    assert indexes["m_customers.customer"].indexes["customer__email_key"].unique
    assert "offer__number_key" not in indexes["m_offers.offer"].indexes


STEPS = [
    (
        "insert into m_offers.offer_line (offer, description, quantity, unit_price) values "
        "(%(a)s, 'x', 2, 100), (%(a)s, 'y', 1, 50.50), (%(b)s, 'z', 3, 10)",
        ("250.50", "30.00"),
    ),
    ("update m_offers.offer_line set quantity = 4 where description = 'x'", ("450.50", "30.00")),
    ("update m_offers.offer_line set offer = %(b)s where description = 'y'", ("400.00", "80.50")),
    ("update m_offers.offer_line set unit_price = null where description = 'x'", ("0.00", "80.50")),
    ("delete from m_offers.offer_line where description = 'z'", ("0.00", "50.50")),
    ("delete from m_offers.offer_line", ("0.00", "0.00")),
]


def test_a_rollup_follows_its_children(synced_org, passes, runtime_pool):
    admin = passes.admin()
    with transaction(runtime_pool, admin.token) as conn:
        customer = conn.execute(
            "insert into m_customers.customer (name) values ('Müller') returning id"
        ).fetchone()
        offers = {
            name: conn.execute(
                "insert into m_offers.offer (number, customer) values (%s, %s) returning id, total",
                (name, customer["id"]),
            ).fetchone()
            for name in ("a", "b")
        }
        assert {offer["total"] for offer in offers.values()} == {Decimal("0.00")}
        ids = {name: offer["id"] for name, offer in offers.items()}
        for statement, expected in STEPS:
            conn.execute(statement, ids)
            totals = conn.execute("select total from m_offers.offer order by number").fetchall()
            assert tuple(str(row["total"]) for row in totals) == expected, statement
        conn.execute(
            "insert into m_customers.contact (customer, name) values (%s, 'Eva'), (%s, 'Jan')",
            [customer["id"]] * 2,
        )
        counted = conn.execute("select contact_count from m_customers.customer").fetchone()
        assert counted == {"contact_count": 2}
        conn.execute(
            "insert into m_offers.offer_line (offer, description) values (%(a)s, 'x')", ids
        )
        conn.execute("delete from m_offers.offer where id = %(a)s", ids)
        assert conn.execute("select count(*) as lines from m_offers.offer_line").fetchone() == {
            "lines": 0
        }


# Lines written at the same moment by many people: the total holds every one of them, also
# when a writer's statement began before the others had committed.
def test_lines_written_at_the_same_moment_all_count_in_the_total(synced_org, passes, admin_dsn):
    admin = passes.admin()
    writers = 12
    with psycopg.connect(synced_org.runtime_dsn) as conn:
        conn.execute("select set_config('app.pass', %s, false)", (admin.token,))
        customer = conn.execute(
            "insert into m_customers.customer (name) values ('Müller') returning id"
        ).fetchone()[0]
        offer = conn.execute(
            "insert into m_offers.offer (number, customer) values ('AN-1', %s) returning id",
            (customer,),
        ).fetchone()[0]
    started, failed = threading.Barrier(writers), []

    def write() -> None:
        try:
            with psycopg.connect(synced_org.runtime_dsn) as conn, conn.transaction():
                conn.execute("select set_config('app.pass', %s, true)", (admin.token,))
                started.wait(10)
                conn.execute(
                    "insert into m_offers.offer_line (offer, description, quantity, unit_price) "
                    "values (%s, 'x', 1, 1.10)",
                    (offer,),
                )
                time.sleep(0.3)
        except Exception as error:
            failed.append(error)

    threads = [threading.Thread(target=write) for _ in range(writers)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(30)
    assert failed == []
    with psycopg.connect(synced_org.owner_dsn) as owner:
        total = owner.execute("select total from m_offers.offer where id = %s", (offer,))
        assert total.fetchone()[0] == Decimal("1.10") * writers


def test_a_rollup_kept_by_an_earlier_platform_is_replaced_and_recomputed(
    synced_org, owner_conn, fixture_manifests
):
    customer = owner_conn.execute(
        "insert into m_customers.customer (name) values ('Müller') returning id"
    ).fetchone()["id"]
    owner_conn.execute(
        "insert into m_offers.offer (number, customer, total) values ('AN-1', %s, 7)", (customer,)
    )
    owner_conn.execute(
        "create or replace function m_offers.offer_line__rollup() returns trigger "
        "language plpgsql as $$ begin return null; end $$"
    )
    planned = plan(owner_conn, fixture_manifests).items
    assert [(item.kind, item.what) for item in planned] == [
        ("additive", "Keep total of offers.offer up to date from offers.offer_line.")
    ]
    sync(owner_conn, fixture_manifests)
    assert owner_conn.execute("select total from m_offers.offer").fetchone()["total"] == 0
    assert plan(owner_conn, fixture_manifests).items == ()


def test_a_person_changes_the_total_only_through_the_lines(
    synced_org, passes, runtime_pool, owner_conn
):
    owner_conn.execute(
        "update platform.position_rule set read = 'own', write = 'own' where entity = "
        "'offers.offer'"
    )
    seller = passes.person("Anna", positions=("Vertrieb",))
    with transaction(runtime_pool, seller.token) as conn:
        customer = conn.execute(
            "insert into m_customers.customer (name) values ('Müller') returning id"
        ).fetchone()
        offer = conn.execute(
            "insert into m_offers.offer (number, customer) values ('AN-1', %s) returning id",
            (customer["id"],),
        ).fetchone()
        conn.execute(
            "insert into m_offers.offer_line (offer, description, quantity, unit_price) values "
            "(%s, 'x', 2, 100)",
            (offer["id"],),
        )
        assert conn.execute("select total, updated_by::text from m_offers.offer").fetchone() == {
            "total": Decimal("200.00"),
            "updated_by": seller.id,
        }


def test_a_changed_rollup_is_significant_and_recomputed(
    synced_org, owner_conn, fixture_manifests, passes, runtime_pool
):
    with transaction(runtime_pool, passes.admin().token) as conn:
        customer = conn.execute(
            "insert into m_customers.customer (name) values ('Müller') returning id"
        ).fetchone()
        offer = conn.execute(
            "insert into m_offers.offer (number, customer) values ('AN-1', %s) returning id",
            (customer["id"],),
        ).fetchone()
        conn.execute(
            "insert into m_offers.offer_line (offer, description, quantity, unit_price) values "
            "(%s, 'x', 2, 100), (%s, 'y', 5, 1)",
            (offer["id"], offer["id"]),
        )
    manifests = changed(
        fixture_manifests,
        [
            (
                "offers",
                f"{OFFER}.total.rollup",
                {"entity": "offer_line", "field": "unit_price", "op": "max"},
            ),
            (
                "offers",
                f"{OFFER}.lines",
                {"type": "int", "rollup": {"entity": "offer_line", "op": "count"}},
            ),
        ],
    )
    planned = plan(owner_conn, manifests)
    assert [(item.what, item.kind) for item in planned.items] == [
        ("New field offers.offer.lines.", "additive"),
        ("Keep total, lines of offers.offer up to date from offers.offer_line.", "significant"),
    ]
    sync(owner_conn, manifests)
    with transaction(runtime_pool, passes.admin().token) as conn:
        assert conn.execute("select total, lines from m_offers.offer").fetchone() == {
            "total": Decimal("100.00"),
            "lines": 2,
        }
        conn.execute("delete from m_offers.offer_line where description = 'x'")
        assert conn.execute("select total, lines from m_offers.offer").fetchone() == {
            "total": Decimal("1.00"),
            "lines": 1,
        }
    assert plan(owner_conn, manifests).items == ()


def test_a_rule_the_admin_set_survives_and_a_deleted_table_guard_returns(
    synced_org, owner_conn, fixture_manifests
):
    owner_conn.execute("update platform.position_rule set read = 'own', hidden_fields = '{margin}'")
    owner_conn.execute("drop policy can_delete on m_offers.offer")
    owner_conn.execute("alter table m_customers.customer disable row level security")
    assert sync(owner_conn, fixture_manifests).applied == (
        "Set who may read and write customers.customer.",
        "Set who may read and write offers.offer.",
    )
    rules = owner_conn.execute(
        "select distinct read, hidden_fields from platform.position_rule"
    ).fetchall()
    assert rules == [{"read": "own", "hidden_fields": ["margin"]}]


@pytest.fixture
def fast_settings(monkeypatch):
    def use(**values: int) -> None:
        database = load_settings().database.model_copy(update=values)
        settings = load_settings().model_copy(update={"database": database})
        # the package exports the function `sync` under the module's name
        monkeypatch.setattr(sys.modules[sync.__module__], "load_settings", lambda: settings)

    return use


@pytest.mark.parametrize(("retries", "succeeds"), [(0, False), (8, True)])
def test_a_locked_table_is_waited_for_and_then_given_up(
    synced_org, owner_conn, fixture_manifests, fast_settings, retries, succeeds
):
    fast_settings(lock_timeout_ms=50, statement_retries=retries, retry_wait_ms=30)
    manifests = changed(fixture_manifests, [("offers", f"{OFFER}.discount", {"type": "percent"})])
    release = threading.Event()

    def hold() -> None:
        with psycopg.connect(synced_org.owner_dsn) as other:
            other.execute("lock table m_offers.offer in access exclusive mode")
            locked.set()
            release.wait(0.3 if succeeds else 5)

    locked = threading.Event()
    holder = threading.Thread(target=hold)
    holder.start()
    locked.wait(5)
    try:
        if succeeds:
            assert sync(owner_conn, manifests).applied[0] == "New field offers.offer.discount."
        else:
            with pytest.raises(SyncError, match="The table stayed locked by others"):
                sync(owner_conn, manifests)
    finally:
        release.set()
        holder.join()
    assert (column(owner_conn, "m_offers.offer", "discount") is not None) == succeeds


def test_sync_also_works_on_a_connection_that_is_not_autocommit(org, fixture_manifests):
    with psycopg.connect(org.owner_dsn) as conn:
        assert len(sync(conn, fixture_manifests).applied) > 20
    with psycopg.connect(org.owner_dsn) as conn:
        assert len(read_structure(conn)) == 4


def test_a_word_as_default_is_left_to_the_data_layer_also_where_it_once_was_a_column_default(
    synced_org, owner_conn, fixture_manifests
):
    assert column(owner_conn, "m_customers.customer", "cared_by").default is None
    manifests = changed(
        fixture_manifests, [("offers", f"{OFFER}.due", {"type": "date", "default": "today"})]
    )
    sync(owner_conn, manifests)
    # what the first version of sync left behind
    owner_conn.execute("alter table m_offers.offer alter column due set default current_date")
    remembered = column(owner_conn, "m_offers.offer", "due").comment.replace("null", '"today"', 1)
    owner_conn.execute(
        sql.SQL("comment on column m_offers.offer.due is {}").format(sql.Literal(remembered))
    )
    assert sync(owner_conn, manifests).applied == ("Change the field offers.offer.due.",)
    assert column(owner_conn, "m_offers.offer", "due").default is None
    assert sync(owner_conn, manifests).applied == ()


# PostgreSQL cuts every name after 63 bytes; an entity may be named with 48 letters.
def test_the_names_of_a_long_entitys_rules_and_rollups_survive_postgresqls_limit(
    synced_org, owner_conn, fixture_manifests, passes, runtime_pool
):
    long = "a" * 48
    entity = {
        "label": {"one": "Lang", "many": "Lange"},
        "title": "{name}",
        "fields": {
            "name": {"type": "text", "required": True},
            "hours": {"type": "decimal"},
            "total": {
                "type": "decimal",
                "rollup": {
                    "entity": f"{long[:-1]}b",
                    "field": "hours",
                    "op": "sum",
                    "via": "whole",
                },
            },
        },
        "rules": [
            {"check": "hours > 0", "message": "Mehr als null Stunden."},
            {"unique": ["name", "hours"]},
        ],
    }
    part = {
        "label": {"one": "Teil", "many": "Teile"},
        "title": "{name}",
        "fields": {
            "name": {"type": "text"},
            "hours": {"type": "decimal"},
            "whole": {"type": "ref", "to": long},
        },
    }
    manifests = changed(
        fixture_manifests,
        [("offers", f"entities.{long}", entity), ("offers", f"entities.{long[:-1]}b", part)],
    )
    sync(owner_conn, manifests)
    assert plan(owner_conn, manifests).items == ()
    admin = passes.admin()
    setup = Setup(Schema(manifests), {}, load_settings().data, passes.system().token)
    with transaction(runtime_pool, admin.token) as conn:
        session = Session(setup, Wire(conn, admin.token), admin.token)
        records = Records(session, setup.schema.entity(f"offers.{long}"))
        with pytest.raises(Invalid, match=r"Mehr als null Stunden\."):
            records.create({"name": "x", "hours": 0})
    loosened = changed(manifests, [("offers", f"entities.{long}.rules", entity["rules"][1:])])
    assert [item.what for item in plan(owner_conn, loosened).items] == [
        f"A rule of offers.{long} is no longer kept."
    ]
