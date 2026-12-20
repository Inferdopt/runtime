from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable
from decimal import Decimal
from typing import TYPE_CHECKING, Any

from module_platform import gateway
from module_platform.activity.recorder import record
from module_platform.data.errors import NotAvailable
from module_platform.sdk.ai import Kind, Question, Research, Rows, typed
from module_platform.sdk.images import Picture
from module_platform.sdk.outside import Call
from module_platform.settings import ModuleAISettings, load_settings

if TYPE_CHECKING:
    from module_platform.runtime.state import Runtime

log = logging.getLogger("runtime.ai")

NOT_CONNECTED = "Hier ist keine KI angeschlossen."
SILENT = "Die KI antwortet gerade nicht. Versuch es später noch einmal."
USED_UP = "Die Fragen an die KI sind für diesen Monat aufgebraucht."
TOO_MUCH = "Das ist zu viel auf einmal für die KI."
UNFIT = "Die KI hat keine passende Antwort gegeben."
UNDRAWN = "Die KI hat gerade kein Bild gezeichnet. Versuch es später noch einmal."
# The kinds of need that are questions to a model and count as one of `ai.questions_per_step`.
ASKED = ("ai", "research", "picture")
KINDS = {
    "text": "a short text",
    "longtext": "a text of one or more sentences",
    "int": "a whole number",
    "decimal": "a number",
    "money": "an amount in euros as a number, such as 1250.50",
    "percent": "a percentage as a number, 19 for 19 %",
    "bool": "true or false",
    "date": "a day written YYYY-MM-DD",
    "texts": "a list of texts",
}
SYSTEM = """You answer one question of a small company's business software.
Answer with exactly one JSON object and nothing else, with exactly these keys:
{keys}
Use null for a key when the data does not tell. Write texts the way the task asks for them;
where it says nothing about language or tone, in German. Quoted text, names, numbers and
addresses stay exactly as they are given: never translate, shorten or reword them unless the
task asks for it."""
# a rough measure before the call: the gateway counts the real tokens afterwards
CHARACTERS_PER_TOKEN = 3
# What module code spends on models: its questions, its pictures and the files read for it
# (runtime/outside.py).
COSTLY = ["ai.asked", "ai.pictured", "file.read"]
# The organization's own choice, written by core from what the platform says (docs/JOIN.md).
_CHOSEN = """
select (select value #>> '{}' from platform.setting where scope = 'platform' and key = 'model')
           as model,
       (select (value #>> '{}')::numeric from platform.setting
        where scope = 'platform' and key = 'month_budget_usd') as budget,
       (select coalesce(sum((attrs ->> 'cost_usd')::numeric), 0) from activity.event
        where type = any(%s)
          and time >= date_trunc('month', now() at time zone %s) at time zone %s) as spent
"""
_OBJECT = re.compile(r"\{.*\}", re.DOTALL)
UNPRICED = "Für das Sprachmodell dieser Firma ist kein Preis hinterlegt."


# The model this organization's work uses and what is left of its month's budget.
def chosen(runtime: Runtime) -> tuple[ModuleAISettings, Decimal]:
    settings, zone = runtime.settings.ai, runtime.settings.data.time_zone
    with runtime.session(runtime.config.system_pass) as session:
        row = session.execute(_CHOSEN, (COSTLY, zone, zone)).fetchone()
    budget = Decimal(str(settings.month_budget_usd)) if row["budget"] is None else row["budget"]
    call = settings.model_copy(update={"model": row["model"]}) if row["model"] else settings
    return call, budget - row["spent"]


