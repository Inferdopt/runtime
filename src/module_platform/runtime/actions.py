from __future__ import annotations

from collections.abc import Mapping
from time import perf_counter
from typing import TYPE_CHECKING, Any

from module_platform.data.errors import (
    Forbidden,
    Invalid,
    NotAvailable,
    NotFound,
    Unauthenticated,
    Unavailable,
    Viewing,
)
from module_platform.data.records import Records, check_target, holds
from module_platform.data.session import Session, Step
from module_platform.data.values import parse, required, to_json
from module_platform.events import mail, outbox
from module_platform.jobs import work as jobs
from module_platform.manifest.models import Action
from module_platform.runtime import blocks
from module_platform.sdk.context import Context
from module_platform.sdk.jobs import Again, Job

if TYPE_CHECKING:
    from module_platform.runtime.state import Runtime


# A declared action, start to finish inside the caller's transaction: the record is locked,
# `when` must hold, `set` is applied (with what the person filled in: `params.x`), the handler
# runs, its building blocks follow, the declared event is emitted. `direct` marks a person's own
# request, as opposed to module code calling the action. An action declared
# `long` stops after `set`: its handler runs in the job process step by step (jobs/work.py), as
# the person with `job_pass` (core's pass for that work), or without one as the system acting
# for them.
def run(
    runtime: Runtime,
    session: Session,
    module: str,
    name: str,
    record_id: str | None,
    params: Mapping[str, Any] | None,
    *,
    direct: bool = False,
    job_pass: str | None = None,
) -> dict[str, Any]:
    started = perf_counter()
    loaded = runtime.registry.modules.get(module)
    action = loaded.manifest.actions.get(name) if loaded and loaded.manifest else None
    # an internal action does not exist for a person who asks for it themselves
    if action is None or (action.internal and direct and not session.system):
        raise NotFound("Das lässt sich hier nicht tun: Diese Aktion gibt es nicht.")
    if loaded.state != "ok":
        raise Unavailable
    if not session.signed_in:
        raise Unauthenticated
    if session.viewer:
        raise Viewing
    if not session.among(module, action.positions):
        raise Forbidden(f"„{action.label}“ dürfen nur: {', '.join(action.positions)}.")
    given = _params(session, module, action, params)
    session.clicked = session.clicked or (direct and not session.system)
    # addresses the person typed into this action may be mailed though no record holds them
    typed = (
        sorted(
            value.lower()
            for p, value in given.items()
            if value and action.params[p].type == "email"
        )
        if direct and not session.system
        else []
    )
    records = record = row = None
    if action.entity:
        info = session.setup.schema.entity(f"{module}.{action.entity}")
        records = Records(session, info)
        if not record_id:
            raise Invalid("Es fehlt der Eintrag, um den es geht.")
        row = records.lock(record_id)
    job = None
    if action.long:
        about = f"{module}.{action.entity}" if action.entity else None
        job, new = jobs.queue(
            session, "action", module, name, action.label, about=(about, record_id),
            params=to_json(given), typed=typed, job_pass=job_pass,
        )  # fmt: skip
        # started again while it still runs: nothing more is done, the person follows the first
        if not new:
            current = records.get(record_id) if records is not None else None
            return {"record": current, "message": f"„{action.label}“ läuft schon.", "job": job}
    if records is not None:
        if not holds(action.when, row, session.actor, session.now()):
            raise NotAvailable(f"„{action.label}“ geht bei diesem Eintrag gerade nicht.")
        values = blocks.set_values(
            action.set, given, info.columns, row, me=session.actor, now=session.now(),
            hidden=session.access(info).hidden,
        )  # fmt: skip
        record = records.update(record_id, values, declared=True)
    if action.long:
        result = f"„{action.label}“ läuft. Du kannst die Seite schließen."
    else:
        context, handler = runtime.context(session, module), loaded.actions.get(name)
        result = _perform(
            context, handler, session, module, action, records, record_id, record, given, typed
        )
        # long work its code started (`ctx.call`): the person's button follows it
        job = context.started
    if records is not None:
        try:
            record = records.get(record_id)
        except NotFound:
            record = None
    duration = round((perf_counter() - started) * 1000)
    # what the person filled in, without what is marked sensitive
    told = {p: v for p, v in given.items() if v is not None and not action.params[p].sensitivity}
    attrs = {"action": name} | ({"params": told} if told else {})
    session.record(Step("action.run", module, action.entity, record_id, None, duration, attrs))
    answer = {"record": record, "message": result if isinstance(result, str) else "Erledigt."}
    answer |= {"result": result} if isinstance(result, dict) else {}
    opened = _opened(session, module, result, record_id)
    answer |= {"opens": opened} if opened else {}
    # a listener makes more of it right after (the order of an accepted offer): what it makes is
    # newer than this transaction, by the database's clock that stamps `created_at`
    if action.emits and session.setup.listeners.get(f"{module}.{action.emits}"):
        answer["follows"] = session.execute("select now() as now").fetchone()["now"]
    return answer | ({"job": job} if job else {})


