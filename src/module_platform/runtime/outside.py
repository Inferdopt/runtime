from __future__ import annotations

import base64
import logging
import time
from collections import Counter
from collections.abc import Callable, Mapping
from contextvars import ContextVar
from typing import TYPE_CHECKING, Any, Protocol

import httpx
from psycopg.types.json import Jsonb

from module_platform.activity.recorder import FILE, Thing, record
from module_platform.data.errors import ModuleMistake, NotAvailable
from module_platform.files.store import place
from module_platform.runtime import ai
from module_platform.sdk.outside import Call, Needed, answers

if TYPE_CHECKING:
    from module_platform.runtime.state import Runtime

log = logging.getLogger("runtime.outside")

# What core's door (core/outside.py) answers for: the kind of call in its path.
CLOSED = {
    "web.search": "Die Suche im Internet ist hier nicht angeschlossen.",
    "web.read": "Das Lesen von Seiten im Internet ist hier nicht angeschlossen.",
    "web.json": "Das Lesen von Seiten im Internet ist hier nicht angeschlossen.",
    "web.image": "Das Holen von Bildern aus dem Internet ist hier nicht angeschlossen.",
    "connector": "Hier ist keine Verbindung zu anderen Programmen angeschlossen.",
    "file.read": "Das Auslesen von Dateien ist hier nicht angeschlossen.",
    "document.pdf": "Aus Word-Vorlagen werden hier keine PDFs gemacht.",
    "document.e_invoice": "E-Rechnungen werden hier nicht erstellt.",
    "mailbox": "Hier ist kein Postfach angeschlossen.",
}
UNREACHABLE = "Das klappt gerade nicht. Versuch es in ein paar Minuten noch einmal."
# Calls about one file (`file` its id, `hash` where it lies): its bytes go along as `content`.
ABOUT_A_FILE = ("file.read", "document.e_invoice")
USED_UP = "Das Geld für Sprachmodelle ist für diesen Monat aufgebraucht."
# While set, a step is only tried and taken back (a document's preview): as in a draft, nothing is
# written to the outside; mail stays in the transaction that is taken back.
trying: ContextVar[bool] = ContextVar("trying", default=False)
TRIED = "In der Vorschau schreibt die App nichts nach draußen."
# The step of the activity log each call writes, with what it keeps of the call.
LOGGED: dict[str, tuple[str, Callable[[Mapping[str, Any], Any], dict[str, Any]]]] = {
    "web.search": ("web.searched", lambda asked, got: {"q": asked["query"], "hits": len(got)}),
    "web.read": ("web.read", lambda asked, got: {"url": asked["url"]}),
    "web.json": ("web.read", lambda asked, got: {"url": asked["url"]}),
    "web.image": ("web.image", lambda asked, got: {"url": asked["url"], "mime": got["mime"]}),
    "connector": (
        "connector.called",
        lambda asked, got: {k: asked[k] for k in ("connector", "action", "mode")},
    ),
    "document.pdf": ("document.made", lambda asked, got: {"name": asked["name"]}),
    "document.e_invoice": ("document.made", lambda asked, got: {"name": asked["name"]}),
    "mailbox": ("mailbox.asked", lambda asked, got: {"linked": bool(got.get("linked"))}),
    "file.read": (
        "file.read",
        lambda asked, got: {
            "file": asked["file"],
            "cost_usd": got.get("cost_usd") or 0,
            "model": got.get("model"),
        },
    ),
}


class Door(Protocol):
    def call(self, kind: str, body: Mapping[str, Any]) -> Any: ...


# Without core (a runtime on its own, the module tests without fakes) nothing leaves: a mail is
# kept in platform.mail as delivered, every other call is refused.
class Closed:
    def call(self, kind: str, body: Mapping[str, Any]) -> Any:
        if kind == "mail":
            return {"sent": True, "sender": "local"}
        raise NotAvailable(CLOSED[kind])


