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

# The sites whose crew I am in: `assigned:<entity>.<person field>` follows an assignment record
# (a child of the site, or a record with one reference to it) whose person field names me.
SITES = """
module: sites
title: Baustellen
description: Baustellen mit ihrer Kolonne.
version: 1.0.0
entities:
  site:
    label: {one: Baustelle, many: Baustellen}
    title: "{name}"
    fields:
      name: {type: text, label: Name, required: true}
      manager: {type: person, label: Bauleitung}
  crew:
    label: {one: Einteilung, many: Einteilungen}
    parent: site
    title: "{member}"
    fields:
      member: {type: person, label: Mitglied, required: true}
  visit:
    label: {one: Besuch, many: Besuche}
    title: "{note}"
    fields:
      site: {type: ref, to: site, label: Baustelle, required: true}
      guest: {type: person, label: Gast}
      note: {type: text, label: Notiz}
rights:
  positions:
    Kolonne:
      site: {read: "assigned:crew.member", write: none}
      visit: {read: all, write: all, delete: own}
"""


def manifests(text: str = SITES) -> dict[str, Manifest]:
    return {"sites": Manifest.model_validate(yaml.safe_load(text))}


@pytest.fixture
def crew_world(org) -> Iterator[dict[str, Any]]:
    with psycopg.connect(org.owner_dsn, autocommit=True, row_factory=dict_row) as owner:
        sync(owner, manifests())
        passes = Passes(org, owner)
        people = {name: passes.person(name, positions=("Kolonne",)) for name in ("Anna", "Ben")}
        sites = {
            name: owner.execute(
                "insert into m_sites.site (name) values (%s) returning id", (name,)
            ).fetchone()["id"]
            for name in ("Nord", "Süd", "West")
        }
        for site, person in (("Nord", "Anna"), ("Süd", "Anna"), ("Süd", "Ben")):
            owner.execute(
                "insert into m_sites.crew (site, member) values (%s, %s)",
                (sites[site], people[person].id),
            )
        owner.execute(
            "insert into m_sites.visit (site, guest) values (%s, %s)",
            (sites["West"], people["Ben"].id),
        )
        with open_pool(org.runtime_dsn) as pool:
            yield {"owner": owner, "pool": pool, "people": people, "sites": sites}


def seen(world: dict[str, Any], who: str, query: str = "select name from m_sites.site") -> set:
    with world["pool"].connection() as conn, conn.transaction():
        conn.execute("select set_config('app.pass', %s, true)", (world["people"][who].token,))
        return {next(iter(row.values())) for row in conn.execute(query).fetchall()}


def test_a_crew_member_sees_the_sites_of_their_crew_and_nothing_else(crew_world):
    assert seen(crew_world, "Anna") == {"Nord", "Süd"}
    assert seen(crew_world, "Ben") == {"Süd"}
    # the crew follows its site: who sees the site sees its whole crew
    assert len(seen(crew_world, "Ben", "select member from m_sites.crew")) == 2


def test_taking_someone_off_the_crew_closes_the_site_at_the_next_statement(crew_world):
    crew_world["owner"].execute(
        "delete from m_sites.crew where member = %s", (crew_world["people"]["Anna"].id,)
    )
    assert seen(crew_world, "Anna") == set()


def test_a_reference_leads_like_a_parent_link(crew_world):
    owner, ben = crew_world["owner"], crew_world["people"]["Ben"]
    owner.execute(
        "update platform.position_rule set read = 'assigned:visit.guest' "
        "where entity = 'sites.site'"
    )
    assert seen(crew_world, "Ben") == {"West"}
    assert seen(crew_world, "Anna") == set()
    owner.execute(
        "insert into platform.person_rule (person_id, entity, read) "
        "values (%s, 'sites.site', 'assigned:crew.member')",
        (ben.id,),
    )
    assert seen(crew_world, "Ben") == {"West", "Süd"}


def test_the_rule_is_kept_in_the_policy_with_an_index_on_the_person(crew_world):
    owner = crew_world["owner"]
    policy = owner.execute(
        "select qual from pg_policies where schemaname = 'm_sites' and tablename = 'site' "
        "and policyname = 'can_read'"
    ).fetchone()["qual"]
    assert "auth.assigned('m_sites.crew'::text, 'site'::text, 'member'::text)" in policy
    indexed = owner.execute(
        "select indexdef from pg_indexes where schemaname = 'm_sites' and tablename = 'crew'"
    ).fetchall()
    assert any("(member)" in row["indexdef"] for row in indexed)


def test_a_modules_proposal_brings_its_create_and_delete_rules(crew_world):
    held = (
        crew_world["owner"]
        .execute(
            'select read, write, "create", "delete" from platform.position_rule '
            "where entity = 'sites.visit'"
        )
        .fetchone()
    )
    assert held == {"read": "all", "write": "all", "create": None, "delete": "own"}


@pytest.mark.parametrize(
    ("rule", "problem"),
    [
        ("assigned:crew.name", "must name an entity of this module that points at `site`"),
        ("assigned:visit.note", "possible here: `assigned:crew.member`, `assigned:visit.guest`"),
        ("assigned:site.manager", "must name an entity of this module that points at `site`"),
        ("none", "Adding or deleting records needs seeing them"),
    ],
)
def test_an_assignment_must_point_here_and_name_a_person_field(rule, problem):
    text = SITES.replace(
        '"assigned:crew.member", write: none', f'"{rule}", write: none, create: own'
    )
    found = validate(manifests(text), {})
    assert any(problem in item.message for item in found), found
