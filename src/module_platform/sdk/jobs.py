from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from module_platform.data.errors import ModuleMistake


# What a step of long work hands the next one: the handler returns `ctx.job.again(state)` and is
# called again, in a transaction of its own, with `ctx.job.state` holding `state`.
@dataclass(frozen=True)
class Again:
    state: Mapping[str, Any] = field(default_factory=dict)


# `ctx.job` in the handler of an action declared `long: true` (None anywhere else). The work runs
# in the job process step by step: each call of the handler is one step and one transaction, and
# what it wrote commits together with its progress and the state for the next step.
class Job:
    def __init__(self, state: Mapping[str, Any], stopped: Callable[[], bool]) -> None:
        self.state: dict[str, Any] = dict(state)
        self._stopped = stopped
        self.done: int | None = None
        self.total: int | None = None
        self.text: str | None = None

    # How far the work is, for the line on the person's screen: `ctx.job.progress(40, 120,
    # "Angebote neu berechnet")`.
    def progress(self, done: int, total: int | None = None, text: str | None = None) -> None:
        if not isinstance(done, int) or (total is not None and not isinstance(total, int)):
            raise ModuleMistake("ctx.job.progress takes whole numbers: (done, total, text).")
        self.done, self.total, self.text = done, total, text

    def again(self, state: Mapping[str, Any] | None = None) -> Again:
        return Again(dict(state or {}))

    # The person pressed „Abbrechen“; the work stops after this step either way.
    @property
    def cancelled(self) -> bool:
        return self._stopped()
