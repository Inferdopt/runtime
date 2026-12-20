from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from module_platform.manifest.loading import (
    ManifestError,
    load_capabilities,
    load_manifest,
    load_modules,
    load_yaml,
)
from module_platform.manifest.models import Strict

VALID = """\
module: notes
title: Notizen
description: Notizen schreiben.
version: 1.0.0
entities:
  note:
    label: {one: Notiz, many: Notizen}
    title: "{text}"
    fields:
      text: {type: text, label: Text}
      state: {type: choice, options: [{value: open, label: Offen}], default: open}
actions:
  tidy: {label: Aufräumen, handler: actions.tidy}
screens:
  notes: {kind: list, entity: note, columns: [text], where: {state: open}}
schedules:
  - {action: tidy, every: day, at: "06:00"}
settings:
  days: {type: int, label: Tage, default: 14}
rights:
  default: {read: own, write: own}
"""


class Document(Strict):
    value: Any


def test_the_fixture_modules_and_capabilities_load(fixture_manifests, fixture_capabilities):
    assert list(fixture_manifests) == ["customers", "offers"]
    assert list(fixture_capabilities) == ["customers.v1", "offers.v1"]
    assert fixture_manifests["offers"].entities["offer_line"].parent == "offer"


@pytest.mark.parametrize(
    ("written", "read"),
    [
        ("true", True),
        ("false", False),
        ("True", "True"),
        ("on", "on"),
        ("off", "off"),
        ("yes", "yes"),
        ("no", "no"),
        ("01234", 1234),
        ("-7", -7),
        ("0x10", "0x10"),
        ("1_000", "1_000"),
        ("12:30", "12:30"),
        ("1.5", 1.5),
        ("1e3", 1000.0),
        ("1.0.0", "1.0.0"),
        ("2026-01-31", "2026-01-31"),
        ("~", None),
        ("null", None),
        ("", None),
        ("'5'", "5"),
        ("[on, 1]", ["on", 1]),
    ],
)
def test_yaml_is_read_as_yaml_1_2(tmp_path, written, read):
    path = tmp_path / "document.yaml"
    path.write_text(f"value: {written}\n")
    assert load_yaml(path, Document).value == read


