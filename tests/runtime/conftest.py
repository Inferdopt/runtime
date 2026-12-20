from __future__ import annotations

import shutil
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from module_platform.data.records import Records
from module_platform.data.schema import Schema
from module_platform.data.session import Session, Setup, Step, Wire
from module_platform.database.pool import transaction
from module_platform.database.sync import sync
from module_platform.events import dispatcher
from module_platform.manifest.loading import load_modules
from module_platform.runtime.app import create_app
from module_platform.runtime.config import RuntimeConfig
from module_platform.runtime.state import Runtime
from module_platform.settings import load_settings

FIXTURES = Path(__file__).parents[1] / "fixtures"
# the fixture module's own tests run with the module test plugin (test_sdk_testing.py), not here
collect_ignore = ["fixtures"]
LISTENERS = {"customers.customer.updated": ("offers:handlers.on_customer_updated",)}
OpenSession = Callable[[Any], AbstractContextManager[Session]]


@pytest.fixture
def steps() -> list[Step]:
    return []


@pytest.fixture
def setup(fixture_manifests, passes, steps) -> Setup:
    return Setup(
        schema=Schema(fixture_manifests),
        listeners=LISTENERS,
        tunables=load_settings().data,
        system_pass=passes.system().token,
        recorders=[lambda session, step: steps.append(step)],
    )


# `with as_(signed) as session:` is one transaction as that person, like one request.
@pytest.fixture
def as_(synced_org, setup, runtime_pool) -> OpenSession:
    @contextmanager
    def open_session(signed: Any) -> Iterator[Session]:
        with transaction(runtime_pool, signed.token) as conn:
            yield Session(setup, Wire(conn, signed.token), signed.token)

    return open_session


@pytest.fixture
def records() -> Callable[..., Records]:
    def of(session: Session, entity: str, reader: str | None = None) -> Records:
        return Records(session, session.setup.schema.entity(entity), reader=reader)

    return of


@pytest.fixture
def sales(passes):
    return passes.person("Anna", positions=("Vertrieb",), teams=("Nord",))


@pytest.fixture
def customer(as_, sales, records) -> dict[str, Any]:
    with as_(sales) as session:
        return records(session, "customers.customer").create(
            {"name": "Müller GmbH", "email": "info@mueller.example", "city": "Köln"}
        )


@pytest.fixture
def offer(as_, sales, customer, records) -> dict[str, Any]:
    with as_(sales) as session:
        return records(session, "offers.offer").create({"customer": customer["id"]})


# `grant("Innendienst", "offers.offer", read="own")` sets a position's rule as an admin would.
@pytest.fixture
def grant(owner_conn) -> Callable[..., None]:
    def set_rule(
        position: str,
        entity: str,
        read: str = "none",
        write: str = "none",
        hidden: tuple[str, ...] = (),
        create: str | None = None,
        delete: str | None = None,
    ) -> None:
        owner_conn.execute(
            "insert into platform.position (name) values (%s) on conflict do nothing", (position,)
        )
        owner_conn.execute(
            'insert into platform.position_rule (position_id, entity, read, write, "create", '
            '"delete", hidden_fields) select id, %s, %s, %s, %s, %s, %s from platform.position '
            "where name = %s on conflict (position_id, entity) do update set read = excluded.read, "
            'write = excluded.write, "create" = excluded."create", "delete" = excluded."delete", '
            "hidden_fields = excluded.hidden_fields",
            (entity, read, write, create, delete, list(hidden), position),
        )

    return set_rule


@pytest.fixture
def system(passes):
    return passes.system()


# A package set as core exports it: the shared fixture modules plus `visits` (routes, a
# module-level action, an own event), in a folder named like a digest.
@pytest.fixture(scope="session")
def package(tmp_path_factory) -> Path:
    directory = tmp_path_factory.mktemp("packages") / "3f9a17c2"
    compiled = shutil.ignore_patterns("__pycache__")
    shutil.copytree(FIXTURES, directory, ignore=compiled)
    visits = Path(__file__).parent / "fixtures/modules/visits"
    shutil.copytree(visits, directory / "modules/visits", ignore=compiled)
    return directory


@pytest.fixture
def config(synced_org, owner_conn, package, passes, tmp_path) -> RuntimeConfig:
    sync(owner_conn, load_modules(package))
    return RuntimeConfig(
        organization=synced_org.slug,
        organization_name="Sandbox GmbH",
        dsn=synced_org.runtime_dsn,
        package=package,
        slot="a",
        slot_role="live",
        public_url="http://testserver/o/sandbox",
        system_pass=passes.system().token,
        files=tmp_path / "files",
    )


@pytest.fixture
def client(config) -> Iterator[TestClient]:
    with TestClient(create_app(config), follow_redirects=False) as client:
        yield client


@pytest.fixture
def runtime(client) -> Runtime:
    return client.app.state.runtime


# `api(sales, "GET", "/api/meta")`: one request with that person's pass, as core forwards it.
@pytest.fixture
def api(client) -> Callable[..., httpx.Response]:
    def request(signed: Any, method: str, path: str, **options: Any) -> httpx.Response:
        headers = options.pop("headers", {}) | ({"X-Pass": signed.token} if signed else {})
        return client.request(method, path, headers=headers, **options)

    return request


@pytest.fixture
def work(runtime) -> Callable[[], int]:
    def until_idle() -> int:
        rounds = 0
        while dispatcher.work(runtime):
            rounds += 1
        return rounds

    return until_idle
