from __future__ import annotations

import logging
from collections.abc import Callable, Mapping
from typing import TYPE_CHECKING, Any

import psycopg

from module_platform.data.session import Session
from module_platform.files import store
from module_platform.graph import knowledge

if TYPE_CHECKING:
    from module_platform.runtime.state import Runtime

log = logging.getLogger("graph")

# What the job process does for the graph, by kind of task; each takes the task's target and
# must be safe to repeat.
WORK: dict[str, Callable[[Session, str], None]] = {
    "read_file": store.read_file,
    "find_mentions": knowledge.find_mentions,
    "read_record": knowledge.read_record,
    "read_records": knowledge.read_records,
}
_CLAIM = """
select id, kind, target, attempts from graph.task
where not parked and due_at <= now() order by due_at, id limit 1 for update skip locked
"""
_AGAIN = """
update graph.task
set attempts = attempts + 1, parked = %s, last_error = %s,
    due_at = now() + make_interval(secs => %s)
where id = %s
"""


# A round of the job process: the tasks that are due, up to a number, so that many small ones
# (a record read after every change) do not wait a round each.
def work(runtime: Runtime) -> bool:
    if "graph" not in runtime.setup.known:
        with _system(runtime) as system:
            knowledge.catch_up(system)
        runtime.setup.known["graph"] = True
    for done in range(runtime.settings.graph.tasks_per_round):
        if not _next(runtime):
            return done > 0
    return True


# One task, in one transaction with its "done". A task that fails is tried again after the
# pauses of event deliveries and parked when they are used up.
def _next(runtime: Runtime) -> bool:
    task = error = None
    try:
        with _system(runtime) as system:
            task = system.execute(_CLAIM).fetchone()
            if task is None:
                return False
            error = _attempt(system, task)
            _finish(runtime, system, task, error)
    except psycopg.Error as lost:
        # the connection itself is gone (the task ran into the time limit): count the try
        if task is None:
            raise
        with _system(runtime) as system:
            _finish(runtime, system, task, error or lost)
    return True


def _system(runtime: Runtime) -> Any:
    limits = runtime.settings.events
    return runtime.session(
        runtime.config.system_pass,
        statement_ms=limits.statement_timeout_ms,
        total_ms=limits.handler_timeout_ms,
    )


def _attempt(system: Session, task: Mapping[str, Any]) -> Exception | None:
    try:
        with system.savepoint():
            WORK[task["kind"]](system, task["target"])
    except Exception as error:
        log.warning("%s for %s failed", task["kind"], task["target"], exc_info=error)
        return error
    return None


def _finish(
    runtime: Runtime, system: Session, task: Mapping[str, Any], error: Exception | None
) -> None:
    if error is None:
        system.execute("delete from graph.task where id = %s", (task["id"],))
        return
    pauses = runtime.settings.events.retry_seconds
    parked = task["attempts"] >= len(pauses)
    pause = 0 if parked else pauses[task["attempts"]]
    reason = f"{type(error).__name__}: {error}"[:2000]
    system.execute(_AGAIN, (parked, reason, pause, task["id"]))
