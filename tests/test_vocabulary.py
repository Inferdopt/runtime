from __future__ import annotations

from typing import Any

import pytest
from foundation_support import changed

from module_platform.database import sync
from module_platform.manifest.models import EntityRights
from module_platform.rights import vocabulary

CATALOG = {"catalog": "customers", "version": "1.0.0"}
TAKEN = [("customers", "origin", CATALOG)]
CUSTOMER, OFFER = "customers.customer", "offers.offer"


def _rules(owner_conn) -> dict[tuple[str, str], tuple[str, str]]:
    rows = owner_conn.execute(
        "select p.name, r.entity, r.read, r.write from platform.position_rule r "
        "join platform.position p on p.id = r.position_id"
    ).fetchall()
    return {(row["name"], row["entity"]): (row["read"], row["write"]) for row in rows}


def _positions(owner_conn) -> set[str]:
    return {row["name"] for row in owner_conn.execute("select name from platform.position")}


# The fixture modules propose Vertrieb and Buchhaltung; `customers` is built here unless it is
# changed to come from the catalog (`TAKEN`), `offers` comes from the catalog.
CASES = [
    pytest.param(
        [],
        {},
        TAKEN,
        {"Buchhaltung", "Vertrieb"},
        {("Vertrieb", CUSTOMER): ("all", "all"), ("Buchhaltung", OFFER): ("all", "none")},
        id="an organization without positions takes the modules' names",
    ),
    pytest.param(
        ["Inhaber", "Büro"],
        {},
        TAKEN,
        {"Inhaber", "Büro"},
        {("Inhaber", CUSTOMER): None, ("Büro", OFFER): None},
        id="names that stand for no position are left out and the records stay with admins",
    ),
    pytest.param(
        ["Inhaber", "vertrieb"],
        {},
        TAKEN,
        {"Inhaber", "vertrieb"},
        {("vertrieb", CUSTOMER): ("all", "all"), ("vertrieb", OFFER): ("team", "own")},
        id="the same name in another case is that position",
    ),
    pytest.param(
        ["Inhaber"],
        {"Vertrieb": "Inhaber", "Buchhaltung": "Inhaber"},
        TAKEN,
        {"Inhaber"},
        {("Inhaber", CUSTOMER): ("all", "all"), ("Inhaber", OFFER): ("all", "own")},
        id="two names the brief maps to one position add up",
    ),
    pytest.param(
        ["Inhaber"],
        {"Werkstatt": "Monteur"},
        [],
        {"Inhaber", "Monteur", "Vertrieb", "Buchhaltung"},
        {("Vertrieb", OFFER): ("team", "own"), ("Buchhaltung", CUSTOMER): ("all", "none")},
        id="a module built here brings its names, and a catalog module finds them",
    ),
]


@pytest.mark.parametrize(("before", "mapped", "changes", "positions", "rules"), CASES)
def test_a_modules_names_stand_for_the_organizations_positions(
    org, owner_conn, fixture_manifests, before, mapped, changes, positions, rules
):
    for name in before:
        owner_conn.execute("insert into platform.position (name) values (%s)", (name,))
    vocabulary.remember(owner_conn, mapped)
    sync(owner_conn, changed(fixture_manifests, changes))
    held = _rules(owner_conn)
    assert _positions(owner_conn) == positions
    assert {key: held.get(key) for key in rules} == rules
    unknown = {position for position, _ in held} - positions
    assert not unknown


@pytest.mark.parametrize(
    ("positions", "aliases", "expected"),
    [
        (["Inhaber"], {}, ["Buchhaltung", "Vertrieb"]),
        (["Vertrieb"], {"buchhaltung": "Vertrieb"}, []),
        (["VERTRIEB"], {}, ["Buchhaltung"]),
    ],
)
def test_the_brief_maps_the_names_no_position_stands_for(
    fixture_manifests, positions: list[str], aliases: dict[str, str], expected: list[str]
) -> None:
    assert vocabulary.unmapped(fixture_manifests["offers"], positions, aliases) == expected


def test_proposals_that_land_on_one_position_add_up() -> None:
    proposals: list[tuple[str, Any]] = [
        ("Inhaber", EntityRights(read="team", write="none", hidden=("margin", "notes"))),
        ("Inhaber", EntityRights(read="follows:customer", write="own", hidden=("margin",))),
    ]
    assert vocabulary.merged(proposals) == {
        "Inhaber": EntityRights(read="follows:customer", write="own", hidden=("margin",))
    }


# Only the modules a change brings or changes propose: one that stays as it was makes no position an
# admin let go again. The rules of modules that left go with them.
def test_modules_that_stay_as_they_were_propose_nothing_again(
    org, owner_conn, fixture_manifests
) -> None:
    sync(owner_conn, fixture_manifests)
    owner_conn.execute("delete from platform.position where name = 'Buchhaltung'")
    sync(owner_conn, fixture_manifests, [])
    assert _positions(owner_conn) == {"Vertrieb"}
    vocabulary.forget(owner_conn, ["offers"])
    assert {entity for _, entity in _rules(owner_conn)} == {CUSTOMER}
    sync(owner_conn, fixture_manifests, None)
    assert _positions(owner_conn) == {"Vertrieb", "Buchhaltung"}
    assert {entity for _, entity in _rules(owner_conn)} == {CUSTOMER, OFFER}
