from __future__ import annotations

from datetime import date
from pathlib import Path

import psycopg
import pytest
from foundation_support import REMOVE, changed

from module_platform.database.sync import plan, sync
from module_platform.graph import structure
from module_platform.manifest.loading import load_capabilities, load_modules
from module_platform.manifest.validate import validate

PACKAGE = Path(__file__).parent / "fixtures"
MANIFESTS = load_modules(PACKAGE)


def problems(changes) -> list[tuple[str, str]]:
    manifests = changed(MANIFESTS, [("planning", where, value) for where, value in changes])
    found = validate(manifests, load_capabilities(PACKAGE), code_root=PACKAGE)
    return [(problem.where, problem.message) for problem in found]


def test_the_fixture_module_is_sound():
    assert problems([]) == []


@pytest.mark.parametrize(
    ("changes", "where", "said"),
    [
        (
            [("entities.job.rules", [{"check": "day < today"}])],
            "entities.job.rules[0].check",
            "`today` cannot be used in a rule the database keeps",
        ),
        (
            [("entities.job.rules", [{"check": "hours + 1"}])],
            "entities.job.rules[0].check",
            "`check` must answer yes or no",
        ),
        (
            [("entities.job.rules", [{"check": "date(day) == day"}])],
            "entities.job.rules[0].check",
            "`date` is not a function",
        ),
        (
            [("entities.job.rules", [{"unique": ["machine", "dayy"]}])],
            "entities.job.rules[0]",
            "`dayy` is not a field of `job`",
        ),
        (
            [("entities.job.rules", [{"capacity": {"per": ["week(machine)"], "max": 3}}])],
            "entities.job.rules[0].capacity.per",
            "`week(machine)` needs a date field",
        ),
        (
            [("entities.job.rules", [{"capacity": {"per": ["day"], "sum": "subject", "max": 3}}])],
            "entities.job.rules[0].capacity.sum",
            "`subject` is no number field.",
        ),
        (
            [("entities.job.rules", [{"capacity": {"per": ["day"], "max": "settings.nope"}}])],
            "entities.job.rules[0].capacity.max",
            "must name a number setting of this module; they are: `jobs_per_week`",
        ),
        (
            [("entities.job.rules", [{"capacity": {"per": ["day"], "max": "subject.hours"}}])],
            "entities.job.rules[0].capacity.max",
            "must be `<ref field>.<number field>`, a ref field of `job` among: `machine`",
        ),
        (
            [("entities.job.rules", [{"no_overlap": {"start": "day", "end": "hours"}}])],
            "entities.job.rules[0].no_overlap",
            "both be date fields or both datetime fields",
        ),
        (
            [("entities.job.rules", [{"unique": ["machine", "day"], "where": "status == 'x'"}])],
            "entities.job.rules[0].where",
            "compares `status` with `x`, which is not one of its options",
        ),
        (
            [("entities.machine.fields.planned_hours.rollup.via", "subject")],
            "entities.machine.fields.planned_hours.rollup.via",
            "`via` names a ref field of `job` that points at `machine`; those are: `machine`.",
        ),
        (
            [("entities.part", {"label": {"one": "Teil", "many": "Teile"}, "parent": "job",
                                "title": "{subject}",
                                "fields": {"subject": {"type": "text", "label": "Teil"},
                                           "hours": {"type": "decimal", "label": "Stunden"}}}),
             ("entities.job.fields.part_hours", {"type": "decimal", "label": "Teilstunden",
                                                 "rollup": {"entity": "part", "field": "hours",
                                                            "op": "sum", "via": "job"}})],
            "entities.job.fields.part_hours.rollup.via",
            "`part` is a child entity of `job`: a rollup over the children needs no `via`",
        ),
        (
            [("entities.machine.fields.planned_hours.rollup.where", "day < today")],
            "entities.machine.fields.planned_hours.rollup.where",
            "`today` cannot be used",
        ),
        (
            [("entities.absence.on_save", "rules.nothing")],
            "entities.absence.on_save",
            "`rules.nothing` needs a function `nothing` in `rules.py`",
        ),
        (
            [("screens.overview.charts", [{"title": "x", "entity": "job", "metric": "count",
                                           "by": "hours", "period": "week"}])],
            "screens.overview.charts[0].period",
            "`period` counts by day, week, month or year of a date field",
        ),
        (
            [("screens.plan.group_by", "hours")],
            "screens.plan.group_by",
            "`group_by` takes a ref or person or choice field; `hours` is a decimal field.",
        ),
        (
            [("screens.load.route", "/nowhere")],
            "screens.load.route",
            'The rows come from `@route("GET", "/nowhere")` in `routes.py`',
        ),
        (
            [("screens.load.chart.y", ["machine"])],
            "screens.load.chart.y",
            "`machine` is no number column.",
        ),
        (
            [("screens.plan.where", {"machine": {"not_in": {"entity": "tier", "field": "nope"}}})],
            "screens.plan.where",
            "`nope` is not a field of `tier`",
        ),
        (
            [("screens.week_load.rows", "hours")],
            "screens.week_load.rows",
            "`rows` takes a choice or person or ref field; `hours` is a decimal field.",
        ),
        (
            [("screens.week_load.date", "subject")],
            "screens.week_load.date",
            "`date` takes a date field; `subject` is a text field.",
        ),
        (
            [("screens.week_load.value", {"metric": "sum", "field": "status"})],
            "screens.week_load.value.field",
            "`status` is a choice field",
        ),
        (
            [("screens.week_load.value", {"metric": "sum", "field": "nope"})],
            "screens.week_load",
            "`nope` is not a field of `job`",
        ),
        (
            [("screens.week_load.limit", "settings.nope")],
            "screens.week_load.limit",
            "must name a number setting of this module; they are: `jobs_per_week`",
        ),
        (
            [("screens.week_load.limit", "machine.name")],
            "screens.week_load.limit",
            "`name` must be a number field of `planning.machine`",
        ),
        (
            [("screens.week_load.rows", "status"),
             ("screens.week_load.limit", "machine.daily_hours")],
            "screens.week_load.limit",
            "a ref field of `job` among: nothing",
        ),
        (
            [("screens.week_load.edit", True)],
            "screens.week_load.edit",
            "`subject` is required without a default. Leave `edit` out.",
        ),
        (
            [("screens.week_load.edit", True), ("screens.week_load.value", {"metric": "count"})],
            "screens.week_load.edit",
            "a count has none",
        ),
        (
            [("screens.week_load.edit", True), ("screens.week_load.value.field", "planned_hours"),
             ("screens.week_load.entity", "machine"), ("screens.week_load.rows", "name"),
             ("screens.week_load.date", "last_day"), ("screens.week_load.limit", None),
             ("screens.week_load.where", {})],
            "screens.week_load.edit",
            "`last_day`, `planned_hours` cannot be typed",
        ),
        (
            [("screens.week_load.where", {"status": {"ne": "gone"}})],
            "screens.week_load.where",
            "`status` is compared with `gone`",
        ),
    ],
)  # fmt: skip
def test_a_wrong_declaration_is_named(changes, where, said):
    found = problems(changes)
    assert any(at == where and said in message for at, message in found), found


