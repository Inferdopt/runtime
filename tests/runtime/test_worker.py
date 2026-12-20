from __future__ import annotations

import threading
import time

import psycopg
import pytest

from module_platform.database.provision import OrgDatabase
from module_platform.runtime.worker import Waking

LONG = 30.0


def _woken_by(org: OrgDatabase, statement: str) -> float:
    waking = Waking(org.runtime_dsn)
    try:
        waking.wait(0.01, threading.Event())  # listening from here on
        started = time.monotonic()
        with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
            owner.execute(statement)
        waking.wait(LONG, threading.Event())
        return time.monotonic() - started
    finally:
        waking.close()


# Between rounds the job process asks the database nothing: new work wakes it at once.
@pytest.mark.parametrize(
    "statement",
    [
        "insert into graph.task (kind, target) values ('read_file', 'x')",
        "insert into platform.setting (scope, key, value) values ('platform', 'clock_days', '3')",
    ],
)
def test_new_work_wakes_the_job_process_at_once(org: OrgDatabase, statement: str) -> None:
    assert _woken_by(org, statement) < LONG / 3


def test_a_stop_ends_the_wait() -> None:
    stop = threading.Event()
    stop.set()
    started = time.monotonic()
    Waking("postgresql://nobody@127.0.0.1:1/none").wait(LONG, stop)
    assert time.monotonic() - started < 1