# Another record of the module that the action's code gave back (the copy, the credit note) and
# the person may see: the person goes on there.
def _opened(
    session: Session, module: str, result: Any, record_id: str | None
) -> dict[str, str] | None:
    given = str(result.get("id") or "") if isinstance(result, dict) else ""
    if not given or given == record_id or "mime" in result:
        return None
    return next(
        (
            {"entity": info.key, "id": given}
            for info in session.setup.schema.entities.values()
            if info.module == module
            and not info.spec.parent
            and session.access(info).read
            and Records(session, info).count({"id": given})
        ),
        None,
    )


# What an action with `preview` will do, shown before the person runs it: its internal preview
# action, on the same record, with the person's rights, while the action itself may run there.
# The preview gets what is typed so far for the params it declares itself (the month to bill), so
# the dialog asks it again when one of them changes.
def preview(
    runtime: Runtime,
    session: Session,
    module: str,
    name: str,
    record_id: str | None,
    typed: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    loaded = runtime.registry.modules.get(module)
    action = loaded.manifest.actions.get(name) if loaded and loaded.manifest else None
    if action is None or action.internal or not action.preview:
        raise NotFound("Das lässt sich hier nicht tun: Diese Aktion gibt es nicht.")
    if not session.among(module, action.positions):
        raise Forbidden(f"„{action.label}“ dürfen nur: {', '.join(action.positions)}.")
    if action.entity:
        info = session.setup.schema.entity(f"{module}.{action.entity}")
        records = Records(session, info)
        if not record_id:
            raise Invalid("Es fehlt der Eintrag, um den es geht.")
        if not holds(action.when, records.get(record_id), session.actor, session.now()):
            raise NotAvailable(f"„{action.label}“ geht bei diesem Eintrag gerade nicht.")
    asks = loaded.manifest.actions[action.preview].params
    given = {p: v for p, v in (typed or {}).items() if p in asks and v not in (None, "")}
    return run(runtime, session, module, action.preview, record_id, given)


# The handler, then the action's building blocks (`watch`, `each`, `create`, `mail`;
# runtime/blocks.py), then the event under `emits` with the record as stored now. A step of long
# work that asks for another step (`Again`) does only the handler.
def _perform(
    context: Context,
    handler: Any,
    session: Session,
    module: str,
    action: Action,
    records: Records | None,
    record_id: str | None,
    record: Mapping[str, Any] | None,
    given: Mapping[str, Any],
    typed: list[str],
) -> Any:
    allowed = mail.typed.set(set(typed))
    try:
        result = handler(context, record, given) if handler else None
        if isinstance(result, Again):
            return result
        # a mail or a record made from it sees the record as the handler left it, read like
        # module code reads (on the way, not a view of the person's)
        current = (
            _current(context, action, record_id) or record
            if action.mail or action.create
            else record
        )
        said = blocks.act(context, session.setup.schema.manifests[module], action, current)
        result = result if result is not None else said
    finally:
        mail.typed.reset(allowed)
    if action.emits:
        entity, _, fact = action.emits.partition(".")
        own = records is not None and entity == action.entity
        after = records.stored(record_id) if own and record_id else None
        outbox.emit(session, module, entity, fact, after or record or {})
    return result


def _current(context: Context, action: Action, record_id: str | None) -> Any:
    if not action.entity or not record_id:
        return None
    try:
        return context.records(action.entity).get(record_id)
    except NotFound:
        return None


def _params(
    session: Session, module: str, action: Action, params: Mapping[str, Any] | None
) -> dict[str, Any]:
    params = params or {}
    if not isinstance(params, Mapping):
        raise Invalid("Die Angaben müssen aus Feld und Inhalt bestehen.")
    unknown = next((name for name in params if name not in action.params), None)
    if unknown:
        raise Invalid(f"Die Angabe „{unknown}“ gibt es hier nicht.", field=unknown)
    given = {}
    for name, spec in action.params.items():
        value = parse(name, spec, params.get(name))
        if value is None and spec.default is not None:
            value = parse(name, spec, spec.default)
        if value is None and spec.required:
            raise required(name, spec)
        check_target(session, name, spec, value, module)
        given[name] = value
    return given


# One step of an action declared `long` in the job process: its handler with the record as the
# person sees it now and the parameters checked when it started; its event once it is done.
def step(runtime: Runtime, session: Session, claimed: Mapping[str, Any], handle: Job) -> Any:
    loaded = runtime.registry.modules.get(claimed["module"])
    action = loaded.manifest.actions.get(claimed["name"]) if loaded and loaded.manifest else None
    handler = loaded.actions.get(claimed["name"]) if loaded and loaded.state == "ok" else None
    if action is None or handler is None:
        raise Unavailable
    records = record = None
    if action.entity:
        records = Records(session, session.setup.schema.entity(claimed["entity"]))
        try:
            record = records.get(claimed["record_id"])
        except NotFound:
            raise NotFound(
                "Den Eintrag gibt es nicht mehr oder du darfst ihn nicht mehr sehen."
            ) from None
    given = {
        name: parse(name, spec, claimed["params"].get(name)) for name, spec in action.params.items()
    }
    # work started without a pass of the person runs as the system, acting for them
    actor = None
    if session.system and claimed["person"]:
        actor = {
            "id": claimed["person"],
            "name": claimed["person_name"],
            "email": claimed["person_email"],
        }
    context = runtime.context(session, claimed["module"], actor, handle)
    return _perform(
        context, handler, session, claimed["module"], action, records, claimed["record_id"],
        record, given, claimed["typed"],
    )  # fmt: skip
