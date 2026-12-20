from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest

from module_platform.database.sync import sync
from module_platform.manifest.loading import load_modules
from module_platform.sdk.testing import Org

PACKAGE = Path(__file__).parent / "fixtures"
# the fixture module is loaded by these tests, not collected as tests of its own
collect_ignore = ["fixtures"]


@pytest.fixture
def shop(org, tmp_path) -> Iterator[Org]:
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        sync(owner, load_modules(PACKAGE))
    opened = Org(org, "planning", PACKAGE, tmp_path / "files")
    yield opened
    opened.close()


@pytest.fixture
def worker(shop):
    return shop.person(positions=["Werkstatt"], name="Max Kühn")


@pytest.fixture
def machine(worker):
    return worker.records("machine").create({"name": "Drehbank", "daily_hours": 8})