@pytest.mark.parametrize(
    ("old", "new", "expected"),
    [
        (
            "module: notes",
            "module: Notes",
            "line 1, at module: `module` is `Notes` but must be a lower-case identifier",
        ),
        ("title: Notizen\n", "", "line 1: `title` is missing; add it."),
        (
            "version: 1.0.0",
            "version: 1.0",
            "line 4, at version: `version` is `1.0` but must be a text; put it in quotes.",
        ),
        (
            "version: 1.0.0",
            "version: v1",
            "`version` is `v1` but must be a version such as `1.0.0`.",
        ),
        (
            "version: 1.0.0",
            "version: 1.0.0\ncolour: red",
            "line 5, at colour: `colour` is not a known key here; the known keys are: module, "
            "title,",
        ),
        (
            '    title: "{text}"\n',
            '    title: "{text}"\n    colour: red\n',
            "at entities.note.colour: `colour` is not a known key here; the known keys are: label, "
            "description, title, parent, mentionable, locked_when, marks, fields, rules, on_save, "
            "import.",
        ),
        (
            '    title: "{text}"\n',
            '    title: "{text}"\n    import: true\n    importing: {key: [text]}\n',
            "at entities.note.importing: `importing` is written `import` here, and only once; put "
            "both into `import`.",
        ),
        (
            '    title: "{text}"\n',
            '    title: "{text}"\n    import: {keys: [text]}\n',
            "at entities.note.import.keys: `keys` is not a known key here; the known keys are: "
            "key, fields.",
        ),
        (
            "label: Text}",
            "label: Text, requird: true}",
            "at entities.note.fields.text.requird: `requird` is not a known key here; the known "
            "keys are: type, label, help, required,",
        ),
        (
            "type: text",
            "type: string",
            "at entities.note.fields.text.type: `type` is `string` but must be one of 'text', "
            "'longtext'",
        ),
        (
            "type: text",
            "type: ref",
            "line 10, at entities.note.fields.text: A ref field needs `to`.",
        ),
        (
            "default: open",
            "default: [open]",
            "at entities.note.fields.state.default: `default` must be a text, a number, `true` "
            "or `false`.",
        ),
        (
            "kind: list",
            "kind: chart",
            "at screens.notes: `kind` is `chart` but must be one of 'list', 'record', 'board', "
            "'dashboard', 'calendar', 'table', 'grid', 'tree', 'map', 'custom', 'canvas'.",
        ),
        ("kind: list, ", "", "at screens.notes: `kind` is missing; add it."),
        (
            "columns: [text]",
            "colums: [text]",
            "at screens.notes.colums: `colums` is not a known key here; the known keys are: "
            "kind, entity, title, columns, search, filters, where, sort, empty, totals, card, "
            "group_by, side.",
        ),
        (
            "columns: [text]",
            "columns: []",
            "at screens.notes.columns: `columns` needs at least 1 entry.",
        ),
        (
            "where: {state: open}",
            "where: {state: {like: open}}",
            "at screens.notes.where: `like` on `state` is not a comparison; the comparisons are: "
            "eq, ne, lt, lte, gt, gte, in, not_in, contains, null.",
        ),
        (
            "where: {state: open}",
            "where: {state: [open]}",
            "at screens.notes.where: `state` is given a list; write `{in: [...]}` for one of "
            "several values.",
        ),
        (
            "where: {state: open}",
            "where: {state: {in: open}}",
            "at screens.notes.where: `in` on `state` needs a list of values, or "
            "`{entity: …, field: …, where: {…}}`.",
        ),
        (
            "where: {state: open}",
            "where: {state: {null: yes}}",
            "at screens.notes.where: `null` on `state` needs `true` or `false`.",
        ),
        (
            "where: {state: open}",
            "where: {state: {}}",
            "at screens.notes.where: `state` has no comparison; write a value or one such as "
            "`{gte: 100}`.",
        ),
        (
            'every: day, at: "06:00"',
            'every: hour, at: "06:00"',
            "at schedules[0]: `every: hour` runs at the full hour and takes no `at` or `on`.",
        ),
        (
            'every: day, at: "06:00"',
            "every: day",
            'at schedules[0]: `every: day` needs `at`, the time of day, such as "06:00".',
        ),
        (
            'every: day, at: "06:00"',
            "every: day, at: 6 Uhr",
            "at schedules[0].at: `at` is `6 Uhr` but must be a time of day in quotes, such as "
            '`"06:00"`.',
        ),
        (
            'every: day, at: "06:00"',
            'every: day, at: "06:00", on: mon',
            "at schedules[0]: `every: day` takes no `on`; `on` names the days of `every: week` or "
            "`every: month`.",
        ),
        (
            'every: day, at: "06:00"',
            'every: month, at: "06:00"',
            "at schedules[0]: `every: month` needs `on`: a day from 1 to 28, `first_workday` or "
            "`last_workday` (Monday to Friday).",
        ),
        (
            'every: day, at: "06:00"',
            'every: month, at: "06:00", on: 31',
            "at schedules[0]: `every: month` needs `on`: a day from 1 to 28,",
        ),
        (
            'every: day, at: "06:00"',
            'every: week, at: "06:00", on: 3',
            "at schedules[0]: `on` of `every: week` is a weekday (`mon` … `sun`) or a list of "
            "them.",
        ),
        (
            'every: day, at: "06:00"',
            'every: year, at: "06:00"',
            "at schedules[0].every: `every` is `year` but must be one of 'hour', 'day', "
            "'weekdays',",
        ),
        (
            "text: {type: text, label: Text}",
            "text: {type: text, label: Text, readonly: true, required: true}",
            "at entities.note.fields.text: A readonly field that is required needs a `default` or "
            "`auto`: no person may fill it.",
        ),
        (
            "days: {type: int, label: Tage, default: 14}",
            "days: {type: ref, label: Tage}",
            "at settings.days.type: `type` is `ref` but must be one of 'text', 'longtext', 'int',",
        ),
        (
            "days: {type: int, label: Tage, default: 14}",
            "days: {type: choice, label: Tage}",
            "at settings.days: A choice setting needs `options`.",
        ),
        (
            "days: {type: int, label: Tage, default: 14}",
            "days: {type: int, default: 14, required: true}",
            "at settings.days.required: `required` is not a known key here; the known keys are: "
            "type, label, help, default, options, texts, print, example.",
        ),
        (
            "read: own",
            "read: mine",
            "at rights.default.read: `read` is `mine` but must be one of `none`, `own`, `team`, "
            "`selected`, `all`, `follows:<ref field>` or `named:<person field>`.",
        ),
        (
            "title: Notizen",
            "title: Notizen\ntitle: Zettel",
            "line 3: this is not valid YAML: the key `title` appears twice.",
        ),
        ("title: Notizen", "title: [Notizen", "this is not valid YAML:"),
        ("title: Notizen", "title: {a: Wert [MN/m²]}", "The line reads: title: {a: Wert [MN/m²]}"),
        (VALID, "- just\n- a list\n", "line 1: the file must be a mapping of keys and values."),
    ],
)
def test_a_wrong_manifest_is_explained_with_file_place_and_sentence(tmp_path, old, new, expected):
    path = tmp_path / "module.yaml"
    assert old in VALID
    path.write_text(VALID.replace(old, new))
    with pytest.raises(ManifestError) as raised:
        load_manifest(path)
    assert any(expected in problem for problem in raised.value.problems), raised.value.problems
    assert all(problem.startswith(f"{path}") for problem in raised.value.problems)


def test_a_missing_file_is_a_manifest_error(tmp_path):
    with pytest.raises(ManifestError, match="cannot be read"):
        load_manifest(tmp_path / "module.yaml")


