from __future__ import annotations

import logging
from collections.abc import Mapping
from datetime import datetime, time, timedelta
from typing import TYPE_CHECKING, Any

import psycopg

from module_platform.data.errors import Invalid
from module_platform.data.schema import SYSTEM_FIELDS, Schema
from module_platform.data.session import Session
from module_platform.data.values import parse
from module_platform.events import mail
from module_platform.graph import tasks
from module_platform.jobs import work as jobs
from module_platform.manifest.models import Schedule
from module_platform.runtime.outside import answering

if TYPE_CHECKING:
    from module_platform.runtime.state import Runtime

log = logging.getLogger("events")

_CLAIM = """
select d.event_id, d.listener, d.attempts, e.name, e.time, e.module, e.entity, e.record, e.changes,
       e.moved, e.actor, p.name as actor_name, p.email as actor_email
from platform.delivery d
join platform.event e on e.id = d.event_id
left join platform.person p on p.id = e.actor
where d.status = 'pending' and d.next_attempt_at <= now()
order by d.next_attempt_at, d.event_id
limit 1 for update of d skip locked
"""
_FINISH = """
update platform.delivery
set status = %s, attempts = attempts + 1, last_error = %s,
    next_attempt_at = now() + make_interval(secs => %s),
    finished_at = case when %s = 'pending' then null else now() end
where event_id = %s and listener = %s
"""
_PLAN = """
insert into platform.schedule (name, next_run_at)
select * from unnest(%s::text[], %s::timestamptz[]) on conflict (name) do nothing
"""
_DUE = """
select name from platform.schedule where name = any(%s) and next_run_at <= now()
order by next_run_at limit 1 for update skip locked
"""
_RAN = """
update platform.schedule set next_run_at = %s, last_run_at = now(), last_error = %s where name = %s
"""


# One round of the job process: at most one due schedule, one delivery, one mail and one step
# of long work.
def work(runtime: Runtime) -> bool:
    done = [
        run_schedule(runtime),
        deliver_next(runtime),
        send_mail(runtime),
        tasks.work(runtime),
        jobs.work(runtime),
    ]
    return any(done)


def _system(runtime: Runtime) -> Any:
    limits = runtime.settings.events
    return runtime.session(
        runtime.config.system_pass,
        statement_ms=limits.statement_timeout_ms,
        total_ms=limits.handler_timeout_ms,
    )


# Claims one due delivery and runs its listener in the same transaction: what the handler
# wrote and the delivery's "done" commit together, a failure leaves only the count of tries.
# A handler that asks the model is run again with the answer.
def deliver_next(runtime: Runtime) -> bool:
    return answering(runtime, runtime.config.system_pass, lambda: _deliver_next(runtime))


def _deliver_next(runtime: Runtime) -> bool:
    claimed = error = None
    try:
        with _system(runtime) as session:
            claimed = session.execute(_CLAIM).fetchone()
            if claimed is None:
                return False
            error = _attempt(runtime, session, claimed)
            _finish(runtime, session, claimed, error)
    except psycopg.Error as lost:
        # the connection itself is gone (a handler ran into the time limit): count the try
        if claimed is None:
            raise
        with _system(runtime) as session:
            _finish(runtime, session, claimed, error or lost)
    return True


def _attempt(runtime: Runtime, session: Session, claimed: Mapping[str, Any]) -> Exception | None:
    module, _, path = claimed["listener"].partition(":")
    handler = runtime.registry.listener(claimed["listener"])
    actor = None
    if claimed["actor"]:
        session.actor = str(claimed["actor"])
        actor = {
            "id": session.actor,
            "name": claimed["actor_name"],
            "email": claimed["actor_email"],
        }
    try:
        if handler is None:
            raise LookupError(f"module `{module}` is unavailable or has no `{path}` any more")
        event = _event(session.setup.schema, module, claimed)
        with session.savepoint():
            handler(runtime.context(session, module, actor), event)
    except Exception as error:
        log.warning("%s failed on %s", claimed["listener"], claimed["name"], exc_info=error)
        return _root(error)
    return None


