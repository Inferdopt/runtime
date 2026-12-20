from __future__ import annotations

import logging
from collections.abc import Callable, Mapping, Sequence
from typing import TYPE_CHECKING, Any

import psycopg
from psycopg.types.json import Jsonb

from module_platform.data.errors import DataError, NotAvailable, NotFound, Viewing
from module_platform.data.session import Session
from module_platform.data.session import Step as DataStep
from module_platform.data.values import to_json
from module_platform.runtime.outside import answering
from module_platform.sdk.jobs import Again, Job

if TYPE_CHECKING:
    from module_platform.runtime.state import Runtime

log = logging.getLogger("jobs")

ENDED = ("done", "failed", "cancelled")
LOST = "Du bist nicht mehr angemeldet oder hast keinen Zugang mehr. Starte es noch einmal."
BROKE = "Dabei ist etwas schiefgegangen. Versuch es noch einmal."
STOPPED = "Abgebrochen."
_SHOWN = """
select j.id::text, j.kind, j.module, j.name, j.label, j.entity, j.record_id::text, j.status,
       j.done, j.total, j.said, j.message, j.result, j.created_at, j.started_at, j.finished_at,
       j.person::text, p.name as person_name
from platform.job j left join platform.person p on p.id = j.person
"""
_QUEUE = """
insert into platform.job
    (kind, module, name, label, entity, record_id, params, typed, state, person, pass)
values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
on conflict do nothing returning id::text
"""
# the same action of the same person, about the same record, with the same params
_SAME = """
select id::text from platform.job
where kind = 'action' and module = %(module)s and name = %(name)s
  and entity is not distinct from %(entity)s and record_id is not distinct from %(record_id)s
  and md5(params::text) = md5(%(params)s::text) and person is not distinct from %(person)s
"""
_RUNNING = f"{_SAME} and status = 'running' order by created_at desc limit 1"
# locked, so that it begins only once the start that joins it has committed what it wrote
_WAITING = f"{_SAME} and status = 'queued' for update"
# The oldest open work is marked begun in a transaction of its own before its first step: from
# then on a start that must not miss what it writes queues anew instead of joining it.
_TAKE = """
update platform.job set status = 'running', started_at = now(), updated_at = now()
where status = 'queued' and id = (
    select id from platform.job where status in ('queued', 'running')
    order by created_at, id limit 1 for update skip locked
)
"""
# the oldest begun work no other step holds; a job process that stopped in the middle of a step
# left it `running` and unlocked, so it is taken up again here
_CLAIM = """
select j.id::text, j.kind, j.module, j.name, j.label, j.entity, j.record_id::text, j.params,
       j.typed, j.state,
       j.done, j.total, j.said, j.pass, j.person::text, p.name as person_name,
       p.email as person_email,
       exists (select 1 from platform.job_stop s where s.job = j.id) as stopped
from platform.job j left join platform.person p on p.id = j.person
where j.status = 'running'
order by j.created_at, j.id limit 1 for update of j skip locked
"""
_STEPPED = """
update platform.job
set status = %(status)s, state = %(state)s, done = %(done)s, total = %(total)s, said = %(said)s,
    message = %(message)s, result = %(result)s, error = %(error)s, steps = steps + 1,
    started_at = coalesce(started_at, now()), updated_at = now(),
    finished_at = case when %(status)s in ('done', 'failed', 'cancelled') then now() end,
    pass = case when %(status)s in ('done', 'failed', 'cancelled') then null else pass end
where id = %(id)s
"""
_STOPPED = "select exists (select 1 from platform.job_stop where job = %s) as stopped"
# What a step of each kind of work does, with the person's session and the job's handle:
# returns `Again(state)` for one more step, else what the work ended with (a sentence, a dict,
# None). The runtime knows the kinds (`Runtime.steps`).
Step = Callable[["Runtime", Session, Mapping[str, Any], Job], Any]


# Work for the job process, and whether it is new. A start joins the same action while it waits
# (it has read nothing yet); a person's own click (`session.clicked`) also joins it while it runs,
# so a double click follows the first. Anything else queues anew behind running work, which may
# have read already what this start is about.
def queue(
    session: Session,
    kind: str,
    module: str,
    name: str,
    label: str,
    *,
    about: tuple[str | None, str | None] = (None, None),
    params: Mapping[str, Any] | None = None,
    typed: Sequence[str] = (),
    state: Mapping[str, Any] | None = None,
    job_pass: str | None = None,
) -> tuple[dict[str, Any], bool]:
    entity, record_id = about
    row = (
        kind, module, name, label, entity, record_id, Jsonb(params or {}), list(typed),
        Jsonb(state or {}), session.actor, job_pass,
    )  # fmt: skip
    same = {
        "module": module, "name": name, "entity": entity, "record_id": record_id,
        "params": Jsonb(params or {}), "person": session.actor,
    }  # fmt: skip
    # a start at the same moment waits on the index for the first to commit, then joins it; when
    # that one began in between, this start decides again
    while True:
        running = session.execute(_RUNNING, same).fetchone() if session.clicked else None
        if running:
            return shown(session, running["id"]), False
        created = session.execute(_QUEUE, row).fetchone()
        if created:
            return shown(session, created["id"]), True
        waiting = session.execute(_WAITING, same).fetchone()
        if waiting:
            return shown(session, waiting["id"]), False


def shown(session: Session, job_id: str) -> dict[str, Any]:
    found = session.execute(f"{_SHOWN} where j.id = %s", (job_id,)).fetchone()
    if found is None:
        raise NotFound
    return _shape(found)