@pytest.fixture
def owner(org):
    with psycopg.connect(org.owner_dsn, autocommit=True) as conn:
        sync(conn, MANIFESTS)
        yield conn


def test_a_new_message_keeps_the_rule_and_a_removed_rule_goes(owner):
    said = [rule.model_dump() for rule in MANIFESTS["planning"].entities["absence"].rules]
    said[0]["message"] = "Anders gesagt."
    worded = changed(MANIFESTS, [("planning", "entities.absence.rules", said)])
    assert not [item for item in plan(owner, worded).items if item.statements]
    fewer = changed(MANIFESTS, [("planning", "entities.absence.rules", REMOVE)])
    report = sync(owner, fewer)
    assert report.applied.count("A rule of planning.absence is no longer kept.") == 3
    assert not [item for item in plan(owner, fewer).items if item.statements]


# A rule an earlier platform wrote differently (its recorded digest differs, or nothing was
# recorded) is written anew by the next sync, and only that one; then nothing is left to do.
def test_a_rule_an_earlier_platform_wrote_differently_is_renewed(owner):
    rules = sorted(
        name
        for (name,) in owner.execute("select name from platform.generated")
        if name.startswith("absence__rule_")
    )
    assert len(rules) == 3
    owner.execute("update platform.generated set digest = 'older' where name = %s", (rules[0],))
    owner.execute("delete from platform.generated where name = %s", (rules[1],))
    report = sync(owner, MANIFESTS)
    assert report.applied.count("Renew a rule of planning.absence.") == 2
    assert not [item for item in plan(owner, MANIFESTS).items if item.statements]


