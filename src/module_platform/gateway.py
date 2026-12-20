from __future__ import annotations

import base64
import json
import logging
import os
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

from module_platform.environment import secrets
from module_platform.settings import GatewayCall, PictureCall

log = logging.getLogger(__name__)

URL_VARIABLE, KEY_VARIABLE = "MODEL_GATEWAY_URL", "MODEL_GATEWAY_KEY"
# A runtime pod gets the key as a file this variable names, never as a variable.
KEY_FILE_VARIABLE = "MODEL_GATEWAY_KEY_FILE"
ANTHROPIC_VERSION = "2023-06-01"
TRIED_AGAIN = frozenset({429, 500, 502, 503, 504, 529})
INPUT_KEYS = ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
# The gateway (LiteLLM) names the model that really answered here, e.g.
# `vertex_ai/gemini-3.5-flash-lite`: the body repeats the name the caller asked for.
ANSWERED_HEADER = "x-litellm-model-name"
# The Messages API's `stop_reason` of an answer that reached `max_tokens` before it ended.
CUT_OFF = "max_tokens"
# Where a streamed piece of an answer goes: the delta's key, and the block's key it is added to.
PIECES = {
    "text_delta": ("text", "text"),
    "thinking_delta": ("thinking", "thinking"),
    "signature_delta": ("signature", "signature"),
    "input_json_delta": ("partial_json", "written"),
}
# The one seam for tests: an httpx.MockTransport here answers instead of the network.
transport: httpx.BaseTransport | None = None


# The key to the model gateway: a runtime pod's file, core's secret (environment.secrets), or a
# local process's variable.
def gateway_key() -> str | None:
    if key_file := os.environ.get(KEY_FILE_VARIABLE):
        return Path(key_file).read_text().strip()
    return secrets().get(KEY_VARIABLE)


class GatewayError(Exception):
    pass


class NotConnected(GatewayError):
    pass


@dataclass(frozen=True)
class Reply:
    text: str
    input_tokens: int
    output_tokens: int
    # the model that answered, by which the call is priced
    model: str


# One answer without tools from the Messages API, with reasoning off: the cheap model otherwise
# reasons at length before every answer. A turn's content is text or the API's blocks (pictures
# too). `component` names the caller in the User-Agent.
def ask(
    system: str, turns: Sequence[Mapping[str, Any]], call: GatewayCall, *, component: str
) -> Reply:
    data, model = _answered(system, turns, call, component, {})
    usage = data.get("usage") or {}
    return Reply(
        text="".join(block.get("text", "") for block in data["content"]),
        input_tokens=sum(usage.get(name) or 0 for name in INPUT_KEYS),
        output_tokens=usage.get("output_tokens") or 0,
        model=model,
    )


# One turn of a conversation in which the model may call tools: the answer's content blocks
# (text and tool_use) as the Messages API gives them, to be sent back as the assistant's turn.
@dataclass(frozen=True)
class Turn:
    content: tuple[dict[str, Any], ...]
    input_tokens: int
    output_tokens: int
    model: str
    # the answer reached `max_output_tokens`: its last block, a tool call too, is incomplete
    cut: bool = False
    # the tool calls, by id, whose arguments were no JSON object: their `input` is empty
    unreadable: frozenset[str] = frozenset()


# The answer streams: only the stream carries a tool call's arguments as the model wrote them, and
# the API hands a call over with empty arguments when they are not exact JSON.
def converse(
    system: str,
    turns: Sequence[Mapping[str, Any]],
    call: GatewayCall,
    *,
    tools: Sequence[Mapping[str, Any]],
    component: str,
) -> Turn:
    more = {"tools": list(tools), "stream": True}
    data, model = _answered(system, turns, call, component, more, read=_streamed)
    usage = data.get("usage") or {}
    return Turn(
        content=tuple(data["content"]),
        input_tokens=sum(usage.get(name) or 0 for name in INPUT_KEYS),
        output_tokens=usage.get("output_tokens") or 0,
        model=model,
        cut=data.get("stop_reason") == CUT_OFF,
        unreadable=frozenset(data["unreadable"]),
    )


