from __future__ import annotations

import hashlib
import re
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import psycopg
from psycopg import sql
from psycopg.rows import tuple_row
from psycopg.types.json import Jsonb

from module_platform.database.sync import generated, patiently, sync
from module_platform.manifest.models import Manifest

SQL_DIRECTORY = Path(__file__).with_name("sql")
_PLACEHOLDER = re.compile(r"\{(owner|runtime)\}")
# What of the platform's code a database holds: `version`, the platform's own SQL (sql/*.sql);
# `generated`, what the platform's code writes for the database's modules (their rights, rules
# and rollups; database/sync.py `generated`). Applying either again takes tables for a moment,
# which live requests would wait behind, so a database in step is left alone.
_STAMP = "platform.bootstrapped"
_STAMPED = f"select to_jsonb(b) from {_STAMP} b"


# The platform's own tables and functions as this version of the code wants them.
def bootstrap(owner_conn: psycopg.Connection[Any], runtime_role: str) -> bool:
    roles, texts, version = _platform(owner_conn, runtime_role)
    if _stamp(owner_conn).get("version") == version:
        return False
    patiently(
        owner_conn,
        "Bringing up the platform's own tables.",
        lambda: _apply(owner_conn, texts, roles, version),
    )
    return True


# A database about to serve `manifests` with this version of the code: its platform SQL, then
# everything the code generates for those modules, written anew where an earlier platform wrote
# it differently (sync compares each part and changes only what differs). Done when a slot starts,
# so after a platform upgrade every database is in step before the new code serves it; recorded
# in the organization's activity log when it changed anything. Returns what it applied.
def upgrade(
    owner_conn: psycopg.Connection[Any], runtime_role: str, manifests: Mapping[str, Manifest]
) -> tuple[str, ...]:
    made = generated(manifests, runtime_role)
    renewed = bootstrap(owner_conn, runtime_role)
    if not renewed and _stamp(owner_conn).get("generated") == made:
        return ()
    applied = sync(owner_conn, manifests).applied
    owner_conn.execute(f"update {_STAMP} set generated = %s", (made,))
    if renewed or applied:
        owner_conn.execute(
            "insert into activity.event (type, source, attrs) values ('platform.upgraded', "
            "'system', %s)",
            (Jsonb({"platform": renewed, "applied": list(applied)}),),
        )
    return applied


def _platform(
    owner_conn: psycopg.Connection[Any], runtime_role: str
) -> tuple[dict[str, str], dict[str, str], str]:
    with owner_conn.cursor(row_factory=tuple_row) as cursor:
        roles = {
            "owner": cursor.execute("select current_user").fetchone()[0],
            "runtime": runtime_role,
        }
    files = sorted(SQL_DIRECTORY.glob("*.sql"))
    texts = {path.name: path.read_text(encoding="utf-8") for path in files}
    return roles, texts, hashlib.sha256(repr((roles, texts)).encode()).hexdigest()


def _stamp(owner_conn: psycopg.Connection[Any]) -> dict[str, Any]:
    with owner_conn.cursor(row_factory=tuple_row) as cursor:
        if not cursor.execute(f"select to_regclass('{_STAMP}')").fetchone()[0]:
            return {}
        found = cursor.execute(_STAMPED).fetchone()
    return found[0] if found else {}


def _apply(
    owner_conn: psycopg.Connection[Any], texts: dict[str, str], roles: dict[str, str], version: str
) -> None:
    for name, text in texts.items():
        try:
            owner_conn.execute(_with_roles(text, roles))
        except psycopg.Error as error:
            error.add_note(f"while applying {name}")
            raise
    owner_conn.execute(
        f"create schema if not exists platform; create table if not exists {_STAMP} (version text);"
        f"alter table {_STAMP} add column if not exists generated text"
    )
    # what was generated before is looked at again by the next upgrade
    owner_conn.execute(f"delete from {_STAMP}")
    owner_conn.execute(f"insert into {_STAMP} (version) values (%s)", (version,))


def _with_roles(text: str, roles: dict[str, str]) -> sql.Composed:
    # split() puts the captured placeholder names at the odd positions
    return sql.Composed(
        sql.Identifier(roles[part]) if index % 2 else sql.SQL(part)
        for index, part in enumerate(_PLACEHOLDER.split(text))
    )
