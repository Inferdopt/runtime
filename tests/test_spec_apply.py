from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
import yaml
from foundation_support import FIXTURES

from module_platform.database.provision import OrgDatabase
from module_platform.manifest.models import Manifest
from module_platform.runtime import gate
from module_platform.spec import apply
from module_platform.spec.models import Document, plain

ANNA, BEN = str(uuid4()), str(uuid4())
APP = str(uuid4())
PEOPLE = "select id::text, name, email, admin, active, team from platform.person order by name"
LOGGED = "select count(*) from platform.change_log"
SETTINGS = (
    "select key, value, updated_at from platform.setting "
    "where scope in ('platform', 'organization') order by key"
)


def document(org: OrgDatabase, generation: int = 1, **spec: Any) -> Document:
    wanted = {
        "displayName": "Musterfirma GmbH",
        "language": "de",
        "timeZone": "Europe/Berlin",
        "publicUrl": "https://apps.example.com/o/musterfirma",
        "apps": [{"id": APP, "name": "Kunden", "released": True, "modules": ["customers"]}],
        "people": [
            {"id": ANNA, "name": "Anna Beispiel", "email": "anna@musterfirma.example",
             "admin": True, "positions": ["Vertrieb"]},
            {"id": BEN, "name": "Ben Muster", "email": "ben@musterfirma.example",
             "manages": [APP]},
        ],
        "positions": {"aliases": {"Verkauf": "Vertrieb"}},
        "ai": {"model": "example-model", "monthBudgetUsd": 50},
        "mail": {"outside": True},
    } | spec  # fmt: skip
    metadata = {"name": org.slug, "uid": "musterfirma", "generation": generation}
    return Document.model_validate({"metadata": metadata, "spec": wanted})


@pytest.fixture
def owner(synced_org: OrgDatabase) -> Iterator[psycopg.Connection[Any]]:
    with psycopg.connect(synced_org.owner_dsn, autocommit=True) as connection:
        yield connection


def applied(
    owner: psycopg.Connection[Any], org: OrgDatabase, manifests: dict[str, Manifest], **spec: Any
) -> None:
    generation = (owner.execute("select count(*) from auth.spec").fetchone()[0]) + 1
    apply.spec(owner, document(org, generation, **spec), manifests)


def held(owner: psycopg.Connection[Any], person: str) -> list[str]:
    return [name for (name,) in owner.execute(apply.HELD, (person,))]


def test_a_spec_brings_people_aliases_apps_and_settings_into_the_database(
    owner: psycopg.Connection[Any], synced_org: OrgDatabase, fixture_manifests: dict[str, Manifest]
) -> None:
    applied(owner, synced_org, fixture_manifests)
    assert owner.execute(PEOPLE).fetchall() == [
        (ANNA, "Anna Beispiel", "anna@musterfirma.example", True, True, False),
        (BEN, "Ben Muster", "ben@musterfirma.example", False, True, False),
    ]
    assert owner.execute("select app, person_id::text from platform.app_manager").fetchall() == [
        (APP, BEN)
    ]
    # the alias made the position it stands for; Anna holds it
    assert held(owner, ANNA) == ["Vertrieb"]
    assert owner.execute(
        "select a.name, p.name from platform.position_alias a "
        "join platform.position p on p.id = a.position_id"
    ).fetchall() == [("Verkauf", "Vertrieb")]
    assert owner.execute("select module, app from platform.module_app").fetchall() == [
        ("customers", APP)
    ]
    assert {key: value for key, value, _ in owner.execute(SETTINGS)} == {
        "name": "Musterfirma GmbH",
        "model": "example-model",
        "month_budget_usd": 50,
        "mail_outside": True,
    }
    # every right the spec gave is in the rights log, decided by nobody here
    assert owner.execute(
        "select details->>'what' from platform.change_log where person_id is null "
        "order by details->>'what'"
    ).fetchall() == [("person.admin",), ("person.manages",), ("person.positions",)]
    remembered = owner.execute(apply.APPLIED).fetchone()[0]
    assert remembered == plain(document(synced_org))


