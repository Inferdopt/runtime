from __future__ import annotations

import os
import re
import threading
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from typing import Any

import psycopg
import pytest
from foundation_support import FIXTURES, Passes, numbers
from psycopg._connection_base import BaseConnection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from module_platform.database.pool import RuntimeConnection, open_pool
from module_platform.database.provision import (
    ADMINISTERED,
    OrgDatabase,
    clone,
    drop,
    drop_database,
    provision,
)
from module_platform.database.sync import sync
from module_platform.manifest.loading import load_capabilities, load_modules
from module_platform.manifest.models import Capability, Manifest

_SESSION = f"t{os.getpid()}"


@pytest.fixture(scope="session")
def admin_dsn() -> str:
    return os.environ.get(
        "MODULE_PLATFORM_ADMIN_DSN", "postgresql://postgres:local-only@127.0.0.1:5442/postgres"
    )


# Sabotage that only a superuser can do (core is none in production): the server's superuser,
# which a run as a production-shaped role names separately.
@pytest.fixture(scope="session")
def superuser_dsn(admin_dsn: str) -> str:
    return os.environ.get("MODULE_PLATFORM_SUPERUSER_DSN", admin_dsn)


@pytest.fixture(scope="session")
def fixture_manifests() -> dict[str, Manifest]:
    return load_modules(FIXTURES)


@pytest.fixture(scope="session")
def fixture_capabilities() -> dict[str, Capability]:
    return load_capabilities(FIXTURES)


@pytest.fixture(scope="session")
def _template(admin_dsn: str) -> Iterator[OrgDatabase]:
    _drop_abandoned(admin_dsn)
    yield provision(admin_dsn, _SESSION)
    drop(admin_dsn, _SESSION)


@pytest.fixture(scope="session")
def _synced_template(
    admin_dsn: str, _template: OrgDatabase, fixture_manifests: dict[str, Manifest]
) -> OrgDatabase:
    synced = clone(admin_dsn, _template, f"{_SESSION}_synced")
    with psycopg.connect(synced.owner_dsn, autocommit=True) as conn:
        sync(conn, fixture_manifests)
    return synced


@pytest.fixture
def org(admin_dsn: str, _template: OrgDatabase) -> Iterator[OrgDatabase]:
    yield from _fresh(admin_dsn, _template)


@pytest.fixture
def synced_org(admin_dsn: str, _synced_template: OrgDatabase) -> Iterator[OrgDatabase]:
    yield from _fresh(admin_dsn, _synced_template)


# One synced organization for a whole test module, for tests that roll back what they change.
@pytest.fixture(scope="module")
def shared_synced_org(admin_dsn: str, _synced_template: OrgDatabase) -> Iterator[OrgDatabase]:
    yield from _fresh(admin_dsn, _synced_template)


@pytest.fixture
def owner_conn(request: pytest.FixtureRequest) -> Iterator[psycopg.Connection[dict[str, Any]]]:
    with psycopg.connect(_org_of(request).owner_dsn, autocommit=True, row_factory=dict_row) as conn:
        yield conn


@pytest.fixture
def passes(
    request: pytest.FixtureRequest, owner_conn: psycopg.Connection[dict[str, Any]]
) -> Passes:
    return Passes(_org_of(request), owner_conn)


@pytest.fixture
def runtime_pool(request: pytest.FixtureRequest) -> Iterator[ConnectionPool[RuntimeConnection]]:
    with open_pool(_org_of(request).runtime_dsn) as pool:
        yield pool


def _org_of(request: pytest.FixtureRequest) -> OrgDatabase:
    # a test works on one organization: the synced one when it asks for it, else the empty one
    return request.getfixturevalue("synced_org" if "synced_org" in request.fixturenames else "org")


def _fresh(admin_dsn: str, template: OrgDatabase) -> Iterator[OrgDatabase]:
    org = clone(admin_dsn, template, f"{_SESSION}_{next(numbers)}")
    yield org
    drop_database(admin_dsn, org.database)


def _drop_abandoned(admin_dsn: str) -> None:
    with psycopg.connect(admin_dsn, autocommit=True) as admin:
        owners = admin.execute(
            "select rolname from pg_roles where rolname ~ '^[tp][0-9]+(_[a-z]+)?_owner$' "
            f"and {ADMINISTERED}"
        )
        sessions = [
            re.fullmatch(r"([tp](\d+)(?:_[a-z]+)?)_owner", name).groups() for (name,) in owners
        ]
    for slug, pid in sessions:
        try:
            os.kill(int(pid), 0)
        except ProcessLookupError:
            drop(admin_dsn, slug)
        except PermissionError:
            pass


# `with statements() as sent:` lists what reached the database meanwhile, in every thread (or with
# `here=True` only in the test's own, apart from what background threads send): each statement,
# and each command (BEGIN, COMMIT) a transaction sends for itself.
@pytest.fixture
def statements(monkeypatch: pytest.MonkeyPatch) -> Callable[..., AbstractContextManager[list[str]]]:
    sent: list[str] = []
    counting: list[int | None] = []
    execute, command = psycopg.Cursor.execute, BaseConnection._exec_command

    def counts() -> bool:
        return bool(counting) and counting[0] in (None, threading.get_ident())

    def counted_execute(cursor, query, *args, **kwargs):
        if counts():
            sent.append(query if isinstance(query, str) else query.as_string(cursor))
        return execute(cursor, query, *args, **kwargs)

    def counted_command(conn, query, *args, **kwargs):
        if counts():
            sent.append(str(query))
        return command(conn, query, *args, **kwargs)

    monkeypatch.setattr(psycopg.Cursor, "execute", counted_execute)
    monkeypatch.setattr(BaseConnection, "_exec_command", counted_command)

    @contextmanager
    def counting_meanwhile(here: bool = False) -> Iterator[list[str]]:
        sent.clear()
        counting[:] = [threading.get_ident() if here else None]
        try:
            yield sent
        finally:
            counting.clear()

    return counting_meanwhile
