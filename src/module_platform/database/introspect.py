from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import psycopg
from psycopg.rows import dict_row

_TABLES = """
select c.oid, n.nspname as schema, c.relname as name, c.relrowsecurity as row_security,
       obj_description(c.oid, 'pg_class') as comment
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname ~ '^m_'
order by 2, 3
"""
_COLUMNS = """
select a.attrelid as oid, a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
       not a.attnotnull as nullable,
       case when a.attgenerated = '' then pg_get_expr(d.adbin, d.adrelid) end as "default",
       case when a.attgenerated <> '' then pg_get_expr(d.adbin, d.adrelid) end as generated,
       col_description(a.attrelid, a.attnum) as comment
from pg_attribute a
left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
where a.attrelid = any(%s::oid[]) and a.attnum > 0 and not a.attisdropped
order by a.attrelid, a.attnum
"""
_FOREIGN_KEYS = """
select k.conrelid as oid, k.conname as name, a.attname as "column",
       n.nspname || '.' || c.relname as target, k.convalidated as validated,
       case k.confdeltype when 'c' then 'cascade' when 'r' then 'restrict' when 'n' then 'set null'
            when 'd' then 'set default' else 'no action' end as on_delete
from pg_constraint k
join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
join pg_class c on c.oid = k.confrelid
join pg_namespace n on n.oid = c.relnamespace
where k.contype = 'f' and k.conrelid = any(%s::oid[])
order by 1, 2
"""
_CHECKS = """
select conrelid as oid, conname as name, pg_get_constraintdef(oid) as definition
from pg_constraint where contype = 'c' and conrelid = any(%s::oid[]) order by 1, 2
"""
_INDEXES = """
select i.indrelid as oid, c.relname as name, i.indisunique as "unique",
       array(select a.attname::text from unnest(i.indkey) with ordinality as k (attnum, position)
             join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
             order by k.position) as columns
from pg_index i join pg_class c on c.oid = i.indexrelid
where i.indrelid = any(%s::oid[]) order by 1, 2
"""
_TRIGGERS = """
select tgrelid as oid, tgname as name
from pg_trigger where not tgisinternal and tgrelid = any(%s::oid[]) order by 1, 2
"""
_POLICIES = """
select polrelid as oid, polname as name,
       case polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update'
            when 'd' then 'delete' else 'all' end as command
from pg_policy where polrelid = any(%s::oid[]) order by 1, 2
"""


@dataclass(frozen=True)
class Column:
    name: str
    type: str
    nullable: bool
    default: str | None
    generated: str | None
    comment: str | None


@dataclass(frozen=True)
class ForeignKey:
    name: str
    column: str
    target: str
    validated: bool
    on_delete: str


@dataclass(frozen=True)
class Index:
    name: str
    unique: bool
    columns: tuple[str, ...]


@dataclass(frozen=True)
class Table:
    schema: str
    name: str
    row_security: bool
    comment: str | None
    columns: dict[str, Column] = field(default_factory=dict)
    foreign_keys: dict[str, ForeignKey] = field(default_factory=dict)
    checks: dict[str, str] = field(default_factory=dict)
    indexes: dict[str, Index] = field(default_factory=dict)
    triggers: list[str] = field(default_factory=list)
    policies: dict[str, str] = field(default_factory=dict)


# The real structure of every module table, keyed '<schema>.<table>' ('m_offers.offer').
def read_structure(conn: psycopg.Connection[Any]) -> dict[str, Table]:
    with conn.cursor(row_factory=dict_row) as cursor:
        tables = {row.pop("oid"): Table(**row) for row in cursor.execute(_TABLES).fetchall()}

        def parts(query: str) -> list[tuple[Table, dict[str, Any]]]:
            rows = cursor.execute(query, (list(tables),)).fetchall()
            return [(tables[row.pop("oid")], row) for row in rows]

        for table, row in parts(_COLUMNS):
            table.columns[row["name"]] = Column(**row)
        for table, row in parts(_FOREIGN_KEYS):
            table.foreign_keys[row["name"]] = ForeignKey(**row)
        for table, row in parts(_CHECKS):
            table.checks[row["name"]] = row["definition"]
        for table, row in parts(_INDEXES):
            table.indexes[row["name"]] = Index(row["name"], row["unique"], tuple(row["columns"]))
        for table, row in parts(_TRIGGERS):
            table.triggers.append(row["name"])
        for table, row in parts(_POLICIES):
            table.policies[row["name"]] = row["command"]
    return {f"{table.schema}.{table.name}": table for table in tables.values()}