def test_a_rule_that_existing_records_break_is_refused(owner):
    fewer = changed(MANIFESTS, [("planning", "entities.absence.rules", REMOVE)])
    sync(owner, fewer)
    person = owner.execute(
        "insert into platform.person (name, email) values ('Eva', 'eva@example.test') returning id"
    ).fetchone()[0]
    for _ in range(2):
        owner.execute(
            "insert into m_planning.absence (reason, person, team, first_day, last_day) "
            "values ('Urlaub', %s, 'nord', %s, %s)",
            (person, date(2026, 11, 23), date(2026, 11, 24)),
        )
    refused = plan(owner, MANIFESTS).refused
    assert (
        refused
        == (
            "A rule of `planning.absence` does not hold for records that exist already; correct "
            "those records or change the rule.",
        )
        * 2
    )


# A rule over a field the same change adds cannot ask the records before the field is there; the
# database asks them as the rule is made.
def test_a_rule_over_a_new_field_is_made_on_existing_records(owner):
    fewer = changed(MANIFESTS, [("planning", "entities.absence.rules", REMOVE)])
    sync(owner, fewer)
    person = owner.execute(
        "insert into platform.person (name, email) values ('Eva', 'eva@example.test') returning id"
    ).fetchone()[0]
    owner.execute(
        "insert into m_planning.absence (reason, person, team, first_day, last_day) "
        "values ('Urlaub', %s, 'nord', %s, %s)",
        (person, date(2026, 11, 23), date(2026, 11, 24)),
    )
    approved = {"type": "bool", "label": "Genehmigt", "default": False}
    rule = [{"check": "not approved or reason != null"}]
    more = changed(
        fewer,
        [
            ("planning", "entities.absence.fields.approved", approved),
            ("planning", "entities.absence.rules", rule),
        ],
    )
    assert not plan(owner, more).refused
    assert "Keep a rule of planning.absence." in sync(owner, more).applied


def test_the_graph_knows_the_new_screens():
    built = structure.build(MANIFESTS)
    uses = {str(edge) for edge in built.edges.values() if edge.kind == "uses"}
    assert any("screen:planning.plan" in edge and "field:planning.job.day" in edge for edge in uses)
    assert structure.shown_fields(MANIFESTS["planning"], "job") >= {"day", "machine", "hours"}


@pytest.mark.parametrize(
    ("grid", "said"),
    [
        ({"value": {"metric": "count", "field": "hours"}}, "`count` takes no field"),
        ({"value": {"metric": "sum"}}, "`sum` needs one"),
        ({"value": {"metric": "avg", "field": "hours"}}, "'count' or 'sum'"),
        ({"limit": -5}, "greater than 0"),
        ({"limit": "fourty"}, "pattern"),
        ({"period": "day"}, "'week' or 'month'"),
    ],
)
def test_a_grid_the_manifest_cannot_hold_is_refused(grid, said):
    changes = [("planning", f"screens.week_load.{key}", value) for key, value in grid.items()]
    with pytest.raises(ValueError, match=said):
        changed(MANIFESTS, changes)
