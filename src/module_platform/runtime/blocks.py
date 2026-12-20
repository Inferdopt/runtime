from __future__ import annotations

import re
from collections.abc import Collection, Mapping
from datetime import datetime
from typing import Any

from module_platform.data.errors import Forbidden, Invalid
from module_platform.data.values import display
from module_platform.manifest import expressions
from module_platform.manifest.models import (
    Action,
    CreateBlock,
    FieldSpec,
    Listener,
    MailBlock,
    Manifest,
    Watch,
    param_named,
    set_expression,
)
from module_platform.sdk.context import Context
from module_platform.sdk.documents import euro
from module_platform.settings import load_settings

# Building blocks: behaviour a manifest declares with parameters instead of code (ARCHITECTURE.md,
# "Building blocks"). They act through the Context module code gets, so rights, contracts,
# numbering, events and the draft's held mail apply to them exactly as to code.

PLACEHOLDER = re.compile(r"\{([a-z][a-z0-9_]*)\}")
DONE = "{label}: {count} erledigt."
KEPT = "{count} neu gefunden."
MADE = "„{title}“ ist angelegt."
HIDDEN_READ = "Dieser Knopf liest etwas, das du nicht sehen darfst."


# What a declared action does after `set` and its handler: what the web brings that is new, the
# record it makes and the mail it writes, or, for a module-level action, the record action it runs
# on many records. Returns what the person reads, when the block has something to say.
def act(
    ctx: Context, manifest: Manifest, action: Action, record: Mapping[str, Any] | None
) -> str | None:
    if action.watch:
        return watch(ctx, action.watch)
    if action.each:
        return each(ctx, manifest, action)
    if record is None:
        return None
    made = (
        create(ctx, action.create, record, f"{manifest.module}.{action.entity}")
        if action.create
        else None
    )
    if action.mail:
        mail(ctx, action.mail, record, f"{manifest.module}.{action.entity}")
    return MADE.format(title=made["_title"]) if made else None


# A declared reaction to an event, on the event's record as the listening module may read it now.
def react(ctx: Context, event: Mapping[str, Any], *, listener: Listener) -> None:
    source = f"{event['module']}.{event['entity']}"
    record = ctx.records(source).find({"id": event["record"]["id"]})
    if record is None:
        return
    if listener.create:
        create(ctx, listener.create, record, source)
    if listener.mail:
        mail(ctx, listener.mail, record, source)


# The record action on every record of its entity that matches `where` and for which it is offered
# now. The records are found first: running the action takes them out of `where`.
def each(ctx: Context, manifest: Manifest, action: Action) -> str:
    assert action.each is not None
    name = action.each.action
    target = manifest.actions[name]
    records = ctx.records(target.entity or "")
    limit = load_settings().events.each_limit
    found: list[dict[str, Any]] = []
    while len(found) < limit and (
        batch := records.list(dict(action.each.where), sort="id", offset=len(found))
    ):
        found += batch
    due = [record["id"] for record in found[:limit] if name in record["_actions"]]
    for record_id in due:
        ctx.call(name, record_id)
    return DONE.format(label=target.label, count=len(due))


# A record of an own entity made from `source` (an own record, or the record of another module's
# event). With `once`, a reference of the new record to the source that the database keeps unique,
# a second one is never made: one already there is found, one made at the same moment is refused
# and the reaction tried again, which then finds it.
def create(
    ctx: Context, block: CreateBlock, source: Mapping[str, Any], source_entity: str
) -> dict[str, Any] | None:
    records = ctx.records(block.entity)
    if block.once and records.find({block.once: source["id"]}):
        return None
    made = records.create(_values(block.values, source))
    parent = source_entity.partition(".")[2]
    for lines in block.lines:
        into = ctx.records(lines.into)
        for line in _every(ctx.records(lines.of), {parent: source["id"]}):
            into.create({block.entity: made["id"], **_values(lines.values, line)})
    return made


def _values(wanted: Mapping[str, str], source: Mapping[str, Any]) -> dict[str, Any]:
    return {target: source[name] for target, name in wanted.items() if source.get(name) is not None}


