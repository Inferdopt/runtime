from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest

from module_platform.database.sync import sync
from module_platform.manifest.loading import load_modules
from module_platform.sdk.testing import Org

PACKAGE = Path(__file__).parent / "fixtures"
# the fixture modules are loaded by these tests, not collected as tests of their own
collect_ignore = ["fixtures"]


@pytest.fixture
def radar(org, tmp_path) -> Iterator[Org]:
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        sync(owner, load_modules(PACKAGE))
    opened = Org(org, "radar", PACKAGE, tmp_path / "files")
    yield opened
    opened.close()


@pytest.fixture
def sales(radar):
    return radar.person(positions=["Vertrieb"], name="Vera Sommer")
