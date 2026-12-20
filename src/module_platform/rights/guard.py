from __future__ import annotations

from typing import Any

import psycopg
from psycopg.rows import tuple_row

from module_platform.database.introspect import read_structure

_COMMANDS = ("select", "insert", "update", "delete")
# What is wrong with any role besides the owner that holds a right on a module or platform table.
_ROLES = """
with readers as (
    select distinct acl.grantee
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(c.relacl) acl
    where (n.nspname ~ '^m_' or n.nspname = 'platform') and acl.grantee not in (0, c.relowner)
)
select r.rolname, problem
from readers
join pg_roles r on r.oid = readers.grantee
cross join lateral (values
    (r.rolsuper, 'is a superuser'),
    (r.rolbypassrls, 'may bypass row security'),
    (exists (select 1 from pg_class where relowner = r.oid), 'owns tables'),
    (exists (select 1 from pg_proc where proowner = r.oid), 'owns functions'),
    (exists (select 1 from pg_namespace where nspowner = r.oid), 'owns schemas'),
    (exists (select 1 from pg_auth_members where member = r.oid), 'is a member of another role'),
    (has_database_privilege(r.oid, current_database(), 'create'), 'may create schemas'),
    (exists (select 1 from pg_namespace n where n.nspname !~ '^pg_'
             and has_schema_privilege(r.oid, n.oid, 'create')), 'may create objects in a schema')
) as checks (failed, problem)
where failed
order by 1, 2
"""


# Entries read '<schema>.<table>: <what is missing>' or 'role <name>: <what is wrong>'.
def unprotected_tables(owner_conn: psycopg.Connection[Any]) -> list[str]:
    with owner_conn.transaction(), owner_conn.cursor(row_factory=tuple_row) as cursor:
        tables = read_structure(owner_conn)
        roles = cursor.execute(_ROLES).fetchall()
    return [
        *(f"{key}: row security is not enabled" for key, t in tables.items() if not t.row_security),
        *(
            f"{key}: no policy for {command}"
            for key, table in tables.items()
            for command in _COMMANDS
            if not {command, "all"} & set(table.policies.values())
        ),
        *(f"role {role}: {problem}" for role, problem in roles),
    ]