# A streamed answer put together as the Messages API answers at once, with the ids of the tool
# calls whose arguments cannot be read.
def _streamed(stream: str) -> dict[str, Any]:
    answer: dict[str, Any] = {"usage": {}}
    blocks: dict[int, dict[str, Any]] = {}
    for line in stream.splitlines():
        payload = line.removeprefix("data:").strip()
        if not line.startswith("data:") or payload == "[DONE]":
            continue
        event = json.loads(payload)
        kind = event.get("type")
        if kind == "error":
            raise GatewayError(f"the model gateway broke off the answer ({event.get('error')})")
        if kind == "message_start":
            answer["model"] = event["message"].get("model")
            answer["usage"] |= event["message"].get("usage") or {}
        elif kind == "content_block_start":
            blocks[event["index"]] = dict(event["content_block"])
        elif kind == "content_block_delta" and event["delta"].get("type") in PIECES:
            source, target = PIECES[event["delta"]["type"]]
            block = blocks[event["index"]]
            block[target] = block.get(target, "") + event["delta"][source]
        elif kind == "message_delta":
            answer["stop_reason"] = event["delta"].get("stop_reason")
            answer["usage"] |= event.get("usage") or {}
    content = [blocks[index] for index in sorted(blocks)]
    unreadable = []
    for block in content:
        if "written" in block:
            block["input"] = _arguments(block.pop("written"))
            if block["input"] is None:
                block["input"] = {}
                unreadable.append(block["id"])
    return answer | {"content": content, "unreadable": unreadable}


# A tool call's arguments as the model wrote them. DeepSeek closes a long one with a brace too
# many; the object before it is whole. Anything else that is no JSON object cannot be read.
def _arguments(written: str) -> dict[str, Any] | None:
    written = written.strip()
    try:
        value, end = json.JSONDecoder().raw_decode(written)
    except ValueError:
        return None
    return value if isinstance(value, dict) and not written[end:].strip("}\n\t\r ") else None


def _answered(
    system: str,
    turns: Sequence[Mapping[str, Any]],
    call: GatewayCall,
    component: str,
    more: Mapping[str, Any],
    read: Callable[[str], dict[str, Any]] = json.loads,
) -> tuple[dict[str, Any], str]:
    body = {
        "model": call.model,
        "max_tokens": call.max_output_tokens,
        "temperature": call.temperature,
        "system": system,
        "messages": list(turns),
        "thinking": {"type": "disabled"},
        **more,
    }
    data, model = _posted("/v1/messages", body, call, component, read)
    if data.get("stop_reason") == CUT_OFF:
        log.warning(
            "the %s answer of %s was cut off at %d output tokens",
            component, model, call.max_output_tokens,
        )  # fmt: skip
    return data, model


# A picture drawn by an image model from a description (`ctx.images.generate`), through the
# gateway's OpenAI-style images route: the PNG's bytes and the tokens it cost.
@dataclass(frozen=True)
class Picture:
    content: bytes
    input_tokens: int
    output_tokens: int
    model: str


def picture(prompt: str, aspect: str, call: PictureCall, *, component: str) -> Picture:
    body = {"model": call.model, "prompt": prompt, "n": 1, "aspect_ratio": aspect}
    data, model = _posted("/v1/images/generations", body, call, component)
    pictures = [item["b64_json"] for item in data.get("data") or [] if item.get("b64_json")]
    drawn = pictures[0] if pictures else None
    if drawn is None:
        raise GatewayError("the image model drew no picture")
    usage = data.get("usage") or {}
    return Picture(
        content=base64.b64decode(drawn),
        input_tokens=usage.get("input_tokens") or 0,
        output_tokens=usage.get("output_tokens") or 0,
        model=model,
    )


def _posted(
    path: str,
    body: Mapping[str, Any],
    call: GatewayCall | PictureCall,
    component: str,
    read: Callable[[str], dict[str, Any]] = json.loads,
) -> tuple[dict[str, Any], str]:
    url = os.environ.get(URL_VARIABLE)
    key = gateway_key()
    if not (url and key):
        raise NotConnected(f"{URL_VARIABLE} and {KEY_VARIABLE} are not set")
    headers = {
        "x-api-key": key,
        "Authorization": f"Bearer {key}",
        "anthropic-version": ANTHROPIC_VERSION,
        "User-Agent": f"inferdopt-{component}/1.0",
    }
    problem = "no answer"
    with httpx.Client(transport=transport, timeout=call.request_seconds) as client:
        for attempt in range(call.request_retries + 1):
            time.sleep(attempt * call.retry_wait_seconds)
            try:
                reply = client.post(f"{url.rstrip('/')}{path}", json=dict(body), headers=headers)
            except httpx.TransportError as error:
                problem = str(error) or type(error).__name__
                continue
            if reply.status_code == httpx.codes.OK:
                data = read(reply.text)
                named = reply.headers.get(ANSWERED_HEADER) or data.get("model") or call.model
                return data, named.rpartition("/")[2]
            problem = f"{reply.status_code}: {reply.text[:500]}"
            if reply.status_code not in TRIED_AGAIN:
                break
    raise GatewayError(f"the model gateway did not answer ({problem})")
