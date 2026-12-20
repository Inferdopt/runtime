from __future__ import annotations

from pathlib import Path

import psycopg
import pytest

from module_platform.data.errors import Forbidden
from module_platform.database.sync import sync
from module_platform.manifest.loading import load_modules
from module_platform.sdk.testing import Org

PACKAGE = Path(__file__).parent / "fixtures"
MACHINE = {"name": "Drehbank", "daily_hours": 8}


@pytest.mark.parametrize(("stands_for", "allowed"), [({"Werkstatt": "Monteur"}, True), ({}, False)])
def test_a_person_holds_the_names_the_organization_gave_their_position(
    org, tmp_path, stands_for, allowed
):
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        sync(owner, load_modules(PACKAGE))
        owner.execute("insert into platform.position (name) values ('Monteur')")
    opened = Org(org, "planning", PACKAGE, tmp_path / "files", stands_for)
    try:
        fitter = opened.person(positions=["Monteur"], name="Thomas Berg")
        if allowed:
            assert fitter.records("machine").create(MACHINE)["name"] == "Drehbank"
        else:
            with pytest.raises(Forbidden):
                fitter.records("machine").create(MACHINE)
    finally:
        opened.close()


@pytest.mark.parametrize(
    ("given", "seen"), [("eva@team.example", "eva@team.example"), (None, "example.test")]
)
def test_a_test_person_has_the_address_the_test_gives_or_an_invented_one(shop, given, seen):
    assert seen in shop.person(name="Eva Roth", email=given).meta()["me"]["email"]
