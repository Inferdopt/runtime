from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
import yaml
from foundation_support import Passes
from psycopg.rows import dict_row

from module_platform.database.pool import open_pool
from module_platform.database.sync import sync
from module_platform.manifest.models import Manifest
from module_platform.manifest.validate import validate

# Offers that come from Lexware: only the people the organization lets use Lexware see them, and
# their positions with them; the rates the team keeps itself stay for everyone with the position.
OFFERS = """
module: offers
title: Angebote
description: Angebote aus Lexware mit ihren Positionen.
version: 1.0.0
connectors:
  lexware:
    operations: [LEXWARE_LIST_VOUCHERS]
    purpose: Angebote aus Lexware übernehmen
    fills: [offer]
entities:
  offer:
    label: {one: Angebot, many: Angebote}
    title: "{number}"
    fields:
      number: {type: text, label: Nummer, required: true}
  position:
    label: {one: Position, many: Positionen}
    parent: offer
    title: "{name}"
    fields:
      name: {type: text, label: Bezeichnung, required: true}
  rate:
    label: {one: Kostensatz, many: Kostensätze}
    title: "{name}"
    fields:
      name: {type: text, label: Bezeichnung, required: true}
rights:
  positions:
    Geschäftsführung:
      offer: {read: all, write: all}
      rate: {read: all, write: all}
"""


def manifests(text: str = OFFERS) -> dict[str, Manifest]:
    return {"offers": Manifest.model_validate(yaml.safe_load(text))}


@pytest.fixture
def world(org) -> Iterator[dict[str, Any]]:
    with psycopg.connect(org.owner_dsn, autocommit=True, row_factory=dict_row) as owner:
        sync(owner, manifests())
        passes = Passes(org, owner)
        signed = {
            "Felix": passes.person("Felix", positions=("Geschäftsführung",)),
            "Tobias": passes.person("Tobias", positions=("Geschäftsführung",)),
            "Admin": passes.admin(),
            "System": passes.system(),
        }
        signed["Admin als Felix"] = passes.view_as(signed["Admin"], signed["Felix"])
        owner.execute(
            "insert into platform.connector_person (connector, person_id) values ('lexware', %s)",
            (signed["Tobias"].id,),
        )
        offer = owner.execute(
            "insert into m_offers.offer (number) values ('AG0001') returning id"
        ).fetchone()["id"]
        owner.execute(
            "insert into m_offers.position (offer, name) values (%s, 'Stagehand')", (offer,)
        )
        owner.execute("insert into m_offers.rate (name) values ('Stagehand')")
        with open_pool(org.runtime_dsn) as pool:
            yield {"owner": owner, "pool": pool, "signed": signed}


def seen(world: dict[str, Any], who: str, table: str) -> int:
    with world["pool"].connection() as conn, conn.transaction():
        conn.execute("select set_config('app.pass', %s, true)", (world["signed"][who].token,))
        return conn.execute(f"select count(*) as n from m_offers.{table}").fetchone()["n"]


@pytest.mark.parametrize(
    ("who", "sees_offers"),
    [
        ("Tobias", True),
        ("Felix", False),
        ("Admin", True),
        ("System", True),
        ("Admin als Felix", False),
    ],
)
def test_what_a_connector_brought_is_seen_only_by_who_may_use_it(world, who, sees_offers):
    assert seen(world, who, "offer") == int(sees_offers)
    assert seen(world, who, "position") == int(sees_offers)
    assert seen(world, who, "rate") == 1


def test_letting_someone_use_the_connector_opens_its_records_at_the_next_statement(world):
    assert seen(world, "Felix", "offer") == 0
    world["owner"].execute(
        "insert into platform.connector_person (connector, person_id) values ('lexware', %s)",
        (world["signed"]["Felix"].id,),
    )
    assert seen(world, "Felix", "offer") == 1


def test_a_person_who_may_not_use_the_connector_adds_nothing_to_it(world):
    felix = world["signed"]["Felix"].token
    with (
        world["pool"].connection() as conn,
        pytest.raises(psycopg.errors.InsufficientPrivilege),
        conn.transaction(),
    ):
        conn.execute("select set_config('app.pass', %s, true)", (felix,))
        conn.execute("insert into m_offers.offer (number) values ('AG0002')")


@pytest.mark.parametrize(
    ("fills", "said"),
    [
        ("[angebot]", "`angebot` is no entity of this module"),
        ("[position]", "`position` belongs to `offer` and is seen with it"),
    ],
)
def test_fills_names_the_modules_own_top_entities(fills, said):
    found = validate(manifests(OFFERS.replace("fills: [offer]", f"fills: {fills}")), {})
    assert [problem.where for problem in found] == ["connectors.lexware.fills"]
    assert said in found[0].message