def test_a_file_that_lies_there_as_before_is_not_read_again_and_a_rewritten_one_is(tmp_path):
    path = tmp_path / "module.yaml"
    path.write_text(VALID)
    first = load_manifest(path)

    assert load_manifest(path) is first
    path.write_text(VALID.replace("title: Notizen", "title: Notizen und Zettel"))
    assert load_manifest(path).title == "Notizen und Zettel"


def test_every_problem_of_every_module_is_reported_at_once(tmp_path):
    for folder, text in (
        ("notes", VALID.replace("type: text", "type: string").replace("read: own", "read: mine")),
        ("memos", VALID),
        ("tasks", VALID.replace("module: notes", "module: tasks")),
    ):
        (tmp_path / "modules" / folder).mkdir(parents=True)
        (tmp_path / "modules" / folder / "module.yaml").write_text(text)
    with pytest.raises(ManifestError) as raised:
        load_modules(tmp_path)
    assert [Path(problem.split(",")[0]).parent.name for problem in raised.value.problems] == [
        "memos",
        "notes",
        "notes",
    ]
    assert "`module` is `notes` but the folder is named `memos`; both must be the same." in str(
        raised.value
    )


def test_a_capability_file_is_named_like_its_capability(tmp_path):
    (tmp_path / "capabilities").mkdir()
    (tmp_path / "capabilities" / "notes.v1.yaml").write_text(
        "capability: notes.v2\nmodule: notes\n"
    )
    with pytest.raises(
        ManifestError, match=r"the file is named `notes[.]v1`; both must be the same"
    ):
        load_capabilities(tmp_path)


def test_the_new_keys_load_and_a_null_comparison_survives_yaml(tmp_path):
    path = tmp_path / "module.yaml"
    path.write_text(
        VALID.replace("where: {state: open}", "where: {state: {null: false, in: [open]}}")
        .replace('at: "06:00"', "at: 06:00, on: fri".replace("day", "week"))
        .replace("every: day", "every: week")
        .replace('title: "{text}"', 'title: "{text}"\n    locked_when: "state != \'open\'"')
    )
    manifest = load_manifest(path)
    assert manifest.screens["notes"].where == {"state": {"null": False, "in": ["open"]}}
    schedule = manifest.schedules[0]
    assert (schedule.action, schedule.every, schedule.at, schedule.on) == (
        "tidy",
        "week",
        "06:00",
        "fri",
    )
    assert manifest.entities["note"].locked_when == "state != 'open'"
    assert manifest.settings["days"].default == 14


START = "start: {figure: {label: offen, entity: note, metric: count, where: {state: open}}}"


@pytest.mark.parametrize(
    ("added", "expected"),
    [
        ("icon: Clipboard", "at icon: `icon` is `Clipboard` but must be a lucide icon name in "
         "kebab-case, such as `clipboard-list` or `truck`."),
        ("icon: clipboard_list", "`icon` is `clipboard_list` but must be a lucide icon name"),
        ("icon: -truck", "`icon` is `-truck` but must be a lucide icon name"),
        ("start: {hint: {label: x, entity: note, metric: count}}", "at start: `start` shows a "
         "`figure` (a `hint` only beside it) or `widgets`"),
        ("start: {figure: {label: x, entity: note, metric: sum}}", "at start.figure: `count` "
         "takes no field; every other metric needs one."),
        ("start: {figure: {label: x, entity: note, metric: count, colour: red}}", "at "
         "start.figure.colour: `colour` is not a known key here"),
        (START.replace("}}}", "}}, hint: {label: x, entity: note, metric: count, "
                       "attention: maybe}}"), "at start.hint.attention:"),
        (START.replace("}}}", "}}, tile: {}}"), "at start.tile: `tile` is not a known key here; "
         "the known keys are: figure, hint, widgets."),
        ('web: {purpose: " "}', "at web.purpose: `purpose` is empty; write it."),
        ("mail: {outside: {purpose: ''}}", "at mail.outside.purpose: `purpose` is empty"),
    ],
)  # fmt: skip
def test_a_wrong_icon_or_start_is_explained(tmp_path, added, expected):
    path = tmp_path / "module.yaml"
    path.write_text(f"{VALID}{added}\n")
    with pytest.raises(ManifestError) as raised:
        load_manifest(path)
    assert any(expected in problem for problem in raised.value.problems), raised.value.problems


def test_an_icon_and_a_start_block_load_and_both_may_be_left_out(tmp_path):
    path = tmp_path / "module.yaml"
    path.write_text(VALID)
    plain = load_manifest(path)
    hint = "hint: {label: alt, entity: note, metric: count, attention: true}"
    path.write_text(f"{VALID}icon: clipboard-list\n{START.replace('}}}', '}}, ' + hint + '}')}\n")
    manifest = load_manifest(path)
    assert (plain.icon, plain.start) == (None, None)
    assert manifest.icon == "clipboard-list"
    figure = manifest.start.figure
    assert (figure.label, figure.where) == ("offen", {"state": "open"})
    assert (manifest.start.hint.attention, manifest.start.hint.label) == (True, "alt")
