from __future__ import annotations

import json
import shutil
from collections.abc import Callable
from datetime import date
from pathlib import Path
from typing import Any

import pytest

# Paula reaches a secret offer, its line, its file and a task through her mapping; an admin then
# changes the mapping one way or another through the admin API, and on the very next request no
# route of the runtime tells her more than the mapping says. Each kind of change is one row.
NOTE = "Geheimprojekt Zebra"
LINE = "Kolibri-Montage"
TASK = "Kolibri anrufen"
FILE = b"Kolibri: Vertrag mit allem, was nicht nach draussen darf."
HERE = Path(__file__).parents[2]
NOTHING = {"read": "none", "write": "none"}


@pytest.fixture(scope="module")
def package(tmp_path_factory) -> Path:
    directory = tmp_path_factory.mktemp("access") / "5ac0be11"
    kept = shutil.ignore_patterns("__pycache__")
    shutil.copytree(HERE / "fixtures", directory, ignore=kept)
    for folder in (HERE / "runtime/fixtures/modules/visits", HERE / "core_catalog/modules/tasks"):
        shutil.copytree(folder, directory / "modules" / folder.name, ignore=kept)
    return directory


@pytest.fixture
def admin_api(api, boss) -> Callable[..., Any]:
    def request(method: str, path: str, body: Any = None) -> Any:
        answer = api(boss, method, f"/api/admin{path}", json=body)
        assert answer.status_code < 300, answer.text
        return answer.json() if answer.content else None

    return request


@pytest.fixture
def scene(ask, api, work, passes, boss, sales, mueller, structure, admin_api) -> dict[str, Any]:
    offer = ask(
        sales, "POST", "/api/data/offers/offer", json={"customer": mueller["id"], "notes": NOTE}
    )
    line = {"offer": offer["id"], "description": LINE, "unit_price": "10"}
    ask(sales, "POST", "/api/data/offers/offer_line", json=line)
    task = ask(boss, "POST", "/api/data/tasks/task", json={"title": TASK, "due": str(date.today())})
    form = {"about": json.dumps([{"entity": "offers.offer", "id": offer["id"]}])}
    kept = api(sales, "POST", "/api/files", files={"file": ("vertrag.txt", FILE)}, data=form)
    assert kept.status_code == 201, kept.text
    work()
    paula = passes.person("Paula", positions=("Prüfung",))
    reviewing = {p["name"]: p["id"] for p in admin_api("GET", "/positions")}["Prüfung"]
    for key in ("customers.customer", "offers.offer", "tasks.task"):
        admin_api("PUT", f"/positions/{reviewing}/rules/{key}", {"read": "all", "write": "none"})
    return {
        "paula": paula,
        "position": reviewing,
        "offer": offer["id"],
        "number": offer["number"],
        "task": task["id"],
        "file": kept.json()["id"],
        "customer": mueller["id"],
    }


# What every route the person reads answers, joined; a route that refuses answers its refusal.
SURFACES = [
    ("GET", "/api/meta", {}),
    ("GET", "/api/data/offers/offer", {}),
    ("GET", "/api/data/offers/offer/{offer}", {}),
    ("GET", "/api/data/offers/offer", {"params": {"q": "Zebra"}}),
    ("GET", "/api/data/offers/offer_line", {"params": {"where": '{"offer": "{offer}"}'}}),
    ("GET", "/api/data/customers/customer/{customer}", {"params": {"expand": "owner"}}),
    ("GET", "/api/records/customers/customer/{customer}/related", {}),
    (
        "POST",
        "/api/data/offers/offer/aggregate",
        {"json": {"metrics": [{"op": "count"}], "group_by": "customer"}},
    ),
    ("POST", "/api/data/tasks/task/aggregate", {"json": {"metrics": [{"op": "count"}]}}),
    ("GET", "/api/start", {"params": {"week": "tasks"}}),
    ("GET", "/api/graph/search", {"params": {"q": "Zebra"}}),
    ("GET", "/api/graph/search", {"params": {"q": "Kolibri"}}),
    ("GET", "/api/graph/describe", {"params": {"id": "record:offers.offer:{offer}"}}),
    (
        "GET",
        "/api/graph/neighbours",
        {"params": {"id": "record:customers.customer:{customer}", "depth": 2}},
    ),
    ("GET", "/api/records/offers/offer/{offer}/timeline", {}),
    ("GET", "/api/records/customers/customer/{customer}/timeline", {}),
    ("GET", "/api/documents", {}),
    ("GET", "/api/documents", {"params": {"about": "offers.offer:{offer}"}}),
    ("GET", "/api/files/{file}", {}),
    ("GET", "/api/activity/recent", {}),
]