# The one way out of a runtime: core's door, which holds the keys and checks the manifests of
# the package set this slot runs (core/outside.py). Module code never sees the token.
class CoreDoor:
    def __init__(self, url: str, token: str, seconds: float) -> None:
        self._client = httpx.Client(
            base_url=url.rstrip("/"),
            headers={"Authorization": f"Bearer {token}", "User-Agent": "inferdopt-runtime/1.0"},
            timeout=seconds,
            trust_env=False,
        )

    def call(self, kind: str, body: Mapping[str, Any]) -> Any:
        try:
            reply = self._client.post(f"/core/outside/{kind}", json=dict(body))
        except httpx.TransportError as error:
            log.warning("core's door did not answer a %s: %s", kind, error)
            raise NotAvailable(UNREACHABLE) from error
        if reply.status_code == httpx.codes.OK:
            return reply.json()["answer"]
        told = _error(reply)
        if told.get("code") == "mistake":
            raise ModuleMistake(told.get("message") or kind)
        if reply.status_code >= 500 or not told.get("message"):
            log.warning("core's door answered a %s with %s", kind, reply.status_code)
            raise NotAvailable(UNREACHABLE)
        raise NotAvailable(told["message"])

    def close(self) -> None:
        self._client.close()


def _error(reply: httpx.Response) -> dict[str, Any]:
    try:
        return reply.json().get("error") or {}
    except ValueError:
        return {}


# Runs `step` (which opens its own transactions) until it needs nothing more from outside:
# every question to the model and every call through the door happens with no transaction
# open, between two runs of the step.
def answering[T](runtime: Runtime, token: str, step: Callable[[], T]) -> T:
    known: dict[str, Any] = {}
    asked: Counter[str] = Counter()
    limits = {"ai": runtime.settings.ai.questions_per_step}
    while True:
        reset = answers.set(known)
        try:
            return step()
        except Needed as needed:
            need = needed.need
            group = "ai" if need.kind in ai.ASKED else "outside"
            most = limits.get(group, runtime.settings.outside.calls_per_step)
            if asked[group] >= most:
                raise ModuleMistake(
                    f"One step asked more than {most} different questions "
                    f"({'the model' if group == 'ai' else 'outside'}). A question must not "
                    "change when the step runs again (no clock or random in it); more work is "
                    "spread over several steps (one event per item)."
                ) from None
            asked[group] += 1
            known[need.key] = _answer(runtime, token, need)
        finally:
            answers.reset(reset)


# The model's answer, the model's answer after its own searches, a picture, or the door's.
def _answer(runtime: Runtime, token: str, need: Any) -> Any:
    if need.kind == "ai":
        return ai.ask(runtime, token, need)
    if need.kind == "research":
        return ai.research(runtime, token, need, lambda call: fetch(runtime, token, call))
    if need.kind == "picture":
        return ai.picture(runtime, token, need)
    return fetch(runtime, token, need)


def fetch(runtime: Runtime, token: str, call: Call) -> Any:
    asked = call.payload
    with runtime.session(token) as session:
        person = session.person["id"] if session.person else None
    body = {"module": call.module, "person": person, **asked}
    started = time.monotonic()
    answer: Any
    try:
        if call.kind == "file.read" and ai.chosen(runtime)[1] <= 0:
            raise NotAvailable(USED_UP)
        if call.kind == "connector" and asked.get("mode") == "write" and trying.get():
            raise NotAvailable(TRIED)
        if call.kind in ABOUT_A_FILE:
            body = _with_content(runtime, token, body)
        answer = runtime.door.call(call.kind, body)
    except NotAvailable as refused:
        answer = refused
    refused = isinstance(answer, NotAvailable)
    step, kept = LOGGED[call.kind]
    told = {"refused": answer.message} if refused else kept(asked, answer)
    with runtime.session(token) as session:
        writer = session if session.signed_in else session.as_system()
        record(
            writer,
            step,
            module=call.module,
            objects=[Thing(FILE, asked["file"])] if call.kind in ABOUT_A_FILE else (),
            attrs=told,
            duration_ms=int((time.monotonic() - started) * 1000),
            status="failed" if refused else "ok",
        )
        if call.kind == "file.read" and not refused:
            writer.as_system().execute(
                "insert into platform.file_reading (file, key, answer) values (%s, %s, %s) "
                "on conflict (file, key) do nothing",
                (asked["file"], call.key, Jsonb(answer)),
            )
    return answer


# The file's bytes go along, never its path. The SDK found the file as the step may see it
# before it asked; a file is read (`file.read`) with the organization's model and budget.
def _with_content(runtime: Runtime, token: str, body: dict[str, Any]) -> dict[str, Any]:
    with runtime.session(token) as session:
        content = place(session.as_system(), body.pop("hash")).read_bytes()
    return {**body, "content": base64.b64encode(content).decode("ascii")}