def _finish(
    runtime: Runtime, session: Session, claimed: Mapping[str, Any], error: Exception | None
) -> None:
    pauses = runtime.settings.events.retry_seconds
    tries = claimed["attempts"] + 1
    status = "done" if error is None else "pending" if tries <= len(pauses) else "parked"
    pause = pauses[tries - 1] if status == "pending" else 0
    reason = None if error is None else f"{type(error).__name__}: {error}"[:2000]
    key = (claimed["event_id"], claimed["listener"])
    session.execute(_FINISH, (status, reason, pause, status, *key))


# What a handler receives. Values are typed like records (Decimal, date); a listener in another
# module sees only the fields it uses of the entity (what it lists under `uses`, promised).
def _event(schema: Schema, listener_module: str, claimed: Mapping[str, Any]) -> dict[str, Any]:
    info = schema.entities.get(f"{claimed['module']}.{claimed['entity']}")
    specs = info.columns if info else {}
    own = info is None or info.module == listener_module
    contract = () if own else schema.guaranteed(listener_module, info)
    allowed = specs.keys() if own else {"id", *SYSTEM_FIELDS, *contract}

    def typed(name: str, value: Any) -> Any:
        try:
            return parse(name, specs[name], value) if name in specs else value
        except Invalid:
            return value

    return {
        "id": str(claimed["event_id"]),
        "name": claimed["name"],
        "time": claimed["time"],
        "module": claimed["module"],
        "entity": claimed["entity"],
        "record": {
            name: typed(name, value)
            for name, value in claimed["record"].items()
            if info is None or name in allowed
        },
        "changes": {
            name: {moment: typed(name, value) for moment, value in change.items()}
            for name, change in claimed["changes"].items()
            if info is None or name in allowed
        },
        "moved": claimed["moved"],
    }


# The first moment after `now` (in the organization's time zone) a schedule is due. A run that
# was missed while nothing ran stays due and is made up once, then the next comes from now.
def next_run(schedule: Schedule, now: datetime) -> datetime:
    if schedule.every == "hour":
        return now.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    at = time.fromisoformat(schedule.at)
    days = (now.date() + timedelta(days=ahead) for ahead in range(63))
    return next(
        due
        for day in days
        if schedule.runs_on(day) and (due := datetime.combine(day, at, now.tzinfo)) > now
    )


# Runs one due schedule: its action, as the system, in one transaction with the note that it ran.
def run_schedule(runtime: Runtime) -> bool:
    return answering(runtime, runtime.config.system_pass, lambda: _run_schedule(runtime))


def _run_schedule(runtime: Runtime) -> bool:
    declared = runtime.registry.schedules
    name = error = None
    if runtime.config.slot_role == "draft":
        return False
    if "schedules" not in runtime.setup.known:
        with _system(runtime) as session:
            firsts = [next_run(schedule, session.now()) for _, schedule in declared.values()]
            session.execute(_PLAN, (list(declared), firsts))
        runtime.setup.known["schedules"] = True
    try:
        with _system(runtime) as session:
            due = session.execute(_DUE, (list(declared),)).fetchone()
            if due is None:
                return False
            name = due["name"]
            error = _run(runtime, session, *declared[name])
            _ran(session, name, declared[name][1], error)
    except psycopg.Error as lost:
        # the connection itself is gone (the action ran into the time limit)
        if name is None:
            raise
        with _system(runtime) as session:
            _ran(session, name, declared[name][1], error or lost)
    return True


def _run(runtime: Runtime, session: Session, module: str, schedule: Schedule) -> Exception | None:
    try:
        with session.savepoint():
            runtime.run_action(session, module, schedule.action, None, None)
    except Exception as error:
        log.warning("the schedule of %s.%s failed", module, schedule.action, exc_info=error)
        return _root(error)
    return None


def _ran(session: Session, name: str, schedule: Schedule, error: Exception | None) -> None:
    reason = None if error is None else f"{type(error).__name__}: {error}"[:2000]
    session.execute(_RAN, (next_run(schedule, session.now()), reason, name))


def _root(error: BaseException) -> BaseException:
    while error.__context__ and not error.__suppress_context__:
        error = error.__context__
    return error


def send_mail(runtime: Runtime) -> bool:
    with _system(runtime) as session:
        return mail.deliver_next(runtime, session)
