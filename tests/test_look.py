from __future__ import annotations

from types import SimpleNamespace

import pytest
import yaml

from module_platform.data.errors import Invalid
from module_platform.manifest.loading import ManifestError, load_manifest
from module_platform.manifest.models import Manifest
from module_platform.manifest.validate import validate
from module_platform.runtime import meta, routes

# The look a manifest declares (docs/SCREENS.md, "The look"): a tone per option, an icon per
# navigation item, a further sidebar entry, a dashboard's sections in order, an empty sentence and
# totals on a list, a header band and chosen related columns on a record.
SITES = """
module: sites
title: Baustellen
description: Baustellen mit Tagesberichten.
version: 1.0.0
entities:
  site:
    label: {one: Baustelle, many: Baustellen}
    title: "{name}"
    fields:
      name: {type: text, label: Name, required: true}
      manager: {type: person, label: Bauleitung}
      budget: {type: money, label: Budget}
      status: {type: choice, label: Stand, default: planning,
               options: [{value: planning, label: In Planung, tone: yellow},
                         {value: running, label: Läuft, tone: green},
                         {value: done, label: Fertig, tone: gray}]}
  report:
    label: {one: Bericht, many: Berichte}
    title: "{day}"
    fields:
      site: {type: ref, to: site, label: Baustelle, required: true}
      day: {type: date, label: Tag, required: true}
      hours: {type: decimal, label: Stunden}
      note: {type: text, label: Notiz}
screens:
  overview:
    kind: dashboard
    title: Überblick
    sections:
      - title: Was läuft
        lists:
          - {title: Laufende Baustellen, entity: site, where: {status: running},
             columns: [name, budget], empty: Gerade läuft keine Baustelle.}
      - tiles:
          - {label: Baustellen, entity: site, metric: count}
          - {label: Budget, entity: site, metric: sum, field: budget}
        charts:
          - {title: Stunden je Woche, entity: report, metric: sum, field: hours, by: day,
             period: week}
  sites:
    kind: list
    entity: site
    columns: [name, status, budget]
    empty: Noch keine Baustelle angelegt.
    totals: [budget]
  site:
    kind: record
    entity: site
    header: {badge: status, fields: [manager, budget]}
    related:
      - {entity: report, title: Tagesberichte, columns: [day, hours]}
    others: false
    sections:
      - {title: Baustelle, fields: [name, manager, budget, status]}
  reports:
    kind: list
    entity: report
    columns: [day, site, hours]
navigation:
  group: Bau
  items:
    - {screen: overview, label: Überblick, icon: layout-dashboard}
    - {screen: sites, label: Baustellen, positions: [Bauleitung, Büro], icon: hard-hat}
  more:
    - group: Verwaltung
      title: Berichte verwalten
      positions: [Büro]
      items: [{screen: reports, label: Berichte, icon: clipboard-list}]
"""


def manifest(text: str = SITES) -> Manifest:
    return Manifest.model_validate(yaml.safe_load(text))


def test_the_declared_look_is_sound():
    assert validate({"sites": manifest()}, {}) == []


def test_meta_tells_the_shell_the_look_as_the_person_may_see_it():
    declared = manifest()
    visible = {
        name: {field: spec for field, spec in entity.fields.items() if field != "budget"}
        for name, entity in declared.entities.items()
    }
    screens = meta._screens(declared, visible)
    overview = screens["overview"]
    assert [section["title"] for section in overview["sections"]] == ["Was läuft", None]
    # the tile over a hidden field goes; the list keeps the columns the person sees
    assert [tile["label"] for tile in overview["tiles"]] == ["Baustellen"]
    assert overview["lists"][0]["columns"] == ["name"]
    assert overview["lists"][0]["empty"] == "Gerade läuft keine Baustelle."
    assert (screens["sites"]["empty"], screens["sites"]["totals"]) == (
        "Noch keine Baustelle angelegt.",
        [],
    )
    assert screens["site"]["header"] == {"badge": "status", "fields": ["manager"], "stages": None}
    assert screens["site"]["related"][0]["columns"] == ["day", "hours"]
    assert screens["site"]["others"] is False
    everyone = SimpleNamespace(among=lambda module, positions: True)
    places = meta._navigation(everyone, declared, screens, lambda entity: True)
    assert places == [
        (
            "Bau",
            [
                {"screen": "overview", "label": "Überblick", "icon": "layout-dashboard"},
                {"screen": "sites", "label": "Baustellen", "icon": "hard-hat"},
            ],
        ),
        (
            "Verwaltung",
            [
                {
                    "screen": "reports",
                    "label": "Berichte",
                    "icon": "clipboard-list",
                    "entry": "Berichte verwalten",
                }
            ],
        ),
    ]


