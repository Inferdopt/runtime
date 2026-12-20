from __future__ import annotations

import json
import logging
from collections.abc import Mapping
from time import perf_counter
from typing import Any
from uuid import uuid4

from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from module_platform.activity.context import SOURCES, acting
from module_platform.activity.recorder import Thing, record

log = logging.getLogger("activity")
# an error body is small; of anything larger only the beginning is looked at
_ERROR_BYTES = 4096


# Around every request of the runtime: tells the steps which request, screen and session they
# belong to, and writes down a request that failed, which its own rolled-back transaction cannot.
class Steps:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        screen = headers.get("x-screen")
        told = {
            "request_id": headers.get("x-request-id") or uuid4().hex,
            "screen": screen,
            "session": headers.get("x-session"),
            "ahead": headers.get("x-purpose") == "prefetch",
        }
        started = perf_counter()
        answer: dict[str, Any] = {"status": 500, "body": b""}

        async def watching(message: Message) -> None:
            if message["type"] == "http.response.start":
                answer["status"] = message["status"]
            elif answer["status"] >= 400 and len(answer["body"]) < _ERROR_BYTES:
                answer["body"] += message.get("body", b"")
            await send(message)

        source = headers.get("x-source") if headers.get("x-source") in SOURCES[:3] else None
        with acting(source or ("ui" if screen else "api"), **told):
            try:
                await self.app(scope, receive, watching)
            finally:
                # what the shell read ahead and could not have is no failure of the person's
                if answer["status"] >= 400 and not told["ahead"]:
                    duration = round((perf_counter() - started) * 1000)
                    await run_in_threadpool(_failed, scope, headers, answer, duration)


def _failed(scope: Scope, headers: Headers, answer: Mapping[str, Any], duration: int) -> None:
    try:
        error = json.loads(answer["body"]).get("error", {})
    except (ValueError, AttributeError):
        error = {}
    told = scope.get("path_params", {})
    module, entity = told.get("module"), told.get("entity")
    key = f"{module}.{entity}" if module and entity else None
    attrs = {
        "http": answer["status"],
        "code": error.get("code", "error"),
        "message": error.get("message"),
        "field": error.get("field"),
        "method": scope["method"],
        "route": getattr(scope.get("route"), "path", scope["path"]),
        "action": told.get("action"),
    }
    try:
        with scope["app"].state.runtime.session(headers.get("x-pass", "")) as session:
            if not session.signed_in:
                return
            subject = [Thing(key, told["record_id"])] if key and "record_id" in told else []
            record(
                session,
                "request.failed",
                module=module,
                entity=key,
                objects=subject,
                attrs=attrs,
                duration_ms=duration,
                status="failed",
            )
    except Exception:
        # the answer is already on its way; a log that cannot be written must not change it
        log.exception("a failed request could not be written to the activity log")
