from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from psycopg import Connection, sql
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from module_platform.settings import load_settings

RuntimeConnection = Connection[dict[str, Any]]


def open_pool(runtime_dsn: str) -> ConnectionPool[RuntimeConnection]:
    settings = load_settings().database
    return ConnectionPool(
        runtime_dsn,
        min_size=settings.pool_min_size,
        max_size=settings.pool_max_size,
        timeout=settings.pool_timeout_seconds,
        kwargs={"row_factory": dict_row, "autocommit": True},
        # a connection the server ended (a restart, a proxy) is replaced, not handed to a request
        check=ConnectionPool.check_connection,
        open=True,
    )


# One transaction with the pass and further settings for it (`statement_timeout`), all set in
# one statement.
@contextmanager
def transaction(
    pool: ConnectionPool[RuntimeConnection], pass_token: str, **settings: str
) -> Iterator[RuntimeConnection]:
    given = {"app.pass": pass_token, **settings}
    each = sql.SQL("set_config(%s, %s, true)")
    statement = sql.SQL("select {}").format(sql.SQL(", ").join([each] * len(given)))
    with pool.connection() as conn, conn.transaction():
        conn.execute(statement, [part for pair in given.items() for part in pair])
        yield conn
