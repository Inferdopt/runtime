from __future__ import annotations

import shutil
from pathlib import Path

import pytest

pytest_plugins = ["admin_support"]

# „Angebote“ only for Vertrieb; „Angebote verwalten“ for Finanzen, the organization's own name for
# Buchhaltung.
PER_POSITION = """navigation:
  group: Vertrieb
  items:
    - {screen: overview, label: Übersicht}
    - {screen: offers, label: Angebote, positions: [Vertrieb]}
  more:
    - group: Verwaltung
      title: Angebote verwalten
      positions: [Finanzen]
      items: [{screen: pipeline, label: Pipeline}]
"""
EVERY = ["overview", "offers", "pipeline"]


@pytest.fixture
def package(package: Path, tmp_path: Path) -> Path:
    directory = shutil.copytree(package, tmp_path / package.name)
    manifest = directory / "modules/offers/module.yaml"
    text = manifest.read_text()
    start = text.index("navigation:")
    manifest.write_text(text[:start] + PER_POSITION + text[text.index("\nrights:", start) :])
    return directory


# An admin, a manager of the app that brought offers, a holder of each named position and an
# auditor who reads every offer but holds none of them.
@pytest.fixture
def people(passes, owner_conn, boss, grant):
    owner_conn.execute(
        "insert into platform.position_alias (name, position_id) "
        "select 'Finanzen', id from platform.position where name = 'Buchhaltung'"
    )
    manager = passes.person("Mara")
    owner_conn.execute("insert into platform.module_app (module, app) values ('offers', 'a')")
    owner_conn.execute(
        "insert into platform.app_manager (app, person_id) values ('a', %s)", (manager.id,)
    )
    grant("Prüfung", "offers.offer", read="all")
    return {
        "admin": boss,
        "manager": manager,
        "Vertrieb": passes.person("Anna", positions=("Vertrieb",)),
        "Buchhaltung": passes.person("Bea", positions=("Buchhaltung",)),
        "auditor": passes.person("Gerd", positions=("Prüfung",)),
    }


@pytest.mark.parametrize(
    ("who", "offered"),
    [
        ("admin", EVERY),
        ("manager", EVERY),
        ("Vertrieb", ["overview", "offers"]),
        ("Buchhaltung", ["overview", "pipeline"]),
        ("auditor", ["overview"]),
    ],
)
def test_meta_offers_each_person_the_entries_their_positions_name(ask, people, who, offered):
    meta = ask("GET", "/api/meta", who=people[who])
    items = [item for group in meta["navigation"] for item in group["items"]]
    assert [item["screen"] for item in items if item["module"] == "offers"] == offered
    assert all("positions" not in item for item in items)
    # hidden from the navigation is not forbidden: the screens are there, the rights fill them
    assert set(EVERY) <= set(meta["modules"]["offers"]["screens"])


def test_a_further_entry_keeps_its_group_and_title_for_who_may_see_it(ask, people):
    meta = ask("GET", "/api/meta", who=people["Buchhaltung"])
    assert meta["navigation"][-1] == {
        "group": "Verwaltung",
        "items": [
            {
                "module": "offers",
                "screen": "pipeline",
                "label": "Pipeline",
                "entry": "Angebote verwalten",
            }
        ],
    }


# The auditor reads no customer: the customers' list is not offered, and with it the module has
# no place in their sidebar; the admin's stays.
def test_a_module_whose_navigation_leaves_someone_nothing_is_unlisted_for_them(ask, people):
    unlisted = {
        who: ask("GET", "/api/meta", who=people[who])["modules"]["customers"].get("unlisted")
        for who in ("auditor", "admin")
    }
    assert unlisted == {"auditor": True, "admin": None}
