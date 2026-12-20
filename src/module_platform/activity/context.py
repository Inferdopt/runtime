from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any
from uuid import uuid4

SOURCES = ("ui", "api", "agent", "system")


# What one request (or one piece of work of an assistant) tells every step taken inside it.
@dataclass(frozen=True)
class Asking:
    source: str
    request_id: str = field(default_factory=lambda: uuid4().hex)
    screen: str | None = None
    session: str | None = None
    # the shell read ahead what the person may open next (X-Purpose: prefetch): no step of theirs
    ahead: bool = False


current: ContextVar[Asking | None] = ContextVar("activity_asking", default=None)


# `with acting("agent"):` marks the steps inside as an assistant's.
@contextmanager
def acting(source: str, **told: Any) -> Iterator[Asking]:
    asking = Asking(source, **told)
    token = current.set(asking)
    try:
        yield asking
    finally:
        current.reset(token)
