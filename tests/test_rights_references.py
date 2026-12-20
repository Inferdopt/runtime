from __future__ import annotations

import time
from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
from foundation_support import Passes
from psycopg.rows import dict_row

from module_platform.database.pool import open_pool
from module_platform.database.sync import sync
from module_platform.manifest.models import Manifest

REFERENCES = [f"place_{n}" for n in range(1, 11)]
# An editorial plan's case: a week points ten times at findings, a post points at its week.
EDITORIAL = {
    "module": "editorial",
    "title": "Redaktion",
    "description": "Wochen, Funde und Beiträge.",
    "version": "1.0.0",
    "entities": {
        "finding": {
            "label": {"one": "Fund", "many": "Funde"},
            "title": "{title}",
            "fields": {"title": {"type": "text", "label": "Titel", "required": True}},
        },
        "week": {
            "label": {"one": "Woche", "many": "Wochen"},
            "title": "{title}",
            "fields": {
                "title": {"type": "text", "label": "Titel", "required": True},
                **{name: {"type": "ref", "to": "finding", "label": name} for name in REFERENCES},
            },
        },
        "post": {
            "label": {"one": "Beitrag", "many": "Beiträge"},
            "title": "{text}",
            "fields": {
                "week": {"type": "ref", "to": "week", "label": "Woche", "required": True},
                "text": {"type": "text", "label": "Text"},
            },
        },
    },
    "rights": {
        "positions": {
            "Redaktion": {
                name: {"read": "all", "write": "all"} for name in ("finding", "week", "post")
            }
        }
    },
}


@pytest.fixture
def editorial(org) -> Iterator[dict[str, Any]]:
    with psycopg.connect(org.owner_dsn, autocommit=True, row_factory=dict_row) as owner:
        sync(owner, {"editorial": Manifest.model_validate(EDITORIAL)})
        editor = Passes(org, owner).person("Ingo", positions=("Redaktion",))
        findings = [
            owner.execute(
                "insert into m_editorial.finding (title) values (%s) returning id", (f"Fund {n}",)
            ).fetchone()["id"]
            for n in range(300)
        ]
        places = ", ".join(REFERENCES)
        weeks = [
            owner.execute(
                f"insert into m_editorial.week (title, {places}) values (%s, "
                + ", ".join(["%s"] * len(REFERENCES))
                + ") returning id",
                (f"Woche {n}", *findings[n * 10 : n * 10 + 10]),
            ).fetchone()["id"]
            for n in range(30)
        ]
        with open_pool(org.runtime_dsn) as pool:
            yield {"owner": owner, "pool": pool, "editor": editor, "weeks": weeks}


def _as_editor(world: dict[str, Any], statement: str, *values: Any) -> tuple[float, list[Any]]:
    with world["pool"].connection() as conn, conn.transaction():
        conn.execute("select set_config('app.pass', %s, true)", (world["editor"].token,))
        started = time.perf_counter()
        rows = conn.execute(statement, values).fetchall()
        return time.perf_counter() - started, rows


def _policy_chars(world: dict[str, Any], table: str, policy: str) -> int:
    return (
        world["owner"]
        .execute(
            "select length(coalesce(with_check, qual)) as size from pg_policies "
            "where schemaname = 'm_editorial' and tablename = %s and policyname = %s",
            (table, policy),
        )
        .fetchone()["size"]
    )


# Before, every reference added a subquery with the target's rules spelled out to every policy of
# the week and of what points at it, whether a rule followed it or not: a post's insert policy was
# 10 KB, planning it took about 300 ms and a save 1 to 4 seconds. Now the references are one check
# the policy calls only while a rule follows one.
def test_ten_references_cost_a_save_nothing_when_no_rule_follows_them(editorial):
    week = editorial["weeks"][0]
    insert = "insert into m_editorial.post (week, text) values (%s, 'Text') returning id"
    for statement in (
        insert,
        "update m_editorial.week set title = 'Neu' where id = %s returning id",
    ):
        timings = sorted(_as_editor(editorial, statement, week)[0] for _ in range(7))
        assert timings[3] < 0.5, timings
    _, plan = _as_editor(editorial, f"explain (analyze, summary) {insert}", week)
    planning = next(row for row in plan if "Planning Time" in next(iter(row.values())))
    assert float(next(iter(planning.values())).split()[2]) < 100
    # the policies do not grow with the references
    assert _policy_chars(editorial, "post", "can_insert") < 1500
    assert _policy_chars(editorial, "week", "can_update") < 1500