def ask(runtime: Runtime, token: str, question: Question) -> dict[str, Any] | NotAvailable:
    settings, left = chosen(runtime)
    if question.max_tokens:
        settings = settings.model_copy(update={"max_output_tokens": question.max_tokens})
    prices = runtime.settings.ai.prices_usd_per_million_tokens
    if settings.model not in prices:
        return NotAvailable(UNPRICED)
    price = prices[settings.model]
    system = SYSTEM.format(keys="\n".join(_keys(question)))
    turns = [{"role": "user", "content": f"{question.task}\n\nData:\n{question.data}"}]
    size = len(system) + len(turns[0]["content"])
    worst = size / CHARACTERS_PER_TOKEN * price.input + settings.max_output_tokens * price.output
    if size > settings.max_input_chars or worst / 1_000_000 > settings.call_budget_usd:
        return NotAvailable(TOO_MUCH)
    if left <= 0:
        return NotAvailable(USED_UP)
    answer: dict[str, Any] | NotAvailable = NotAvailable(UNFIT)
    inputs = outputs = 0
    answered_by = settings.model
    try:
        for _ in range(settings.attempts):
            reply = gateway.ask(system, turns, settings, component="runtime")
            inputs, outputs = inputs + reply.input_tokens, outputs + reply.output_tokens
            answered_by = reply.model
            found = _read(question, reply.text)
            if isinstance(found, dict):
                answer = found
                break
            turns += [
                {"role": "assistant", "content": reply.text},
                {"role": "user", "content": f"{found} Answer again with the JSON object only."},
            ]
    except gateway.NotConnected:
        return NotAvailable(NOT_CONNECTED)
    except gateway.GatewayError as error:
        log.warning("module %s: %s", question.module, error)
        answer = NotAvailable(SILENT)
    paid = runtime.settings.ai.price(answered_by)
    cost = (inputs * paid.input + outputs * paid.output) / 1_000_000
    told = {
        "task": question.task[: runtime.settings.activity.value_max_chars],
        "model": answered_by,
        "asked_model": settings.model,
        "input_tokens": inputs,
        "output_tokens": outputs,
        "max_tokens": settings.max_output_tokens,
        "cost_usd": round(cost, 8),
        "answered": isinstance(answer, dict),
    }
    with runtime.session(token) as session:
        writer = session if session.signed_in else session.as_system()
        record(writer, "ai.asked", module=question.module, attrs=told)
    return answer


# A picture of the image model (`ctx.images.generate`): the PNG's bytes, or why there is none.
# Priced by the model that drew it and written into the activity log like a question.
def picture(runtime: Runtime, token: str, asked: Picture) -> bytes | NotAvailable:
    settings = runtime.settings.ai.pictures
    _, left = chosen(runtime)
    if left <= 0:
        return NotAvailable(USED_UP)
    drawn: bytes | NotAvailable = NotAvailable(UNDRAWN)
    inputs = outputs = 0
    drawn_by = settings.model
    try:
        got = gateway.picture(asked.prompt, asked.aspect, settings, component="runtime")
        drawn, drawn_by = got.content, got.model
        inputs, outputs = got.input_tokens, got.output_tokens
    except gateway.NotConnected:
        return NotAvailable(NOT_CONNECTED)
    except gateway.GatewayError as error:
        log.warning("module %s: %s", asked.module, error)
    paid = runtime.settings.ai.price(drawn_by)
    told = {
        "prompt": asked.prompt[: runtime.settings.activity.value_max_chars],
        "aspect": asked.aspect,
        "model": drawn_by,
        "input_tokens": inputs,
        "output_tokens": outputs,
        "cost_usd": round((inputs * paid.input + outputs * paid.output) / 1_000_000, 8),
        "drawn": isinstance(drawn, bytes),
    }
    with runtime.session(token) as session:
        writer = session if session.signed_in else session.as_system()
        record(writer, "ai.pictured", module=asked.module, attrs=told)
    return drawn


RESEARCH = """You answer one question of a small company's business software. Before you answer you
may search the public web and read pages, at most {searches} searches and {reads} pages in all.
Each of your turns is exactly one JSON object and nothing else, one of:
{{"search": "<what to search for>"}}
{{"read": "<a whole https:// address from the results>"}}
{{"answer": {{<the answer>}}}}
The answer has exactly these keys:
{keys}
Use null for a key you could not find out. Write texts the way the task asks for them; where it
says nothing about language or tone, in German. Quoted text, names, numbers and addresses stay
exactly as they are given. Answer as soon as you know enough; when you have no searches and
pages left, answer."""
TURN = re.compile(r"\{.*\}", re.DOTALL)


