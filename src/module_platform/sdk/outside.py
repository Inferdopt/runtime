from __future__ import annotations

import copy
import hashlib
import json
from collections.abc import Mapping
from contextvars import ContextVar
from dataclasses import dataclass
from functools import cached_property
from typing import Any, Protocol

from module_platform.data.errors import ModuleMistake, NotAvailable
from module_platform.data.records import saving
from module_platform.data.values import to_json


# What a step needs from outside its transaction: the model's answer (sdk/ai.py `Question`) or
# a call through core's door (`Call`). The same need has the same key on every run of the step.
class Need(Protocol):
    kind: str
    module: str

    @property
    def key(self) -> str: ...


@dataclass(frozen=True)
class Call:
    kind: str
    module: str
    body: str

    @classmethod
    def of(cls, kind: str, module: str, **body: Any) -> Call:
        said = json.dumps(to_json(body), sort_keys=True, ensure_ascii=False)
        return cls(kind, module, said)

    @cached_property
    def key(self) -> str:
        return hashlib.sha256(f"{self.kind}\n{self.module}\n{self.body}".encode()).hexdigest()

    @property
    def payload(self) -> dict[str, Any]:
        return json.loads(self.body)


# Raised where a need has no answer yet. Not an Exception, so module code that catches
# Exception lets it through: the runtime ends the step's transaction, gets the answer with no
# transaction open and runs the step again, which then finds it (runtime/outside.py).
class Needed(BaseException):
    def __init__(self, need: Need) -> None:
        super().__init__(need.key)
        self.need = need


# The answers of this step by need, set by the runtime around a step that may ask; a refusal is
# kept as the NotAvailable to raise.
answers: ContextVar[dict[str, Any] | None] = ContextVar("answers", default=None)
_MISSING = object()


def answered(need: Need, member: str) -> Any:
    known = answers.get()
    if known is None or saving.get():
        raise ModuleMistake(
            f"{member} works in actions, event handlers, schedules and routes; `on_save` code "
            "runs on every write and cannot wait for an answer from outside."
        )
    found = known.get(need.key, _MISSING)
    if found is _MISSING:
        raise Needed(need)
    if isinstance(found, NotAvailable):
        raise NotAvailable(found.message)
    return copy.deepcopy(found)


def declared(manifest_part: Any, module: str, member: str, entry: str) -> None:
    if not manifest_part:
        raise ModuleMistake(
            f"Module `{module}` calls {member} without declaring it: add {entry} to module.yaml."
        )


def text_of(value: Any, name: str, member: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ModuleMistake(f"{member} needs `{name}` as a text that is not empty.")
    return value.strip()


def plain(arguments: Mapping[str, Any]) -> dict[str, Any]:
    return dict(to_json(dict(arguments)))
