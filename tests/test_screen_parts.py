from __future__ import annotations

import pytest
import yaml

from module_platform.manifest.loading import ManifestError, load_manifest
from module_platform.manifest.models import Manifest
from module_platform.manifest.validate import validate
from module_platform.runtime import meta
from module_platform.runtime.shell import shell_policy

# The screens and parts of docs/SCREENS.md, "Groups, steps, checklists, trees and maps": a list in
# groups that opens its records beside it, a week of hours, a record's stages and checklist, a
# tree of parts and a map of sites.
SITES = """
module: sites
title: Baustellen
description: Baustellen, ihre Termine und Stücklisten.
version: 1.0.0
entities:
  site:
    label: {one: Baustelle, many: Baustellen}
    title: "{name}"
    fields:
      name: {type: text, label: Name, required: true}
      manager: {type: person, label: Bauleitung}
      city: {type: text, label: Ort}
      budget: {type: money, label: Budget}
      lat: {type: decimal, label: Breite, decimals: 6}
      lng: {type: decimal, label: Länge, decimals: 6}
      status: {type: choice, label: Stand, default: planning,
               options: [{value: planning, label: In Planung, tone: yellow},
                         {value: running, label: Läuft, tone: green},
                         {value: done, label: Fertig, tone: gray}]}
      stage: {type: choice, label: Phase, default: offer,
              options: [{value: offer, label: Angebot}, {value: order, label: Auftrag},
                        {value: invoice, label: Rechnung}, {value: paid, label: Bezahlt}]}
  point:
    label: {one: Prüfpunkt, many: Prüfpunkte}
    title: "{text}"
    parent: site
    fields:
      text: {type: text, label: Prüfpunkt, required: true}
      done: {type: bool, label: Erledigt}
  visit:
    label: {one: Termin, many: Termine}
    title: "{subject}"
    fields:
      subject: {type: text, label: Betreff, required: true}
      begins: {type: datetime, label: Beginn, required: true}
      ends: {type: datetime, label: Ende}
      day: {type: date, label: Tag}
  part:
    label: {one: Teil, many: Stückliste}
    title: "{name}"
    fields:
      name: {type: text, label: Bezeichnung, required: true}
      quantity: {type: int, label: Menge}
      assembly: {type: ref, to: part, label: Baugruppe}
      site: {type: ref, to: site, label: Baustelle}
screens:
  sites:
    kind: list
    entity: site
    columns: [name, city, status, manager]
    group_by: status
    side: true
  site:
    kind: record
    entity: site
    header: {badge: status, stages: stage, fields: [manager, budget]}
    sections:
      - {title: Baustelle, fields: [name, city, budget, status, stage]}
      - {title: Prüfliste, children: point, columns: [text], check: done}
  week:
    kind: calendar
    entity: visit
    start: begins
    end: ends
    view: week
  parts:
    kind: tree
    entity: part
    parent: assembly
    columns: [name, quantity]
  map:
    kind: map
    entity: site
    lat: lat
    lng: lng
    label: name
    color_by: status
    fields: [city, budget, manager]
navigation:
  group: Bau
  items:
    - {screen: map, label: Karte}
    - {screen: sites, label: Baustellen}
    - {screen: week, label: Termine}
  more:
    - {group: Verwaltung, title: Stücklisten, items: [{screen: parts, label: Stückliste}]}
"""


def manifest(text: str = SITES) -> Manifest:
    return Manifest.model_validate(yaml.safe_load(text))


def test_groups_steps_checklists_trees_and_maps_hold():
    assert validate({"sites": manifest()}, {}) == []


