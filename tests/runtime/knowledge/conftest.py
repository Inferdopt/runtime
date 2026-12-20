from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest

from module_platform.data.schema import Schema
from module_platform.data.session import Setup
from module_platform.graph.structure import Rebuilt, rebuild
from module_platform.manifest.loading import load_capabilities, load_modules
from module_platform.runtime import hooks
from module_platform.settings import load_settings

_EVENTS = """
select e.type, e.person::text, e.session, e.source, e.module, e.entity, e.screen, e.request_id,
       e.status, e.attrs, e.seq,
       coalesce((
           select jsonb_agg(jsonb_build_array(o.role, o.object_type, o.object_id)
                            order by o.role, o.object_type, o.object_id)
           from activity.event_object o where o.event_id = e.id
       ), '[]') as objects
from activity.event e order by e.seq
"""


@pytest.fixture(autouse=True)
def files_folder(tmp_path, monkeypatch):
    monkeypatch.setenv("RUNTIME_FILES", str(tmp_path / "files"))
    return tmp_path / "files"


# Sessions opened with `as_` record their steps like the runtime does.
@pytest.fixture
def setup(fixture_manifests, passes, files_folder) -> Setup:
    return Setup(
        schema=Schema(fixture_manifests),
        listeners={},
        tunables=load_settings().data,
        system_pass=passes.system().token,
        recorders=hooks.recorders,
        files=files_folder,
    )


# The structure layer as a publish leaves it, for the package the test runtime loads.
@pytest.fixture
def structure(config, owner_conn, package) -> Rebuilt:
    return rebuild(owner_conn, load_modules(package), "publish-1", load_capabilities(package))


# `log()` is the whole activity log in order; `log("record.created")` only that type.
@pytest.fixture
def log(owner_conn) -> Callable[..., list[dict[str, Any]]]:
    def events(*types: str) -> list[dict[str, Any]]:
        rows = owner_conn.execute(_EVENTS).fetchall()
        return [row for row in rows if not types or row["type"] in types]

    return events


@pytest.fixture
def bob(passes):
    return passes.person("Bob")


@pytest.fixture
def boss(passes):
    return passes.admin("Eric")


# `ask(anna, "GET", "/api/meta")`: a request that must succeed, as the shell sends it; its JSON.
@pytest.fixture
def ask(api) -> Callable[..., Any]:
    def request(signed: Any, method: str, path: str, **options: Any) -> Any:
        headers = {"X-Screen": "offers/offer", "X-Session": "tab-1"} | options.pop("headers", {})
        answer = api(signed, method, path, headers=headers, **options)
        assert answer.status_code < 300, answer.text
        return answer.json() if answer.content else None

    return request


@pytest.fixture
def mueller(ask, sales) -> dict[str, Any]:
    values = {"name": "Müller GmbH", "email": "info@mueller.example", "city": "Köln"}
    return ask(sales, "POST", "/api/data/customers/customer", json=values)


@pytest.fixture
def schmidt(ask, sales) -> dict[str, Any]:
    return ask(sales, "POST", "/api/data/customers/customer", json={"name": "Schmidt AG"})


@pytest.fixture
def angebot(ask, sales, mueller) -> dict[str, Any]:
    return ask(sales, "POST", "/api/data/offers/offer", json={"customer": mueller["id"]})
