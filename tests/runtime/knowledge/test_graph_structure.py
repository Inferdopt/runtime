from __future__ import annotations

import pytest
from foundation_support import REMOVE, changed

from module_platform.database.pool import transaction
from module_platform.database.sync import sync
from module_platform.graph.structure import Drift, build, diff, drift, from_database, rebuild


@pytest.fixture(scope="module")
def declared(fixture_manifests, fixture_capabilities):
    return build(fixture_manifests, fixture_capabilities)


@pytest.mark.parametrize(
    ("node", "kind", "label"),
    [
        ("module:offers", "module", "Angebote"),
        ("entity:offers.offer", "entity", "Angebote"),
        ("entity:customers.contact", "entity", "Ansprechpartner"),
        ("field:offers.offer.total", "field", "Summe"),
        ("action:offers.send_offer", "action", "Angebot senden"),
        ("event:offers.offer.sent", "event", "offers.offer.sent"),
        ("event:customers.customer.updated", "event", "customers.customer.updated"),
        ("screen:offers.pipeline", "screen", "Pipeline"),
        ("screen:customers.customer", "screen", "Kunde"),
        ("capability:customers.v1", "capability", "customers.v1"),
        ("connector:lexware", "connector", "lexware"),
    ],
)
def test_the_structure_names_what_the_manifests_declare(declared, node, kind, label):
    assert (declared.nodes[node].kind, declared.nodes[node].label) == (kind, label)


@pytest.mark.parametrize(
    "edge",
    [
        "module:offers owns entity:offers.offer",
        "entity:offers.offer owns entity:offers.offer_line",
        "entity:offers.offer has field:offers.offer.customer",
        "field:offers.offer.customer references entity:customers.customer",
        "field:offers.offer_line.amount depends_on field:offers.offer_line.quantity",
        "field:offers.offer.total depends_on field:offers.offer_line.amount",
        "field:customers.customer.contact_count depends_on entity:customers.contact",
        "action:offers.send_offer depends_on entity:offers.offer",
        "action:offers.send_offer depends_on field:offers.offer.status",
        "action:offers.send_offer writes field:offers.offer.sent_at",
        "action:offers.send_offer emits event:offers.offer.sent",
        "entity:offers.offer emits event:offers.offer.sent",
        "module:offers emits event:offers.offer.accepted",
        "module:offers listens event:customers.customer.updated",
        "entity:customers.customer emits event:customers.customer.updated",
        "module:offers provides capability:offers.v1",
        "module:offers requires capability:customers.v1",
        "capability:customers.v1 depends_on field:customers.customer.email",
        "capability:customers.v1 depends_on action:customers.create_customer",
        "capability:customers.v1 depends_on event:customers.customer.created",
        "module:offers uses connector:lexware",
        "screen:offers.offers uses field:offers.offer.status",
        "screen:offers.offer uses entity:offers.offer_line",
        "screen:offers.offer uses field:offers.offer_line.unit_price",
        "screen:offers.pipeline uses field:offers.offer.total",
        "screen:offers.overview uses entity:offers.offer",
    ],
)
def test_the_structure_links_what_depends_on_what(declared, edge):
    assert edge in declared.edges


def test_a_structure_survives_being_stored(declared):
    stored = type(declared).read(declared.document())
    assert stored == declared
    assert diff(stored, declared) == {
        "nodes": {"added": [], "removed": [], "changed": []},
        "edges": {"added": [], "removed": [], "changed": []},
    }


def test_the_synced_database_holds_what_is_declared(synced_org, owner_conn, declared):
    assert drift(declared, from_database(owner_conn)) == []


@pytest.mark.parametrize(
    ("change", "sentence"),
    [
        (
            "alter table m_offers.offer add column discount numeric",
            "In der Datenbank gibt es die Spalte m_offers.offer.discount, die kein Modul "
            "beschreibt und die nicht von der Plattform angelegt wurde.",
        ),
        (
            "create table m_offers.scratch (id uuid primary key)",
            "In der Datenbank gibt es die Tabelle m_offers.scratch, die kein Modul beschreibt "
            "und die nicht von der Plattform angelegt wurde.",
        ),
        (
            "alter table m_offers.offer drop column valid_until",
            "Das Feld „Gültig bis“ (offers.offer.valid_until) fehlt in der Datenbank.",
        ),
        (
            "alter table m_offers.offer alter column notes type varchar(50)",
            "Das Feld „Notizen“ (offers.offer.notes) hat in der Datenbank den Typ "
            "character varying(50) statt text.",
        ),
        (
            "alter table m_offers.offer drop constraint offer__customer_fkey",
            "Das Feld „Kunde“ (offers.offer.customer) ist in der Datenbank mit nichts "
            "verknüpft statt mit customers.customer.",
        ),
        (
            "drop table m_offers.offer_line cascade",
            "Für „Positionen“ (offers.offer_line) gibt es in der Datenbank keine Tabelle.",
        ),
    ],
)
def test_what_differs_from_the_manifests_is_said_plainly(
    synced_org, owner_conn, declared, change, sentence
):
    owner_conn.execute(change)
    assert sentence in drift(declared, from_database(owner_conn))


