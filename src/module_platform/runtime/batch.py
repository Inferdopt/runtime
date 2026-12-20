from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import unquote

import anyio
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from starlette.datastructures import Headers
from starlette.types import Message

from module_platform.data.errors import Invalid
from module_platform.data.values import json_bytes
from module_platform.runtime.routes import Fields

router = APIRouter()
BATCH = "/batch"
# what each read takes of the batch's request: who asks, from which screen, session and request,
# and whether it reads ahead
_CARRIED = frozenset(
    {b"x-pass", b"x-screen", b"x-session", b"x-request-id", b"x-source", b"x-purpose", b"accept"}
)
# what each read takes of the batch's connection
_CONNECTION = ("asgi", "http_version", "scheme", "server", "client", "root_path")
_NOT_JSON = json_bytes(
    {"error": {"code": "not_json", "message": "Das lässt sich nicht gesammelt abrufen."}}
)


# Several reads of a screen in one request (`{"requests": [{"path": "/data/offers/offer"}]}`, paths
# under /api). The runtime is one process: reads sent at once wait on each other for it, so it
# answers them here one after another, each through the whole app as if it came alone (its own
# transaction with the same pass, its failure in the activity log), and streams one line per read
# as soon as it is answered: `{"i", "status", "body"}`.
@router.post("/api/batch")
async def batch(request: Request, body: Fields) -> StreamingResponse:
    reads = body.get("requests")
    most = request.app.state.runtime.settings.runtime.batch_requests
    if not isinstance(reads, list) or not all(map(_readable, reads)):
        raise Invalid(
            "Jede Anfrage braucht eine Adresse unter /api, die mit / beginnt.", field="requests"
        )
    if len(reads) > most:
        raise Invalid(f"Mehr als {most} Anfragen auf einmal gehen nicht.", field="requests")
    headers = [(name, value) for name, value in request.scope["headers"] if name in _CARRIED]

    async def lines() -> AsyncIterator[bytes]:
        for index, read in enumerate(reads):
            status, answer = await _answer(request, read["path"], headers)
            yield b'{"i":%d,"status":%d,"body":%s}\n' % (index, status, answer)

    return StreamingResponse(
        lines(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"}
    )


def _readable(read: Any) -> bool:
    path = read.get("path") if isinstance(read, dict) else None
    return (
        isinstance(path, str)
        and path.startswith("/")
        and path.partition("?")[0].rstrip("/") != BATCH
    )


async def _answer(
    request: Request, path: str, headers: list[tuple[bytes, bytes]]
) -> tuple[int, bytes]:
    route, _, query = path.partition("?")
    scope = {
        **{key: request.scope[key] for key in _CONNECTION if key in request.scope},
        "type": "http",
        "method": "GET",
        "path": unquote(f"/api{route}"),
        "raw_path": f"/api{route}".encode(),
        "query_string": query.encode(),
        "headers": headers,
    }
    # an answer that is not JSON is only counted, never kept
    answer: dict[str, Any] = {"status": None, "json": False, "body": bytearray(), "bytes": 0}
    asked = False

    async def receive() -> Message:
        nonlocal asked
        if asked:
            # a GET has nothing more to say; whoever listens for more is cancelled with the answer
            await anyio.sleep_forever()
        asked = True
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message: Message) -> None:
        if message["type"] == "http.response.start":
            answer["status"] = message["status"]
            kind = Headers(raw=message["headers"]).get("content-type", "")
            answer["json"] = kind.startswith("application/json")
        elif message["type"] == "http.response.body":
            part = message.get("body", b"")
            answer["bytes"] += len(part)
            if answer["json"]:
                answer["body"] += part

    try:
        await request.app(scope, receive, send)
    except Exception:
        # what the app did not expect it has logged and answered (http.py `_crash`), then raised
        # again for the server
        if answer["status"] is None:
            raise
    if not answer["bytes"]:
        return answer["status"], b"null"
    if not answer["json"]:
        return 415, _NOT_JSON
    # taken as it is, not read and written again; a line break in JSON is only ever space
    return answer["status"], bytes(answer["body"]).replace(b"\n", b"")
