from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

METHODS = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE"})
_PATH = re.compile(r"^(/([A-Za-z0-9_.~-]+|\{[a-z][a-z0-9_]*\}))+$|^/$")


@dataclass(frozen=True)
class Registration:
    kind: Literal["action", "on", "on_save", "route"]
    name: str
    method: str = ""
    public: bool = False


def registrations(handler: Callable) -> tuple[Registration, ...]:
    return getattr(handler, "__registrations__", ())


def _register[F: Callable](registration: Registration) -> Callable[[F], F]:
    def mark(handler: F) -> F:
        handler.__registrations__ = (*registrations(handler), registration)
        return handler

    return mark


def action[F: Callable](name: str) -> Callable[[F], F]:
    return _register(Registration("action", name))


def on[F: Callable](event: str) -> Callable[[F], F]:
    return _register(Registration("on", event))


# Code that checks and completes a record of an own entity whenever it is written; declared as
# `on_save: rules.<function>` on the entity.
def on_save[F: Callable](entity: str) -> Callable[[F], F]:
    return _register(Registration("on_save", entity))


def route[F: Callable](method: str, path: str, *, public: bool = False) -> Callable[[F], F]:
    if method not in METHODS:
        raise ValueError(f"@route: method {method!r} is not one of {', '.join(sorted(METHODS))}")
    if not _PATH.match(path):
        raise ValueError(
            f"@route: path {path!r} must start with / and consist of plain segments "
            "and {name} segments, e.g. /accept/{token}"
        )
    return _register(Registration("route", path, method, public))