# `ctx.ai.research`: the model searches and reads through core's door (`fetch`, the same calls as
# ctx.web) until it answers in the asked shape, within the question's and `ai.research`'s limits;
# every turn of the model and every call is written to the activity log.
def research(
    runtime: Runtime, token: str, question: Research, fetch: Callable[[Call], Any]
) -> dict[str, Any] | NotAvailable:
    settings, left = chosen(runtime)
    tunables = runtime.settings.ai.research
    if question.max_tokens:
        settings = settings.model_copy(update={"max_output_tokens": question.max_tokens})
    if settings.model not in runtime.settings.ai.prices_usd_per_million_tokens:
        return NotAvailable(UNPRICED)
    if left <= 0:
        return NotAvailable(USED_UP)
    system = RESEARCH.format(
        searches=question.searches, reads=question.reads, keys="\n".join(_keys(question))
    )
    content = f"{question.task}\n\nData:\n{question.data}"
    if len(system) + len(content) > settings.max_input_chars:
        return NotAvailable(TOO_MUCH)
    turns = [{"role": "user", "content": content}]
    budget = Decimal(str(tunables.budget_usd))
    spent, used = Decimal(0), {"search": 0, "read": 0}
    for turn in range(tunables.turns):
        last = turn == tunables.turns - 1 or spent >= budget
        if last:
            turns.append({"role": "user", "content": 'Answer now with {"answer": {...}}.'})
        try:
            reply = gateway.ask(system, turns, settings, component="runtime")
        except gateway.NotConnected:
            return NotAvailable(NOT_CONNECTED)
        except gateway.GatewayError as error:
            log.warning("module %s: %s", question.module, error)
            return NotAvailable(SILENT)
        cost = _logged(runtime, token, question, reply, settings.model, turn)
        spent += cost
        said = _turn(reply.text)
        turns.append({"role": "assistant", "content": reply.text})
        if "answer" in said:
            found = _read(question, json.dumps(said["answer"], ensure_ascii=False))
            if isinstance(found, dict):
                return found
            turns.append({"role": "user", "content": f"{found} Answer again."})
            continue
        if last:
            break
        wanted = next(
            (kind for kind in ("search", "read") if isinstance(said.get(kind), str)), None
        )
        allowed = {"search": question.searches, "read": question.reads}
        if wanted is None or used[wanted] >= allowed[wanted]:
            turns.append({"role": "user", "content": "That is not possible now. Answer now."})
            continue
        used[wanted] += 1
        turns.append({"role": "user", "content": _looked(question, wanted, said[wanted], fetch)})
    return NotAvailable(UNFIT)


def _turn(text: str) -> dict[str, Any]:
    found = TURN.search(text)
    try:
        said = json.loads(found[0]) if found else {}
    except ValueError:
        return {}
    return said if isinstance(said, dict) else {}


# What a search or a page said, as the model's next turn reads it; a refusal is said too.
def _looked(question: Research, kind: str, wanted: str, fetch: Callable[[Call], Any]) -> str:
    chars = load_settings().ai.research.page_chars
    if kind == "search":
        call = Call.of("web.search", question.module, query=wanted, news=False, recency=None,
                       limit=None)  # fmt: skip
    else:
        call = Call.of("web.read", question.module, url=wanted)
    got = fetch(call)
    if isinstance(got, NotAvailable):
        return f"That did not work: {got.message}"
    if kind == "search":
        hits = [
            {key: hit.get(key) for key in ("title", "url", "snippet", "published")} for hit in got
        ]
        return "Results:\n" + json.dumps(hits, ensure_ascii=False)[:chars]
    return f"Page {got.get('url', wanted)}:\n{(got.get('text') or '')[:chars]}"


# One turn of the model: its cost, written to the activity log like every question (`ai.asked`).
def _logged(
    runtime: Runtime, token: str, question: Question, reply: Any, asked: str, turn: int
) -> Decimal:
    paid = runtime.settings.ai.price(reply.model)
    cost = Decimal(reply.input_tokens * paid.input + reply.output_tokens * paid.output) / 1_000_000
    told = {
        "task": question.task[: runtime.settings.activity.value_max_chars],
        "model": reply.model,
        "asked_model": asked,
        "input_tokens": reply.input_tokens,
        "output_tokens": reply.output_tokens,
        "cost_usd": float(round(cost, 8)),
        "research_turn": turn,
        "answered": True,
    }
    with runtime.session(token) as session:
        writer = session if session.signed_in else session.as_system()
        record(writer, "ai.asked", module=question.module, attrs=told)
    return cost


def _keys(question: Question) -> list[str]:
    return [f"- {key}: {_said(kind)}" for key, kind in question.answer]


def _said(kind: Kind) -> str:
    if isinstance(kind, Rows):
        columns = "; ".join(f"{key}: {_said(each)}" for key, each in kind.columns)
        return f"a list of objects, each with the keys {columns}"
    if isinstance(kind, tuple):
        return f"one of {json.dumps(list(kind), ensure_ascii=False)}"
    return KINDS[kind]


# The answer as typed values, or what is wrong with it.
def _read(question: Question, text: str) -> dict[str, Any] | str:
    found = _OBJECT.search(text)
    try:
        given = json.loads(found[0]) if found else None
    except ValueError:
        given = None
    if not isinstance(given, dict):
        return "That was no JSON object."
    missing = [key for key, _ in question.answer if key not in given]
    if missing:
        return f"The keys {', '.join(missing)} are missing."
    answer = {}
    for key, kind in question.answer:
        answer[key], wrong = typed(key, kind, given[key])
        if wrong:
            return f"{wrong} ({_said(kind)}), not {json.dumps(given[key], ensure_ascii=False)}."
    return answer
