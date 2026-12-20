from __future__ import annotations

import re
import shutil
import sys
from pathlib import Path

import pytest

from module_platform.modules.loader import load_package
from module_platform.sdk import action, on, route
from module_platform.sdk.registering import Registration, registrations


@pytest.fixture
def broken(package, tmp_path) -> Path:
    directory = tmp_path / "package"
    shutil.copytree(package, directory)
    return directory


def test_a_package_loads_into_a_registry(package):
    registry = load_package(package)
    assert registry.package == "3f9a17c2"
    assert registry.states == {name: {"state": "ok"} for name in ("customers", "offers", "visits")}
    assert list(registry.manifests) == ["customers", "offers", "visits"]
    assert "customers.v1" in registry.capabilities
    assert registry.listeners == {
        "customers.customer.updated": (
            "offers:handlers.on_customer_updated",
            "visits:handlers.on_customer_updated",
        ),
        "visits.visit.confirmed": ("visits:handlers.on_confirmed",),
    }
    visits = registry.modules["visits"]
    assert list(visits.actions) == ["plan_visit", "cancel", "tidy"]
    assert [(r.method, r.path, r.public) for r in visits.routes] == [
        ("GET", "/confirm/{code}", True),
        ("POST", "/confirm/{code}", True),
        ("GET", "/mine", False),
        ("POST", "/echo", False),
        ("GET", "/nothing", True),
    ]
    assert visits.routes[0].pattern.fullmatch("/confirm/a.b-c").groupdict() == {"code": "a.b-c"}
    assert visits.routes[0].pattern.fullmatch("/confirm/a/b") is None
    assert registry.listener("visits:handlers.on_confirmed").__name__ == "on_confirmed"
    assert registry.listener("visits:handlers.gone") is None


def test_modules_are_private_packages_and_packages_stay_untouched(package):
    first, second = load_package(package), load_package(package)
    handlers = [
        r.modules["offers"].listeners["handlers.on_customer_updated"] for r in (first, second)
    ]
    assert handlers[0] is not handlers[1]
    names = {handler.__module__ for handler in handlers}
    assert len(names) == 2 and all(name.startswith("inferdopt_module_") for name in names)
    assert "offers" not in sys.modules and "handlers" not in sys.modules
    assert not list(package.rglob("__pycache__"))


@pytest.mark.parametrize(
    ("file", "content", "reason"),
    [
        ("module.yaml", "module: [", r"module\.yaml: ManifestError: .*not valid YAML"),
        (
            "module.yaml",
            "module: visits\ntitle: Besuche\n",
            r"module\.yaml: ManifestError: .*is missing",
        ),
        (
            "module.yaml",
            ("module: visits", "module: tours"),
            r"module\.yaml says `module: tours`, the folder is `visits`",
        ),
        (
            "module.yaml",
            ("    actions: [create_customer]\n", ""),
            r"calls `customers\.create_customer` of another module without using it; list "
            r"`create_customer` under `uses\.customers\.actions`",
        ),
        (
            "actions.py",
            ("from .wording", "import nothing_like_this\nfrom .wording"),
            r"import failed: ModuleNotFoundError: No module named",
        ),
        (
            "actions.py",
            ("from .wording", "raise SystemExit('stop')\nfrom .wording"),
            r"import failed: SystemExit",
        ),
        (
            "actions.py",
            ("record: None, params: dict", "params: dict"),
            r"actions\.plan_visit must take \(ctx, record, params\)",
        ),
        ("handlers.py", ("ctx: Context, event: dict", "event: dict"), r"must take \(ctx, event\)"),
        (
            "routes.py",
            ("request: Request, code: str) -> str", "request: Request) -> str"),
            r"route GET /confirm/\{code\}: `confirm_page` must take \(ctx, request, code\)",
        ),
        ("actions.py", "def broken(:\n", r"actions\.py: Line 1 is not valid Python"),
        ("wording.py", "1 / 0\n", r"import failed: ZeroDivisionError"),
        (
            "handlers.py",
            ('@on("visits.visit.confirmed")', '@on("visits.visit.reported")'),
            r"on_confirmed",
        ),
        ("handlers.py", ("def on_confirmed", "def on_confirmation"), r"on_confirmed"),
        (
            "actions.py",
            ('@action("cancel")', 'decorate = action\n\n\n@decorate("stop")'),
            r'cancel|decorated with @action\("stop"\), which module\.yaml does not declare',
        ),
        (
            "routes.py",
            ('@route("GET", "/mine")', '@route("FETCH", "/mine")'),
            r"import failed: ValueError: @route: method 'FETCH' is not one of DELETE, GET, PATCH",
        ),
        (
            "routes.py",
            ('@route("GET", "/mine")', '@route("GET", "mine/{id")'),
            r"import failed: ValueError: @route: path 'mine/\{id' must start with /",
        ),
        (
            "routes.py",
            ('@route("GET", "/mine")', '@route("GET", "/nothing", public=True)'),
            r"route GET /nothing is defined twice",
        ),
    ],
)
def test_a_broken_module_is_unavailable_and_the_others_keep_working(broken, file, content, reason):
    path = broken / "modules" / "visits" / file
    path.write_text(path.read_text().replace(*content) if isinstance(content, tuple) else content)
    before = set(sys.modules)
    registry = load_package(broken)
    assert registry.states["customers"] == registry.states["offers"] == {"state": "ok"}
    assert registry.states["visits"]["state"] == "unavailable"
    assert re.search(reason, registry.states["visits"]["reason"]), registry.states["visits"][
        "reason"
    ]
    assert "visits" not in registry.manifests
    assert not [name for name in set(sys.modules) - before if "visits" in name]


