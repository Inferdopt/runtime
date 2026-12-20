from __future__ import annotations

import logging
from collections.abc import Mapping, Sequence
from datetime import UTC, date, datetime
from functools import cached_property
from pathlib import Path
from typing import Any, Protocol
from zoneinfo import ZoneInfo

from module_platform.data.errors import ModuleMistake
from module_platform.data.records import Records
from module_platform.data.session import Session
from module_platform.events import mail, outbox
from module_platform.files.store import FileRef
from module_platform.sdk.ai import AI
from module_platform.sdk.connectors import Connector
from module_platform.sdk.documents import Documents
from module_platform.sdk.files import Files
from module_platform.sdk.images import Images
from module_platform.sdk.jobs import Job
from module_platform.sdk.templates import Templates
from module_platform.sdk.web import Web


class Host(Protocol):
    public_url: str

    def module_folder(self, module: str) -> Path | None: ...

    def run_action(
        self,
        session: Session,
        module: str,
        action: str,
        record_id: str | None,
        params: Mapping[str, Any] | None,
    ) -> dict[str, Any]: ...


class Mail:
    def __init__(self, session: Session, module: str) -> None:
        self._session, self._module = session, module

    # `to`: an address, a person's id, "position:<name>", "everyone", or a list of these;
    # `files`: files of records this step may see (their ids, or as `ctx.documents.save`,
    # `ctx.files.save` or the record's files give them).
    # Returns how many recipients it was queued for.
    def send(
        self,
        to: str | Sequence[str],
        subject: str,
        text: str,
        html: str | None = None,
        about: Mapping[str, Any] | None = None,
        files: Sequence[FileRef] = (),
    ) -> int:
        return mail.queue(self._session, self._module, to, subject, text, html, about, files)


class Context:
    def __init__(
        self,
        host: Host,
        session: Session,
        module: str,
        *,
        actor: Mapping[str, Any] | None = None,
        job: Job | None = None,
    ) -> None:
        self._host, self._session, self._module = host, session, module
        self.person = dict(session.person) if session.person else None
        self.actor = dict(actor) if actor else None
        # long work's handle (sdk/jobs.py), in the handler of an action declared `long`
        self.job = job
        # the first long work a call of this handler started, which the person who asked follows
        self.started: dict[str, Any] | None = None
        self.mail = Mail(session, module)
        self.ai = AI(module, session.setup.schema.manifests.get(module))
        self.log = logging.getLogger(f"module.{module}")

    def records(self, entity: str) -> Records:
        schema = self._session.setup.schema
        key = entity if "." in entity else f"{self._module}.{entity}"
        if key not in schema.entities:
            raise ModuleMistake(
                f"Module `{self._module}` asks for records of `{entity}`, which does not exist. "
                "Own entities are named like in module.yaml (`offer`), another module's as "
                "`module.entity` (`customers.customer`)."
            )
        info = schema.entities[key]
        return Records(self._session, info, reader=self._module)

    def call(
        self, action: str, record_id: str | None = None, params: Mapping[str, Any] | None = None
    ) -> Any:
        module, _, name = action.rpartition(".")
        module = module or self._module
        schema = self._session.setup.schema
        if module != self._module and name not in schema.callable_actions(self._module, module):
            advice = schema.contracts.advice(self._module, f"action:{module}.{name}")
            raise ModuleMistake(f"Module `{self._module}` may not call `{action}`: {advice}.")
        done = self._host.run_action(self._session, module, name, record_id, params)
        self.started = self.started or done.get("job")
        return done.get("result", done["record"])

    def emit(self, event: str, record: Mapping[str, Any]) -> None:
        manifest = self._session.setup.schema.manifests[self._module]
        entity = event.partition(".")[0]
        if event not in manifest.events.emits or entity not in manifest.entities:
            raise ModuleMistake(
                f"Module `{self._module}` emits `{event}`, which module.yaml does not list under "
                "`events.emits` as `<entity>.<fact>`."
            )
        records = Records(
            self._session, self._session.setup.schema.entity(f"{self._module}.{entity}")
        )
        stored = records.stored(record["id"]) if record.get("id") else None
        outbox.emit(self._session, self._module, entity, event.partition(".")[2], stored or record)

    def url(self, path: str) -> str:
        return f"{self._host.public_url}/public/{self._module}/{path.lstrip('/')}"

    @cached_property
    def settings(self) -> dict[str, Any]:
        return self._session.module_settings(self._module)

    @cached_property
    def organization(self) -> dict[str, str]:
        return self._session.organization()

    @cached_property
    def documents(self) -> Documents:
        templates = Templates(self._module, self._host.module_folder(self._module), self.files)
        return Documents(self.organization, self.files, templates)

    @cached_property
    def images(self) -> Images:
        return Images(self._module, self._session.setup.schema.manifests[self._module], self.files)

    @cached_property
    def web(self) -> Web:
        return Web(self._session.setup.schema.manifests[self._module])

    def connector(self, name: str) -> Connector:
        return Connector(self._session.setup.schema.manifests[self._module], name)

    @cached_property
    def files(self) -> Files:
        return Files(self._session, self._module)

    # The organization's people (never team accounts), or the holders of one position: its name
    # in the organization, or the name a module proposes rights under that stands for it.
    def people(self, position: str | None = None) -> list[dict[str, str]]:
        return mail.people(self._session, position)

    @property
    def zone(self) -> ZoneInfo:
        return self._session.setup.zone

    def now(self) -> datetime:
        return self._session.now().astimezone(UTC)

    def today(self) -> date:
        return self._session.today()

    def system(self) -> Context:
        return Context(
            self._host,
            self._session.as_system(),
            self._module,
            actor=self.actor or self.person,
            job=self.job,
        )