@pytest.mark.parametrize(
    ("old", "new", "problem"),
    [
        (
            "group_by: status",
            "group_by: city",
            "`group_by` takes a choice or bool or ref or person field; `city` is a text field.",
        ),
        ("group_by: status", "group_by: weather", "`weather` is not a field of `site`"),
        (
            "    group_by: status\n",
            "    group_by: status\n    card: {title: name}\n",
            "`group_by` puts rows under headings; a list with `card` has no rows",
        ),
        ("side: true", "side: often", "`side`: should be a valid boolean"),
        (
            "view: week",
            "view: day",
            "`view` is `day` but must be one of 'month', 'week' or 'year'.",
        ),
        ("start: begins", "start: day", "`start` takes a datetime field; `day` is a date field."),
        (
            "    view: week\n",
            "    view: week\n    group_by: subject\n",
            "A calendar with `view: week` has no `timeline` and no `group_by`.",
        ),
        (
            "    start: begins\n    end: ends\n    view: week\n",
            "    start: day\n    view: year\n    timeline: true\n",
            "A calendar with `view: year` has no `timeline` and no `group_by`.",
        ),
        (
            "    view: week\n",
            "    view: week\n    timeline: true\n",
            "A calendar with `view: week` has no `timeline` and no `group_by`.",
        ),
        ("stages: stage", "stages: city", "`stages` takes a choice field; `city` is a text field."),
        (
            "stages: stage",
            "stages: status",
            "`stages` shows the steps of another choice than the `badge`",
        ),
        ("check: done", "check: text", "`check` takes a bool field; `text` is a text field."),
        ("check: done", "check: closed", "`closed` is not a field of `point`"),
        (
            "{title: Baustelle, fields: [name, city, budget, status, stage]}",
            "{title: Baustelle, fields: [name, city, budget, status, stage], check: name}",
            "`check` ticks children off: it belongs to a `children` section",
        ),
        (
            "parent: assembly",
            "parent: site",
            "`parent` is a reference of `part` to itself (`type: ref, to: part`); `site` is none. "
            "Such references of `part`: `assembly`.",
        ),
        ("columns: [name, quantity]", "columns: []", "`columns` needs at least 1 entry."),
        ("entity: part\n    parent", "entity: piece\n    parent", "`piece` is not an entity"),
        ("lat: lat\n", "lat: budget\n", "`lat` takes a decimal field; `budget` is a money field."),
        ("lng: lng\n", "lng: city\n", "`lng` takes a decimal field; `city` is a text field."),
        (
            "color_by: status",
            "color_by: manager",
            "`color_by` takes a choice field; `manager` is a person field.",
        ),
        ("label: name", "label: title", "`title` is not a field of `site`"),
        (
            "fields: [city, budget, manager]",
            "fields: [city, budget, manager, name]",
            "`fields`: Tuple should have at most 3 items",
        ),
    ],
)
def test_a_wrong_part_is_said_in_a_sentence(tmp_path, old, new, problem):
    assert old in SITES
    path = tmp_path / "module.yaml"
    path.write_text(SITES.replace(old, new))
    try:
        problems = [item.message for item in validate({"sites": load_manifest(path)}, {})]
    except ManifestError as error:
        problems = error.problems
    assert any(problem in found for found in problems), problems


def test_meta_gives_the_shell_the_parts_as_the_person_may_see_them():
    declared = manifest()
    screens = meta._screens(declared, {name: e.fields for name, e in declared.entities.items()})
    assert (screens["sites"]["group_by"], screens["sites"]["side"]) == ("status", True)
    assert screens["site"]["header"]["stages"] == "stage"
    assert screens["site"]["sections"][1]["check"] == "done"
    assert screens["week"]["view"] == "week"
    assert {key: screens["parts"][key] for key in ("title", "parent", "columns")} == {
        "title": "Stückliste",
        "parent": "assembly",
        "columns": ["name", "quantity"],
    }
    assert {key: screens["map"][key] for key in ("title", "label", "color_by", "fields")} == {
        "title": "Baustellen",
        "label": "name",
        "color_by": "status",
        "fields": ["city", "budget", "manager"],
    }


# What the person may not see leaves its part; a tree or map without what it stands on goes.
@pytest.mark.parametrize(
    ("hidden", "shown"),
    [
        (
            {"site": {"status", "stage", "budget"}, "point": {"done"}},
            {
                "group_by": None,
                "stages": None,
                "check": None,
                "color_by": None,
                "fields": ["city", "manager"],
                "screens": {"sites", "site", "week", "parts", "map"},
            },
        ),
        ({"site": {"lat"}, "part": {"assembly"}}, {"screens": {"sites", "site", "week"}}),
        ({"part": {"name", "quantity"}}, {"screens": {"sites", "site", "week", "map"}}),
    ],
)
def test_a_hidden_field_takes_its_part_or_its_screen_away(hidden, shown):
    declared = manifest()
    visible = {
        name: {field: spec for field, spec in e.fields.items() if field not in hidden.get(name, ())}
        for name, e in declared.entities.items()
    }
    screens = meta._screens(declared, visible)
    assert set(screens) & set(declared.screens) == shown["screens"]
    drawn = {
        "group_by": screens["sites"]["group_by"],
        "stages": screens["site"]["header"]["stages"],
        "check": screens["site"]["sections"][1]["check"],
        **(
            {"color_by": screens["map"]["color_by"], "fields": screens["map"]["fields"]}
            if "map" in screens
            else {}
        ),
    }
    assert {key: drawn[key] for key in shown if key != "screens"} == {
        key: value for key, value in shown.items() if key != "screens"
    }


# The page reaches its own address, the platform's analytics relay and the street map's host for
# a map screen's style, tiles, glyphs and sprites, and nothing else.
def test_the_shell_reaches_the_street_map_and_nothing_more():
    policy = dict(
        directive.strip().split(" ", 1)
        for directive in shell_policy(("https://platform.example.test",)).split(";")
    )
    assert policy["connect-src"] == (
        "'self' https://tiles.versatiles.org https://platform.example.test/relay/"
    )
    assert policy["img-src"] == "'self' data: blob:"
    assert policy["script-src"] == "'self' blob:"
    assert "worker-src" not in policy
    assert "*" not in "".join(policy.values())