def test_what_needs_an_unavailable_module_is_unavailable_too(broken):
    actions = broken / "modules" / "customers" / "actions.py"
    actions.write_text("import nothing_like_this\n" + actions.read_text())
    states = load_package(broken).states
    assert states["customers"]["reason"].startswith("import failed")
    for dependent in ("offers", "visits"):
        assert states[dependent] == {
            "state": "unavailable",
            "reason": "requires customers.v1, which no module provides",
        }


def test_what_uses_an_unavailable_module_without_a_contract_is_unavailable_too(broken):
    for module in ("offers", "visits"):
        manifest = broken / "modules" / module / "module.yaml"
        manifest.write_text(manifest.read_text().replace("requires: [customers.v1]\n", ""))
    actions = broken / "modules" / "customers" / "actions.py"
    actions.write_text("import nothing_like_this\n" + actions.read_text())
    states = load_package(broken).states
    for dependent in ("offers", "visits"):
        assert states[dependent] == {
            "state": "unavailable",
            "reason": "uses customers, which is not available",
        }


def test_an_event_still_reaches_a_listener_declared_by_an_unavailable_module(broken):
    actions = broken / "modules" / "visits" / "actions.py"
    actions.write_text("import nothing_like_this\n" + actions.read_text())
    registry = load_package(broken)
    assert "visits:handlers.on_customer_updated" in registry.listeners["customers.customer.updated"]
    assert registry.listener("visits:handlers.on_customer_updated") is None


def test_a_broken_module_is_shown_as_unavailable(broken, config, sales, passes):
    from fastapi.testclient import TestClient

    from module_platform.runtime.app import create_app

    actions = broken / "modules" / "visits" / "actions.py"
    actions.write_text("import nothing_like_this\n" + actions.read_text())
    config = config.__class__(**{**config.__dict__, "package": broken})
    with TestClient(create_app(config)) as client:
        health = client.get("/healthz").json()
        # a pod with a module that did not load takes no requests
        assert client.get("/healthz", params={"ready": "true"}).status_code == 503
        assert health["modules"]["visits"]["reason"].startswith(
            "import failed: ModuleNotFoundError"
        )
        outsider = passes.person("Olaf")
        for signed, reason in ((outsider, False), (sales, False), (passes.admin(), True)):
            headers = {"X-Pass": signed.token}
            meta = client.get("/api/meta", headers=headers).json()
            visits = meta["modules"]["visits"]
            assert (visits["entities"], visits["screens"]) == ({}, {})
            assert (visits["title"], visits["state"], "reason" in visits) == (
                "Besuche",
                "unavailable",
                reason,
            )
            assert meta["modules"]["offers"]["state"] == "ok"
            for address in ("/api/data/visits/visit", "/api/m/visits/mine"):
                refused = client.get(address, headers=headers)
                assert (refused.status_code, refused.json()["error"]) == (
                    503,
                    {
                        "code": "unavailable",
                        "message": "Dieser Bereich ist gerade nicht verfügbar.",
                    },
                )
            assert client.get("/api/data/customers/customer", headers=headers).status_code == 200
        action = client.post("/api/actions/visits/plan_visit", json={}, headers=headers)
        assert action.status_code == 503


def test_announced_facts_may_carry_a_label_for_the_timeline(broken):
    manifest = broken / "modules" / "visits" / "module.yaml"
    labelled = "emits: [{name: visit.confirmed, label: Besuch bestätigt}]"
    manifest.write_text(manifest.read_text().replace("emits: [visit.confirmed]", labelled))
    registry = load_package(broken)
    events = registry.manifests["visits"].events
    assert (events.emits, events.labels) == (
        ("visit.confirmed",),
        {"visit.confirmed": "Besuch bestätigt"},
    )
    assert registry.manifests["offers"].events.labels == {}
    assert registry.listeners["visits.visit.confirmed"] == ("visits:handlers.on_confirmed",)
    manifest.write_text(manifest.read_text().replace(labelled, "emits: [{name: visit.confirmed}]"))
    reason = load_package(broken).states["visits"]["reason"]
    assert "ntry of `emits` is an event's name or `{name: offer.accepted, label:" in reason


def test_decorators_only_register():
    @action("send")
    @on("a.b.c")
    @on("a.b.d")
    @route("POST", "/x/{y}", public=True)
    def handler(ctx):
        return "called"

    assert handler(None) == "called"
    assert set(registrations(handler)) == {
        Registration("action", "send"),
        Registration("on", "a.b.c"),
        Registration("on", "a.b.d"),
        Registration("route", "/x/{y}", "POST", True),
    }