def _every(records: Any, where: Mapping[str, Any]) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    while batch := records.list(dict(where), sort="id", offset=len(found)):
        found += batch
    return found


# A mail about `record` to everyone the block names, in one send: the platform's rule for
# addresses outside the organization, its limits, attachments and the activity log hold for it as
# for code (events/mail.py). `{field}` in subject and text stands for the field's value as people
# read it.
def mail(ctx: Context, block: MailBlock, record: Mapping[str, Any], entity: str) -> None:
    specs = ctx.records(entity).fields
    doer = ctx.actor or ctx.person
    to = [found for name in block.to if (found := _addressee(ctx, specs, record, name, doer))]
    if not to:
        return

    def shown(found: re.Match[str]) -> str:
        field = found[1]
        reference = (record.get("_refs") or {}).get(field)
        if reference:
            return str(reference["title"])
        spec = specs.get(field)
        if spec is not None and spec.type == "money" and record.get(field) is not None:
            return euro(record[field])
        return display(spec, record.get(field), ctx.zone) if spec else found[0]

    attached = ctx.files.of(record) if block.files else []
    ctx.mail.send(
        to=list(dict.fromkeys(to)),
        subject=PLACEHOLDER.sub(shown, block.subject),
        text=PLACEHOLDER.sub(shown, block.text),
        about=record,
        files=attached,
    )


# One addressee as the mail sends it: an address, a person's id, `position:<name>`, `everyone`.
def _addressee(
    ctx: Context, specs: Mapping[str, Any], record: Mapping[str, Any], name: str, doer: Any
) -> str | None:
    first, _, second = name.partition(".")
    if name == "everyone" or name.startswith("position:"):
        return name
    if name == "me":
        return doer["id"] if doer else None
    if first == "settings":
        return ctx.settings[second]
    if not second:
        value = record.get(first)
        return str(value) if value else None
    target = record.get(first)
    return ctx.records(specs[first].to).get(target).get(second) if target else None


# An action's declared `watch`: each search's hits that are new become records; one step makes
# at most `outside.calls_per_step` searches (more searches: several actions or one per setting).
def watch(ctx: Context, declared: Watch) -> str:
    terms = declared.search or [
        line.strip() for line in (ctx.settings[declared.setting] or "").splitlines() if line.strip()
    ]
    records, field = ctx.records(declared.entity), declared.fields[declared.match]
    count = 0
    for term in terms:
        for hit in ctx.web.search(term, news=declared.news, recency=declared.recency):
            key = hit.get(declared.match)
            if not key or records.find({field: key}) is not None:
                continue
            _keep(records, {name: hit.get(part) for part, name in declared.fields.items()})
            count += 1
    return KEPT.format(count=count)


# A value of the hit that does not fit its field (a date written "vor 5 Tagen") is left out.
def _keep(records: Any, values: dict[str, Any]) -> None:
    kept = {name: value for name, value in values.items() if value not in (None, "")}
    while True:
        try:
            records.create(kept)
            return
        except Invalid as wrong:
            if wrong.field not in kept:
                raise
            del kept[wrong.field]


# An action's `set` with what the person filled in for its parameters (`params.reason`) and what
# its expressions answer for the record as it is before (`week + 1`, models.set_expression). An
# expression that reads a field hidden from the person would show it in the field it writes.
def set_values(
    values: Mapping[str, Any],
    given: Mapping[str, Any],
    fields: Mapping[str, FieldSpec],
    record: Mapping[str, Any],
    *,
    me: Any,
    now: datetime,
    hidden: Collection[str],
) -> dict[str, Any]:
    read = {
        name
        for field, value in values.items()
        if (expression := set_expression(fields[field], value))
        for name in expressions.fields_used(expressions.parse(expression))
    }
    if read & set(hidden):
        raise Forbidden(HIDDEN_READ)
    names = {**record, "me": me, "now": now, "today": now.date()}
    return {
        field: given.get(param)
        if (param := param_named(value))
        else expressions.value(expressions.parse(expression), names)
        if (expression := set_expression(fields[field], value))
        else value
        for field, value in values.items()
    }