def filled(value: Any, scene: dict[str, Any]) -> Any:
    if isinstance(value, str):
        for key, known in scene.items():
            value = value.replace(f"{{{key}}}", known) if isinstance(known, str) else value
        return value
    if isinstance(value, dict):
        return {key: filled(item, scene) for key, item in value.items()}
    if isinstance(value, tuple):
        return tuple(filled(item, scene) for item in value)
    return value


def everything_seen(api, scene: dict[str, Any]) -> str:
    return "\n".join(
        api(scene["paula"], method, filled(path, scene), **filled(options, scene)).text
        for method, path, options in SURFACES
    )


def _take_position(admin_api, scene):
    admin_api("PATCH", f"/people/{scene['paula'].id}", {"positions": []})


def _rule_none(admin_api, scene):
    for key in ("customers.customer", "offers.offer", "tasks.task"):
        admin_api("PUT", f"/positions/{scene['position']}/rules/{key}", NOTHING)


def _switch_off(admin_api, scene):
    admin_api("PATCH", f"/people/{scene['paula'].id}", {"active": False})


def _chosen_instead(admin_api, scene):
    _take_position(admin_api, scene)
    for key, record in (("offers.offer", "offer"), ("tasks.task", "task")):
        path = f"/people/{scene['paula'].id}/selection/{key}"
        admin_api("PUT", path, {"ids": [scene[record]]})


def _choice_taken_back(admin_api, scene):
    for key in ("offers.offer", "tasks.task"):
        admin_api("PUT", f"/people/{scene['paula'].id}/selection/{key}", {"ids": []})


def _hide_notes(admin_api, scene):
    rule = {"read": "all", "write": "none", "hidden": ["notes"]}
    admin_api("PUT", f"/positions/{scene['position']}/rules/offers.offer", rule)


# (how Paula reaches the records, the change, what she must no longer see, what she still sees)
CHANGES = [
    pytest.param(None, _take_position, (NOTE, LINE, TASK, "{offer}", "{task}"), (), id="position"),
    pytest.param(None, _rule_none, (NOTE, LINE, TASK, "{offer}", "{task}"), (), id="rule-none"),
    pytest.param(None, _switch_off, (NOTE, LINE, TASK, "{offer}", "{task}"), (), id="switched-off"),
    pytest.param(
        _chosen_instead,
        _choice_taken_back,
        (NOTE, LINE, TASK, "{offer}", "{task}"),
        (),
        id="chosen-records",
    ),
    pytest.param(None, _hide_notes, ("Zebra",), ("{number}", LINE, TASK), id="hidden-field"),
]


@pytest.mark.parametrize(("reached", "change", "gone", "kept"), CHANGES)
def test_after_each_kind_of_change_no_route_tells_more_than_the_mapping(
    api, admin_api, scene, reached, change, gone, kept
):
    if reached:
        reached(admin_api, scene)
    before = everything_seen(api, scene)
    for word in (*filled(gone, scene), *filled(kept, scene)):
        assert word in before, f"{word} should show before the change"
    assert FILE.decode() in before
    change(admin_api, scene)
    after = everything_seen(api, scene)
    assert not [word for word in filled(gone, scene) if word in after]
    for word in filled(kept, scene):
        assert word in after
    if "{offer}" in gone:
        assert FILE.decode() not in after


# Everyone opens every module: someone without a position gets every screen of every kind, and
# every one of them is empty, without a refusal.
def test_without_a_position_every_screen_opens_and_is_empty(api, passes, scene):
    nora = passes.person("Nora")
    meta = api(nora, "GET", "/api/meta").json()
    assert set(meta["modules"]) == {"customers", "offers", "tasks", "visits"}
    kinds = {s["kind"] for m in meta["modules"].values() for s in m["screens"].values()}
    assert kinds == {"list", "record", "board", "dashboard", "calendar"}
    for module, described in meta["modules"].items():
        for name, entity in described["entities"].items():
            assert entity["can"] == {"read": False, "create": False, "update": False}
            listed = api(nora, "GET", f"/api/data/{module}/{name}")
            assert listed.json() == {"items": [], "total": 0}
            counted = api(
                nora,
                "POST",
                f"/api/data/{module}/{name}/aggregate",
                json={"metrics": [{"op": "count"}]},
            )
            assert counted.json() == {"rows": [{"count": 0}]}
    assert api(nora, "GET", f"/api/data/offers/offer/{scene['offer']}").status_code == 404
    start = api(nora, "GET", "/api/start", params={"week": "tasks"}).json()
    assert start["stations"] == [{"module": "tasks", "figure": None, "hint": None}]
    assert (start["week"]["rows"], start["week"]["more"]) == ([], 0)
    created = api(nora, "POST", "/api/data/customers/customer", json={"name": "Neu"})
    assert created.status_code == 403