# An item names who sees it, a further entry who sees any of it: an item there needs both. Who
# admins and managers are, and what an alias stands for, is the session's (tests/runtime).
@pytest.mark.parametrize(
    ("held", "offered"),
    [
        ((), ["overview"]),
        (("Bauleitung",), ["overview", "sites"]),
        (("Büro",), ["overview", "sites"]),
        (("Büro", "Buchhaltung"), ["overview", "sites", "reports"]),
        (("Buchhaltung",), ["overview"]),
    ],
)
def test_navigation_offers_the_entries_the_persons_positions_name(held, offered):
    declared = manifest(
        SITES.replace("label: Berichte, icon", "label: Berichte, positions: [Buchhaltung], icon")
    )
    screens = meta._screens(declared, {name: e.fields for name, e in declared.entities.items()})
    person = SimpleNamespace(
        among=lambda module, positions: not positions or bool(set(positions) & set(held))
    )
    places = meta._navigation(person, declared, screens, lambda entity: True)
    assert [item["screen"] for _, items in places for item in items] == offered


def test_navigation_leaves_out_a_screen_that_reads_nothing_the_person_may_read():
    declared = manifest()
    screens = meta._screens(declared, {name: e.fields for name, e in declared.entities.items()})
    everyone = SimpleNamespace(among=lambda module, positions: True)
    places = meta._navigation(everyone, declared, screens, lambda entity: entity == "report")
    # the overview still charts reports; the sites' list reads only sites
    assert [item["screen"] for _, items in places for item in items] == ["overview", "reports"]


@pytest.mark.parametrize(
    ("old", "new", "problem"),
    [
        ("tone: yellow", "tone: pink", "`tone` is `pink` but must be one of 'gray', 'blue'"),
        ("totals: [budget]", "totals: [name]", "A total sums a number field; `name` is none."),
        ("{badge: status,", "{badge: name,", "The badge shows a choice field; `name` is none."),
        ("fields: [manager, budget]}", "fields: [manager, cost]}", "`cost` is not a field of"),
        (
            "{entity: report, title: Tagesberichte, columns: [day, hours]}",
            "{entity: report, via: note, columns: [day]}",
            "`report` must point at `site` through `via`; the fields of it that do: `site`.",
        ),
        (
            "      note: {type: text, label: Notiz}\n",
            "      note: {type: text, label: Notiz}\n"
            "      moved_to: {type: ref, to: site, label: Nach}\n",
            "`report` points at `site` through `site`, `moved_to`; say which with `via`.",
        ),
        (
            "{entity: report, title: Tagesberichte, columns: [day, hours]}",
            "{entity: report, create: true, when: \"weather == 'dry'\", columns: [day]}",
            "`when` cannot be used: `weather` is not a field of `site`",
        ),
        (
            "{entity: report, title: Tagesberichte, columns: [day, hours]}",
            '{entity: report, create: true, when: "budget", columns: [day]}',
            "`when` must answer yes or no",
        ),
        (
            "{entity: report, title: Tagesberichte, columns: [day, hours]}",
            "{entity: report, columns: [weather]}",
            "`weather` is not a field of `report` this module may show.",
        ),
        (
            "items: [{screen: reports, label: Berichte, icon: clipboard-list}]",
            "items: [{screen: sites, label: Berichte}]",
            "`sites` stands in the navigation more than once; each screen has one place.",
        ),
        ("icon: hard-hat}", "icon: HardHat}", "`icon` is `HardHat`"),
        (
            "[Bauleitung, Büro]",
            "[Bauleitung, '  ']",
            "navigation.items[1].positions[1]: `1` is empty; write it.",
        ),
        (
            "positions: [Büro]",
            "positions: Büro",
            "navigation.more[0].positions: `positions`: should be a valid tuple.",
        ),
        (
            "  group: Bau\n",
            "  group: Bau\n  positions: [Büro]\n",
            "navigation.positions: `positions` is not a known key here",
        ),
        (
            "      - tiles:\n",
            "      - title: Leer\n      - tiles:\n",
            "A section of a dashboard shows `tiles`, `charts` or `lists`",
        ),
        (
            "    title: Überblick\n    sections:",
            "    title: Überblick\n    tiles: [{label: X, entity: site, metric: count}]\n"
            "    sections:",
            "A dashboard lists its parts either in `sections` or as `tiles`, `charts` and `lists`",
        ),
    ],
)
def test_a_wrong_look_is_said_in_a_sentence(tmp_path, old, new, problem):
    assert old in SITES
    path = tmp_path / "module.yaml"
    path.write_text(SITES.replace(old, new))
    try:
        problems = [item.message for item in validate({"sites": load_manifest(path)}, {})]
    except ManifestError as error:
        problems = error.problems
    assert any(problem in found for found in problems), problems


# A list meta derives for an entity without one (`<entity>_list`) is asked for like a declared one.
def test_the_list_meta_derives_filters_nothing_and_a_wrong_screen_is_refused():
    plain = manifest(SITES.split("screens:")[0])
    session = SimpleNamespace(
        setup=SimpleNamespace(schema=SimpleNamespace(manifests={"sites": plain}))
    )
    assert routes._fixed(session, "sites", "report", "report_list") == {}
    with pytest.raises(Invalid):
        routes._fixed(session, "sites", "report", "site_list")
