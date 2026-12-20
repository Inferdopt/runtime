from __future__ import annotations

import importlib
import inspect
import itertools
import re
import sys
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from functools import partial
from pathlib import Path
from types import ModuleType

from module_platform.manifest.loading import load_capabilities, load_manifest
from module_platform.manifest.models import Manifest
from module_platform.manifest.validate import validate
from module_platform.modules.registry import LoadedModule, Registry, Route
from module_platform.runtime import blocks
from module_platform.sdk.registering import Registration, registrations

CODE_FILES = ("actions", "handlers", "routes", "rules")
_TAKES = {
    "action": ("ctx", "record", "params"),
    "on": ("ctx", "event"),
    "on_save": ("ctx", "record", "before"),
}
_loads = itertools.count(1)


def load_package(directory: Path) -> Registry:
    capabilities = load_capabilities(directory)
    folders = sorted(p for p in (directory / "modules").iterdir() if p.is_dir())
    modules = {folder.name: _read(folder) for folder in folders}
    readable = {name: m.manifest for name, m in modules.items() if m.manifest}
    for problem in validate(readable, capabilities, code_root=directory):
        if problem.module in readable and not modules[problem.module].reason:
            reason = f"{problem.where}: {problem.message}"
            modules[problem.module] = LoadedModule(problem.module, readable[problem.module], reason)
    for name, module in modules.items():
        if not module.reason:
            modules[name] = _with_code(directory / "modules" / name, module.manifest)
    return Registry(directory.name, _without_missing_requirements(modules), capabilities)


def _read(folder: Path) -> LoadedModule:
    try:
        manifest = load_manifest(folder / "module.yaml")
    except Exception as error:
        return LoadedModule(folder.name, None, f"module.yaml: {_one_line(error)}")
    if manifest.module != folder.name:
        reason = f"module.yaml says `module: {manifest.module}`, the folder is `{folder.name}`"
        return LoadedModule(folder.name, None, reason)
    return LoadedModule(folder.name, manifest)


def _with_code(folder: Path, manifest: Manifest) -> LoadedModule:
    package = f"inferdopt_module_{next(_loads)}_{manifest.module}"
    try:
        actions, listeners, routes, savers, problems = _handlers(manifest, _import(package, folder))
    except (Exception, SystemExit) as error:
        problems = [f"import failed: {_one_line(error)}"]
    if problems:
        for loaded in [name for name in sys.modules if name.partition(".")[0] == package]:
            del sys.modules[loaded]
        return LoadedModule(manifest.module, manifest, "; ".join(problems))
    return LoadedModule(manifest.module, manifest, None, actions, listeners, routes, savers)


@contextmanager
def _no_bytecode() -> Iterator[None]:
    before, sys.dont_write_bytecode = sys.dont_write_bytecode, True
    try:
        yield
    finally:
        sys.dont_write_bytecode = before


# Each module is its own package under a name nothing else has, so `from .pricing import net`
# works and two modules (or two package sets in one process) never see each other's files.
def _import(package_name: str, folder: Path) -> dict[str, ModuleType]:
    package = ModuleType(package_name)
    package.__path__ = [str(folder)]
    sys.modules[package_name] = package
    importlib.invalidate_caches()
    with _no_bytecode():
        return {
            file: importlib.import_module(f"{package_name}.{file}")
            for file in CODE_FILES
            if (folder / f"{file}.py").is_file()
        }


def _handlers(
    manifest: Manifest, files: dict[str, ModuleType]
) -> tuple[
    dict[str, Callable], dict[str, Callable], tuple[Route, ...], dict[str, Callable], list[str]
]:
    problems: list[str] = []
    found = dict.fromkeys(
        (handler, registration)
        for module in files.values()
        for handler in vars(module).values()
        for registration in registrations(handler)
    )

    def declared(path: str, wanted: Registration) -> Callable | None:
        file, _, function = path.partition(".")
        handler = getattr(files.get(file), function, None)
        decorator = f'@{wanted.kind}("{wanted.name}")'
        if handler is None:
            problems.append(f"{path} is declared in module.yaml but {file}.py has no `{function}`")
        elif wanted not in registrations(handler):
            problems.append(f"{path} must be decorated with {decorator}")
        elif len(inspect.signature(handler).parameters) != len(_TAKES[wanted.kind]):
            problems.append(f"{path} must take ({', '.join(_TAKES[wanted.kind])})")
        return handler

    actions = {
        name: declared(spec.handler, Registration("action", name))
        for name, spec in manifest.actions.items()
        if spec.handler
    }
    listeners = {
        listener.key: declared(listener.handler, Registration("on", listener.event))
        if listener.handler
        else partial(blocks.react, listener=listener)
        for listener in manifest.events.listens
    }
    savers = {
        name: declared(entity.on_save, Registration("on_save", name))
        for name, entity in manifest.entities.items()
        if entity.on_save
    }
    wanted = {
        *(Registration("action", name) for name in actions),
        *(Registration("on", each.event) for each in manifest.events.listens if each.handler),
        *(Registration("on_save", name) for name in savers),
    }
    problems += [
        f'{handler.__name__} is decorated with @{found_as.kind}("{found_as.name}"), '
        "which module.yaml does not declare"
        for handler, found_as in found
        if found_as.kind != "route" and found_as not in wanted
    ]
    routes = tuple(
        Route(r.method, r.name, r.public, handler, _pattern(r.name))
        for handler, r in found
        if r.kind == "route"
    )
    seen = [(r.method, r.public, r.pattern.pattern) for r in routes]
    problems += [
        f"route {r.method} {r.path} is defined twice"
        for position, r in enumerate(routes)
        if (r.method, r.public, r.pattern.pattern) in seen[:position]
    ]
    problems += [
        f"route {r.method} {r.path}: `{r.handler.__name__}` must take "
        f"({', '.join(('ctx', 'request', *r.pattern.groupindex))})"
        for r in routes
        if list(inspect.signature(r.handler).parameters)[2:] != list(r.pattern.groupindex)
    ]
    return actions, listeners, routes, savers, problems


def _pattern(path: str) -> re.Pattern[str]:
    parts = re.split(r"\{([a-z][a-z0-9_]*)\}", path)
    return re.compile(
        "".join(
            f"(?P<{part}>[^/]+)" if position % 2 else re.escape(part)
            for position, part in enumerate(parts)
        )
    )


def _without_missing_requirements(modules: dict[str, LoadedModule]) -> dict[str, LoadedModule]:
    while True:
        ok = {name for name, module in modules.items() if module.state == "ok"}
        provided = {c for name in ok for c in modules[name].manifest.provides}
        missing = {
            name: reason
            for name in ok
            if (reason := _missing(modules[name].manifest, provided, ok))
        }
        if not missing:
            return modules
        modules = modules | {
            name: LoadedModule(name, modules[name].manifest, reason)
            for name, reason in missing.items()
        }


# Why a module cannot run without others, or None: what it requires or uses is not there.
def _missing(manifest: Manifest, provided: set[str], ok: set[str]) -> str | None:
    required = next((c for c in manifest.requires if c not in provided), None)
    if required:
        return f"requires {required}, which no module provides"
    used = next((m for m in manifest.uses if m not in ok), None)
    return f"uses {used}, which is not available" if used else None


def _one_line(error: BaseException) -> str:
    text = " ".join(str(error).split()) or type(error).__name__
    return f"{type(error).__name__}: {text}"[:500]