def test_the_same_spec_again_changes_nothing(
    owner: psycopg.Connection[Any], synced_org: OrgDatabase, fixture_manifests: dict[str, Manifest]
) -> None:
    applied(owner, synced_org, fixture_manifests)
    before = (owner.execute(LOGGED).fetchone(), owner.execute(SETTINGS).fetchall())
    assert apply.spec(owner, document(synced_org), fixture_manifests) == ()
    assert (owner.execute(LOGGED).fetchone(), owner.execute(SETTINGS).fetchall()) == before


def test_what_the_organization_decides_itself_stands_until_the_spec_says_it_anew(
    owner: psycopg.Connection[Any], synced_org: OrgDatabase, fixture_manifests: dict[str, Manifest]
) -> None:
    applied(owner, synced_org, fixture_manifests)
    # an admin takes Anna's position away and saves another name in the company profile
    owner.execute("delete from platform.person_position where person_id = %s", (ANNA,))
    owner.execute(
        "update platform.setting set value = to_jsonb('Muster Holding'::text) "
        "where scope = 'organization' and key = 'name'"
    )
    people = plain(document(synced_org))["spec"]["people"]
    off = [people[0] | {"admin": False}, people[1] | {"active": False, "manages": []}]
    applied(owner, synced_org, fixture_manifests, people=off, displayName="Musterfirma AG")
    assert held(owner, ANNA) == []
    assert owner.execute(apply.PROFILE_NAME, ("organization",)).fetchone() == ("Muster Holding",)
    # flags and managed apps are the spec's word every time
    assert [row[3:5] for row in owner.execute(PEOPLE)] == [(False, True), (False, False)]
    assert owner.execute("select count(*) from platform.app_manager").fetchone() == (0,)
    both = [people[0] | {"positions": ["Vertrieb", "Unbekannt"]}, people[1]]
    applied(owner, synced_org, fixture_manifests, people=both)
    # said anew, the positions count again; one the organization does not have is left out
    assert held(owner, ANNA) == ["Vertrieb"]


def test_a_name_the_spec_gave_follows_the_spec(
    owner: psycopg.Connection[Any], synced_org: OrgDatabase, fixture_manifests: dict[str, Manifest]
) -> None:
    applied(owner, synced_org, fixture_manifests)
    applied(owner, synced_org, fixture_manifests, displayName="Musterfirma AG")
    assert owner.execute(apply.PROFILE_NAME, ("organization",)).fetchone() == ("Musterfirma AG",)


# The gate applies the file it is given at its start and again when the file's generation is new;
# a file it cannot read leaves what was applied.
def test_the_gate_applies_its_file_at_start_and_with_every_new_generation(
    owner: psycopg.Connection[Any],
    synced_org: OrgDatabase,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    file = tmp_path / "spec.yaml"
    rounds = [
        plain(document(synced_org)),
        plain(document(synced_org)),
        "kind: [",
        plain(document(synced_org, 2, displayName="Musterfirma AG")),
    ]
    seen: list[tuple[Any, ...] | None] = []

    def going() -> bool:
        if len(seen) < len(rounds):
            written = rounds[len(seen)]
            file.write_text(written if isinstance(written, str) else yaml.safe_dump(written))
        return len(seen) < len(rounds)

    def waited(_: float) -> None:
        found = owner.execute(
            "select document->'metadata'->'generation', applied_at from auth.spec"
        ).fetchone()
        seen.append(found)

    monkeypatch.setattr(gate.time, "sleep", waited)
    gate.follow(lambda: gate.read(file), synced_org.owner_dsn, FIXTURES, going)
    assert [found[0] for found in seen] == [1, 1, 1, 2]
    # the second round found the generation it had applied and left the database alone
    assert seen[0] == seen[1] == seen[2]
    assert owner.execute(apply.PROFILE_NAME, ("organization",)).fetchone() == ("Musterfirma AG",)
