from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from functools import cached_property
from typing import Literal

from module_platform.manifest.models import Capability, Manifest, Schedule


@dataclass(frozen=True)
class Route:
    method: str
    path: str
    public: bool
    handler: Callable
    pattern: re.Pattern[str]


@dataclass(frozen=True)
class LoadedModule:
    name: str
    manifest: Manifest | None = None
    reason: str | None = None
    actions: Mapping[str, Callable] = field(default_factory=dict)
    listeners: Mapping[str, Callable] = field(default_factory=dict)
    routes: tuple[Route, ...] = ()
    # `on_save` code by own entity name
    savers: Mapping[str, Callable] = field(default_factory=dict)

    @property
    def state(self) -> Literal["ok", "unavailable"]:
        return "unavailable" if self.reason else "ok"


@dataclass(frozen=True)
class Registry:
    package: str
    modules: Mapping[str, LoadedModule]
    capabilities: Mapping[str, Capability]

    @cached_property
    def manifests(self) -> dict[str, Manifest]:
        return {name: m.manifest for name, m in self.modules.items() if m.state == "ok"}

    @cached_property
    def states(self) -> dict[str, dict[str, str]]:
        return {
            name: {"state": m.state} | ({"reason": m.reason} if m.reason else {})
            for name, m in self.modules.items()
        }

    # Declared listeners of every module with a readable manifest: an event for a module that
    # is unavailable right now waits for it instead of getting lost.
    @cached_property
    def listeners(self) -> dict[str, tuple[str, ...]]:
        found: dict[str, list[str]] = {}
        for name, module in self.modules.items():
            for listener in module.manifest.events.listens if module.manifest else ():
                found.setdefault(listener.event, []).append(f"{name}:{listener.key}")
        return {event: tuple(keys) for event, keys in found.items()}

    # Every schedule of the modules that loaded, under the name its row in platform.schedule has.
    @cached_property
    def schedules(self) -> dict[str, tuple[str, Schedule]]:
        return {
            f"{name}.{s.action}:{s.every}{s.on or ''}{s.at or ''}": (name, s)
            for name, manifest in self.manifests.items()
            for s in manifest.schedules
        }

    def listener(self, key: str) -> Callable | None:
        name, _, handler = key.partition(":")
        module = self.modules.get(name)
        return module.listeners.get(handler) if module and module.state == "ok" else None