# The work a person may see, newest first: about one record, of one module, or all of theirs;
# `open` only what is not done yet.
def listed(
    session: Session,
    *,
    about: tuple[str, str] | None = None,
    module: str | None = None,
    open_only: bool = False,
    limit: int,
) -> list[dict[str, Any]]:
    tests, values = [], []
    if about:
        tests.append("j.entity = %s and j.record_id = %s")
        values += list(about)
    if module:
        tests.append("j.module = %s")
        values.append(module)
    if open_only:
        tests.append("j.status in ('queued', 'running')")
    where = " and ".join(tests) or "true"
    rows = session.execute(
        f"{_SHOWN} where {where} order by j.created_at desc limit %s", (*values, limit)
    ).fetchall()
    return [_shape(row) for row in rows]


def cancel(session: Session, job_id: str) -> dict[str, Any]:
    if session.viewer:
        raise Viewing
    job = shown(session, job_id)
    if job["status"] in ENDED:
        raise NotAvailable("Das ist schon zu Ende.")
    session.execute(
        "insert into platform.job_stop (job) values (%s) on conflict do nothing", (job_id,)
    )
    return job


def _shape(row: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "kind": row["kind"],
        "module": row["module"],
        "name": row["name"],
        "label": row["label"],
        "about": {"entity": row["entity"], "id": row["record_id"]} if row["record_id"] else None,
        "status": row["status"],
        "progress": {"done": row["done"], "total": row["total"], "text": row["said"]},
        "message": row["message"],
        "result": row["result"],
        "person": {"id": row["person"], "name": row["person_name"]} if row["person"] else None,
        "created_at": row["created_at"],
        "started_at": row["started_at"],
        "finished_at": row["finished_at"],
    }


# One step of the oldest open work, in one transaction with what it wrote; True when there was
# work. A step that asks the model runs again with the answer.
def work(runtime: Runtime) -> bool:
    return answering(runtime, runtime.config.system_pass, lambda: _work(runtime))


def _system(runtime: Runtime) -> Any:
    limits = runtime.settings.events
    return runtime.session(
        runtime.config.system_pass,
        statement_ms=limits.statement_timeout_ms,
        total_ms=limits.handler_timeout_ms,
    )


def _work(runtime: Runtime) -> bool:
    claimed = None
    with _system(runtime) as system:
        system.execute(_TAKE)
    try:
        with _system(runtime) as system:
            claimed = system.execute(_CLAIM).fetchone()
            if claimed is None:
                return False
            _step(runtime, system, claimed)
    except psycopg.Error as lost:
        # the connection itself is gone (a step ran into the time limit)
        if claimed is None:
            raise
        log.warning("a step of job %s broke off: %r", claimed["id"], lost)
        with _system(runtime) as system:
            message = "Ein Schritt hat zu lange gedauert. Versuch es mit weniger auf einmal."
            _stepped(system, claimed, _handle(system, claimed), "failed", message)
    return True


def _handle(system: Session, claimed: Mapping[str, Any]) -> Job:
    handle = Job(claimed["state"], lambda: _stopped(system, claimed["id"]))
    handle.done, handle.total, handle.text = claimed["done"], claimed["total"], claimed["said"]
    return handle


def _step(runtime: Runtime, system: Session, claimed: Mapping[str, Any]) -> None:
    handle = _handle(system, claimed)
    if claimed["stopped"]:
        return _stepped(system, claimed, handle, "cancelled", STOPPED)
    # with the person's own pass, or as the system acting for them
    person = system.joined(claimed["pass"] or runtime.config.system_pass, actor=claimed["person"])
    if not person.signed_in:
        return _stepped(system, claimed, handle, "failed", LOST)
    try:
        with person.savepoint():
            outcome = runtime.steps[claimed["kind"]](runtime, person, claimed, handle)
    except DataError as refused:
        return _stepped(system, claimed, handle, "failed", refused.message)
    except Exception as error:
        log.exception("a step of job %s failed", claimed["id"])
        broke = f"{type(error).__name__}: {error}"[:2000]
        return _stepped(system, claimed, handle, "failed", BROKE, error=broke)
    if isinstance(outcome, Again):
        handle.state = dict(outcome.state)
        status = "cancelled" if handle.cancelled else "running"
        return _stepped(system, claimed, handle, status, STOPPED if status == "cancelled" else None)
    # a dict is the work's result; its `message`, when it has one, is what the person reads
    told = outcome.get("message") if isinstance(outcome, dict) else outcome
    message = told if isinstance(told, str) else "Erledigt."
    result = to_json(outcome) if isinstance(outcome, dict) else None
    return _stepped(system, claimed, handle, "done", message, result)


def _stepped(
    system: Session,
    claimed: Mapping[str, Any],
    handle: Job,
    status: str,
    message: str | None,
    result: Any = None,
    error: str | None = None,
) -> None:
    if status in ENDED:
        _ended(system, claimed, message or "")
    system.execute(
        _STEPPED,
        {
            "id": claimed["id"],
            "status": status,
            "state": Jsonb(to_json(handle.state)),
            "done": handle.done,
            "total": handle.total,
            "said": handle.text,
            "message": message,
            "result": Jsonb(result) if result is not None else None,
            "error": error,
        },
    )


# The end of long work in the activity log, as the person's who started it; on the record's
# timeline when it was about one.
def _ended(system: Session, claimed: Mapping[str, Any], message: str) -> None:
    told = system.joined(system.setup.system_pass, actor=claimed["person"])
    entity = claimed["entity"].partition(".")[2] if claimed["entity"] else claimed["name"]
    attrs = {"job": claimed["label"], "message": message}
    told.record(DataStep("job.ended", claimed["module"], entity, claimed["record_id"], attrs=attrs))


def _stopped(session: Session, job_id: str) -> bool:
    return session.execute(_STOPPED, (job_id,)).fetchone()["stopped"]
