from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from module_platform.connectors.registry import definitions
from module_platform.data.schema import Schema
from module_platform.data.session import Recorder, Saver, Session, Setup, Wire
from module_platform.database.pool import open_pool, transaction
from module_platform.exchange import imports
from module_platform.jobs.work import Step
from module_platform.modules.loader import load_package
from module_platform.runtime import actions
from module_platform.runtime.config import RuntimeConfig
from module_platform.runtime.outside import Closed, CoreDoor, Door
from module_platform.sdk.context import Context
from module_platform.sdk.jobs import Job
from module_platform.settings import load_settings


# One organization's loaded package set and its database: what the web and the job process share.
class Runtime:
    def __init__(self, config: RuntimeConfig, recorders: Sequence[Recorder] = ()) -> None:
        self.config = config
        self.settings = load_settings()
        self.registry = load_package(config.package)
        self.setup = Setup(
            schema=Schema(self.registry.manifests),
            listeners=self.registry.listeners,
            tunables=self.settings.data,
            system_pass=config.system_pass,
            recorders=recorders,
            files=config.files,
            movable_clock=config.clock == "movable",
            saving={
                f"{name}.{entity}": self._saver(name, function)
                for name, loaded in self.registry.modules.items()
                if loaded.state == "ok"
                for entity, function in loaded.savers.items()
            },
        )
        # what one step of each kind of long work does (jobs/work.py)
        self.steps: dict[str, Step] = {"action": actions.step, "import": imports.step}
        self.public_url = config.public_url
        self.connectors = definitions(config.connector_skills)
        self.door: Door = (
            CoreDoor(config.core_url, config.outside_token, self.settings.outside.request_seconds)
            if config.core_url and config.outside_token
            else Closed()
        )
        self.pool = open_pool(config.dsn)

    # One transaction with the pass set. PostgreSQL ends a statement or a whole transaction
    # that runs longer than allowed.
    @contextmanager
    def session(
        self, token: str, *, statement_ms: int | None = None, total_ms: int | None = None
    ) -> Iterator[Session]:
        limits = self.settings.runtime
        with transaction(
            self.pool,
            token,
            statement_timeout=str(statement_ms or limits.statement_timeout_ms),
            transaction_timeout=str(total_ms or limits.request_timeout_ms),
        ) as conn:
            yield Session(self.setup, Wire(conn, token), token)

    def _saver(self, module: str, function: Callable[..., Any]) -> Saver:
        return lambda session, record, before: function(
            self.context(session, module), record, before
        )

    def context(
        self,
        session: Session,
        module: str,
        actor: Mapping[str, Any] | None = None,
        job: Job | None = None,
    ) -> Context:
        return Context(self, session, module, actor=actor, job=job)

    def module_folder(self, module: str) -> Path | None:
        folder = Path(self.config.package) / "modules" / module
        return folder if folder.is_dir() else None

    def run_action(
        self,
        session: Session,
        module: str,
        action: str,
        record_id: str | None,
        params: Mapping[str, Any] | None,
        *,
        direct: bool = False,
        job_pass: str | None = None,
    ) -> dict[str, Any]:
        return actions.run(
            self, session, module, action, record_id, params, direct=direct, job_pass=job_pass
        )

    def close(self) -> None:
        self.pool.close()