def test_a_database_that_differs_stops_the_rebuild(synced_org, owner_conn, fixture_manifests):
    owner_conn.execute("alter table m_offers.offer add column discount numeric")
    with pytest.raises(Drift) as refused:
        rebuild(owner_conn, fixture_manifests, "publish-1")
    assert "m_offers.offer.discount" in refused.value.problems[0]
    assert owner_conn.execute("select count(*) as n from graph.version").fetchone()["n"] == 0


def test_a_leftover_is_no_difference(synced_org, owner_conn, fixture_manifests):
    fewer = changed(fixture_manifests, [("offers", "entities.offer.fields.notes", REMOVE)])
    fewer = changed(fewer, [("offers", "screens.offer.sections.2", REMOVE)])
    assert drift(build(fewer), from_database(owner_conn)) == []


def test_a_rebuild_keeps_meaning_and_tells_what_changed(
    synced_org, owner_conn, fixture_manifests, fixture_capabilities, passes, runtime_pool
):
    first = rebuild(owner_conn, fixture_manifests, "publish-1", fixture_capabilities)
    assert first.diff["nodes"]["removed"] == []
    assert "entity:offers.offer" in first.diff["nodes"]["added"]
    with transaction(runtime_pool, passes.admin().token) as conn:
        for node in ("field:offers.offer.margin", "field:offers.offer.notes"):
            conn.execute(
                "update graph.node set curated = %s where id = %s",
                ('{"description": "Deckungsbeitrag in Prozent"}', node),
            )

    grown = changed(
        fixture_manifests,
        [
            ("offers", "entities.offer.fields.discount", {"type": "percent", "label": "Rabatt"}),
            ("offers", "entities.offer.fields.margin.label", "Spanne"),
            ("offers", "entities.offer.fields.notes", REMOVE),
            ("offers", "screens.offer.sections.2", REMOVE),
        ],
    )
    sync(owner_conn, grown)
    second = rebuild(owner_conn, grown, "publish-2", fixture_capabilities)

    assert second.diff["nodes"] == {
        "added": ["field:offers.offer.discount"],
        "removed": ["field:offers.offer.notes"],
        "changed": ["field:offers.offer.margin"],
    }
    assert second.diff["edges"]["added"] == ["entity:offers.offer has field:offers.offer.discount"]
    assert "screen:offers.offer uses field:offers.offer.notes" in second.diff["edges"]["removed"]
    assert [lost["id"] for lost in second.lost_meaning] == ["field:offers.offer.notes"]
    kept = owner_conn.execute(
        "select label, curated from graph.node where id = 'field:offers.offer.margin'"
    ).fetchone()
    assert kept == {"label": "Spanne", "curated": {"description": "Deckungsbeitrag in Prozent"}}
    stored = owner_conn.execute(
        "select publish_id, diff from graph.version order by number"
    ).fetchall()
    assert [row["publish_id"] for row in stored] == ["publish-1", "publish-2"]
    assert stored[1]["diff"]["lost_meaning"][0]["curated"] == {
        "description": "Deckungsbeitrag in Prozent"
    }


def test_positions_and_their_rights_come_from_the_rights_tables(
    synced_org, owner_conn, fixture_manifests
):
    rebuilt = rebuild(owner_conn, fixture_manifests, "publish-1")
    position = owner_conn.execute(
        "select id::text from platform.position where name = 'Vertrieb'"
    ).fetchone()["id"]
    assert rebuilt.structure.nodes[f"position:{position}"].label == "Vertrieb"
    can = rebuilt.structure.edges[f"position:{position} can entity:offers.offer"]
    assert can.props == {"read": "team", "write": "own"}
