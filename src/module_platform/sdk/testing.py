from __future__ import annotations

import base64
import io
import itertools
import json
import os
import re
from collections.abc import Callable, Iterator, Mapping
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import httpx
import psycopg
import pytest
from docx import Document
from fastapi.testclient import TestClient
from PIL import Image
from psycopg.types.json import Jsonb
from pypdf import PdfReader
from reportlab.pdfgen.canvas import Canvas

from module_platform import gateway
from module_platform.data.errors import NotAvailable
from module_platform.data.records import Records
from module_platform.data.values import to_json
from module_platform.database.provision import (
    OrgDatabase,
    clone,
    drop_database,
    handed_test_organization,
    home_dsn,
    module_test_organization,
)
from module_platform.database.sync import sync
from module_platform.events import dispatcher, mail
from module_platform.jobs import work
from module_platform.manifest.entities import entity_key
from module_platform.manifest.loading import load_modules
from module_platform.manifest.models import FieldSpec, Manifest
from module_platform.rights.passes import sign_pass
from module_platform.runtime.actions import preview as run_preview
from module_platform.runtime.app import create_app
from module_platform.runtime.config import RuntimeConfig
from module_platform.runtime.outside import CLOSED, answering
from module_platform.runtime.state import Runtime

LOCAL_ADMIN_DSN = "postgresql://postgres:local-only@127.0.0.1:5442/postgres"
PASS_SECONDS = 3600
MAILS = 1000
# the height of a line in `org.pdf`
PDF_LINE = 14
_numbers = itertools.count(1)
# what `Org.make` fills a required field with, by its type (texts get a numbered example)
EXAMPLES: dict[str, Any] = {
    "int": 1, "decimal": 1, "money": 1, "percent": 1, "bool": False,
    "email": "beispiel@example.test", "phone": "+49 30 1234567", "url": "https://example.test",
    "color": "#1f5fbf",
    "date": date(2026, 11, 23), "datetime": datetime(2026, 11, 23, 9, tzinfo=UTC),
}  # fmt: skip


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption(
        "--modules-root",
        help="the directory that holds modules/ and capabilities/ "
        "(default: found from the test file, <root>/modules/<module>/tests/...)",
    )
    parser.addoption(
        "--positions",
        default="{}",
        help="the organization's names for the positions of catalog modules, as JSON "
        '({"Geschäftsführung": "Disponent"}): a person in a position also holds every name '
        "that stands for it, as in the organization",
    )


def pytest_configure(config: pytest.Config) -> None:
    # every module has a tests/ folder; importlib mode lets their files share names
    config.option.importmode = "importlib"


class Person:
    def __init__(self, org: Org, person_id: str | None, token: str) -> None:
        self._org, self.id, self.token = org, person_id, token

    def records(self, entity: str) -> Any:
        return _Records(self._org, self.token, entity)

    # Records as an admin's data move writes them (`X-Move`): read-only fields as given, events
    # marked `moved`.
    def moved(self, entity: str) -> Any:
        return _Records(self._org, self.token, entity, moving=True)

    # What the dialog of an action with `preview` shows first: its preview action's answer, with
    # what is typed so far for the params it reads.
    def preview(
        self, name: str, record_id: str | None = None, params: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        runtime = self._org.runtime
        module, _, action = name.rpartition(".")

        def step() -> dict[str, Any]:
            with runtime.session(self.token) as session:
                return run_preview(
                    runtime, session, module or self._org.module, action, record_id, params
                )

        return answering(runtime, self.token, step)

    def action(
        self, name: str, record_id: str | None = None, params: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        runtime = self._org.runtime
        module, _, action = name.rpartition(".")

        def step() -> dict[str, Any]:
            with runtime.session(self.token) as session:
                return runtime.run_action(
                    session,
                    module or self._org.module,
                    action,
                    record_id,
                    params,
                    direct=True,
                    job_pass=self.token,
                )

        return answering(runtime, self.token, step)

    def get(self, path: str, **options: Any) -> httpx.Response:
        return self._org.request("GET", "/api/m", path, self.token, **options)

    # What the shell is told for this person (`GET /api/meta`): their navigation, screens, rights.
    def meta(self) -> dict[str, Any]:
        return self._org.client.get("/api/meta", headers={"X-Pass": self.token}).json()

    # The files on a record this person sees, newest first (`{"id", "name", "mime", …}`), and one
    # file's content: what a module's code kept with `ctx.documents` or `ctx.files`.
    def files(self, record: Any) -> list[dict[str, Any]]:
        about = f"{record.entity}:{record['id']}"
        signed = {"X-Pass": self.token}
        return self._org.client.get(
            "/api/documents", params={"about": about}, headers=signed
        ).json()

    def download(self, file_id: str) -> bytes:
        answer = self._org.client.get(f"/api/files/{file_id}", headers={"X-Pass": self.token})
        if answer.status_code != 200:
            raise AssertionError(f"the file answered {answer.status_code}: {answer.text}")
        return answer.content

    # The words of a kept file as a person reads them: every page of a PDF, a text file as it is.
    def text(self, file_id: str) -> str:
        content = self.download(file_id)
        if not content.startswith(b"%PDF"):
            return content.decode("utf-8-sig")
        return "\n".join(page.extract_text() for page in PdfReader(io.BytesIO(content)).pages)

    # Uploads a file as this person, attached to `about` (a record) when given: `{"id", "name", …}`.
    def upload(self, name: str, content: bytes, about: Any = None) -> dict[str, Any]:
        form = {"about": json.dumps([{"entity": about.entity, "id": about["id"]}])} if about else {}
        answer = self._org.client.post(
            "/api/files", files={"file": (name, content)}, data=form, headers={"X-Pass": self.token}
        )
        if answer.status_code != 201:
            raise AssertionError(f"the upload answered {answer.status_code}: {answer.text}")
        return answer.json()

    def post(self, path: str, json: Any = None, **options: Any) -> httpx.Response:
        return self._org.request("POST", "/api/m", path, self.token, json=json, **options)


# `person.records("offer").create({...})`: each call is one request of that person.
class _Records:
    def __init__(self, org: Org, token: str, entity: str, moving: bool = False) -> None:
        self._org, self._token, self._moving = org, token, moving
        self._key = entity if "." in entity else f"{org.module}.{entity}"

    def __getattr__(self, method: str) -> Callable[..., Any]:
        def call(*arguments: Any, **named: Any) -> Any:
            with self._org.runtime.session(self._token) as session:
                info = session.setup.schema.entity(self._key)
                records = Records(session, info, moving=self._moving)
                return getattr(records, method)(*arguments, **named)

        return call


class Org:
    def __init__(
        self,
        database: OrgDatabase,
        module: str,
        package: Path,
        files: Path,
        stands_for: Mapping[str, str] | None = None,
    ) -> None:
        self.database, self.module = database, module
        self._stands_for = dict(stands_for or {})
        self._owner = psycopg.connect(database.owner_dsn, autocommit=True)
        config = RuntimeConfig(
            organization=database.slug,
            organization_name="Testfirma",
            dsn=database.runtime_dsn,
            package=package,
            slot="a",
            slot_role="live",
            public_url="http://testserver",
            system_pass=self._sign(system=True),
            files=files,
        )
        self.client = TestClient(create_app(config), follow_redirects=False)
        self.runtime: Runtime = self.client.app.state.runtime
        self._model: tuple[httpx.BaseTransport | None, dict[str, str | None]] | None = None
        # what the stand-in gateway answers, by its path (`model`, `pictures`)
        self._gateway: dict[str, Callable[[httpx.Request], httpx.Response]] = {}
        self.door = _Door()
        self.runtime.door = self.door

    def _sign(self, **claims: Any) -> str:
        return sign_pass(
            self.database.secret, org=self.database.slug, ttl_seconds=PASS_SECONDS, **claims
        )

    # `connectors`: the connectors the person may use and whose records they see (docs/OUTSIDE.md,
    # "Who sees what"); by default every one the loaded modules declare, `[]` for none.
    def person(
        self,
        positions: tuple[str, ...] | list[str] = (),
        name: str = "Person",
        connectors: tuple[str, ...] | list[str] | None = None,
        email: str | None = None,
    ) -> Person:
        found = self._person(name, list(positions), admin=False, email=email)
        declared = {
            name
            for manifest in self.runtime.registry.manifests.values()
            for name in manifest.connectors
        }
        self._owner.execute(
            "insert into platform.connector_person (connector, person_id) "
            "select unnest(%s::text[]), %s",
            (sorted(declared if connectors is None else set(connectors)), found.id),
        )
        return found

    def admin(self, name: str = "Admin") -> Person:
        return self._person(name, [], admin=True)

    # Acts without a person, like a public route after `ctx.system()` or the job process.
    def system(self) -> Person:
        return Person(self, None, self.runtime.config.system_pass)

    def _person(
        self, name: str, positions: list[str], *, admin: bool, email: str | None = None
    ) -> Person:
        email = email or f"{re.sub(r'[^a-z0-9]+', '.', name.lower())}.{next(_numbers)}@example.test"
        (person_id,) = self._owner.execute(
            "insert into platform.person (name, email, admin) values (%s, %s, %s) "
            "returning id::text",
            (name, email, admin),
        ).fetchone()
        known = self._owner.execute(
            "insert into platform.person_position (person_id, position_id) "
            "select %s, id from platform.position where name = any(%s) returning position_id",
            (person_id, positions),
        ).fetchall()
        if len(known) != len(set(positions)):
            raise LookupError(
                f"Not every position of {positions} exists: positions come from the `rights` "
                "sections of the loaded modules."
            )
        held = {position.casefold() for position in positions}
        named = [name for name, target in self._stands_for.items() if target.casefold() in held]
        self._owner.execute(
            "insert into platform.person_position (person_id, position_id) "
            "select %s, id from platform.position where name = any(%s) on conflict do nothing",
            (person_id, named),
        )
        return Person(self, person_id, self._sign(person=person_id, admin=admin))

    def request(
        self, method: str, prefix: str, path: str, token: str | None = None, **options: Any
    ) -> httpx.Response:
        headers = {"X-Pass": token} if token else {}
        address = f"{prefix}/{self.module}/{path.lstrip('/')}"
        return self.client.request(method, address, headers=headers, **options)

    def get(self, path: str, **options: Any) -> httpx.Response:
        return self.request("GET", "/public", path, **options)

    def post(self, path: str, json: Any = None, **options: Any) -> httpx.Response:
        return self.request("POST", "/public", path, json=json, **options)

    # A record of any entity, made by the system, with the values given and every other
    # required field filled with a plain example (a required reference gets a record of its
    # own): what a test sets up before the step it is about. `org.make("customers.customer")`.
    def make(self, entity: str, **values: Any) -> dict[str, Any]:
        key = entity if "." in entity else f"{self.module}.{entity}"
        with self.runtime.session(self.runtime.config.system_pass) as session:
            info = session.setup.schema.entity(key)
            given = dict(values)
            for name, spec in info.fields.items():
                if name in given or not spec.required or spec.default is not None or spec.auto:
                    continue
                given[name] = self._example(info.module, spec)
            parent = info.spec.parent
            if parent and parent not in given:
                given[parent] = self.make(f"{info.module}.{parent}")["id"]
        return self.system().records(key).create(given)

    def _example(self, module: str, spec: FieldSpec) -> Any:
        if spec.type == "ref":
            return self.make(entity_key(module, spec.to or ""))["id"]
        if spec.type == "person":
            return self.person(name=f"Beispiel {next(_numbers)}").id
        if spec.type == "choice":
            return spec.options[0].value
        return EXAMPLES.get(spec.type, f"Beispiel {next(_numbers)}")

    # Runs what the job process would run now: due schedules, event handlers, mail, the steps of
    # long work.
    def deliver_events(self) -> None:
        while dispatcher.work(self.runtime):
            pass
        with self.runtime.session(self.runtime.config.system_pass) as session:
            failed = session.execute(
                "select listener, last_error from platform.delivery where last_error is not null "
                "union all select 'job ' || module || '.' || name, error from platform.job "
                "where error is not null"
            ).fetchall()
        if failed:
            raise AssertionError(
                "; ".join(f"{row['listener']} failed: {row['last_error']}" for row in failed)
            )

    # Long work that was started, newest first, as jobs/work.py shows it to people.
    def jobs(self) -> list[dict[str, Any]]:
        with self.runtime.session(self.runtime.config.system_pass) as session:
            return work.listed(session, limit=MAILS)

    # A photo as a phone sends it (JPEG), to upload in a test.
    @staticmethod
    def photo(width: int = 64, height: int = 48) -> bytes:
        written = io.BytesIO()
        Image.new("RGB", (width, height), (90, 120, 160)).save(written, "JPEG")
        return written.getvalue()

    # A PDF of one page that prints `text` line by line, to upload in a test.
    @staticmethod
    def pdf(text: str) -> bytes:
        written = io.BytesIO()
        page = Canvas(written)
        for row, line in enumerate(text.splitlines()):
            page.drawString(72, 720 - PDF_LINE * row, line)
        page.save()
        return written.getvalue()

    # The Word templates filled in this test, as `{"name", "docx", "text"}`: `text` is every word in
    # them, one piece per line, to look for what a document says.
    def documents(self) -> list[dict[str, Any]]:
        return self.door.documents

    def mails(self) -> list[dict[str, Any]]:
        with self.runtime.session(self.runtime.config.system_pass) as session:
            return mail.mails(session, MAILS)

    # What an admin would set: `org.settings("leave", days_per_year=30)`, and with the scope
    # `organization` the company's profile (`org.settings("organization", name="Muster GmbH")`).
    def settings(self, scope: str, **values: Any) -> None:
        for key, value in values.items():
            self._owner.execute(
                "insert into platform.setting (scope, key, value) values (%s, %s, %s) "
                "on conflict (scope, key) do update set value = excluded.value",
                (scope, key, Jsonb(to_json(value))),
            )

    # Stands in for the language model behind `ctx.ai.ask`: `answer` is the answer to every
    # question, or a function of the question's task and data that returns it. Returns the list
    # the questions are added to, as {"task", "data"}.
    def model(
        self, answer: Mapping[str, Any] | Callable[[str, str], Mapping[str, Any]]
    ) -> list[dict[str, Any]]:
        asked: list[dict[str, Any]] = []

        def reply(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content)
            task, _, data = body["messages"][-1]["content"].partition("\n\nData:\n")
            asked.append({"task": task, "data": data, "max_tokens": body["max_tokens"]})
            given = answer(task, data) if callable(answer) else answer
            content = [{"type": "text", "text": json.dumps(to_json(given))}]
            usage = {"input_tokens": len(request.content) // 4, "output_tokens": 50}
            return httpx.Response(200, json={"content": content, "usage": usage})

        self._answering("/v1/messages", reply)
        return asked

    # Stands in for the image model behind `ctx.images.generate`: every picture is a plain PNG,
    # `width` by `height` pixels. Returns the list the descriptions land in, {"prompt", "aspect"}.
    def pictures(self, width: int = 64, height: int = 64) -> list[dict[str, Any]]:
        asked: list[dict[str, Any]] = []

        def reply(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content)
            asked.append({"prompt": body["prompt"], "aspect": body["aspect_ratio"]})
            written = io.BytesIO()
            Image.new("RGB", (width, height), (40, 70, 120)).save(written, "PNG")
            drawn = base64.b64encode(written.getvalue()).decode("ascii")
            usage = {"input_tokens": len(body["prompt"]) // 4, "output_tokens": 1120}
            return httpx.Response(200, json={"data": [{"b64_json": drawn}], "usage": usage})

        self._answering("/v1/images/generations", reply)
        return asked

    def _answering(self, path: str, reply: Callable[[httpx.Request], httpx.Response]) -> None:
        if self._model is None:
            names = (gateway.URL_VARIABLE, gateway.KEY_VARIABLE, gateway.KEY_FILE_VARIABLE)
            self._model = (gateway.transport, {name: os.environ.get(name) for name in names})
        os.environ.update({gateway.URL_VARIABLE: "http://model.test", gateway.KEY_VARIABLE: "-"})
        os.environ.pop(gateway.KEY_FILE_VARIABLE, None)
        self._gateway[path] = reply
        known = self._gateway
        gateway.transport = httpx.MockTransport(
            lambda request: (
                known[request.url.path](request)
                if request.url.path in known
                else httpx.Response(404, text=f"no stand-in for {request.url.path}")
            )
        )

    # Stands in for the public web behind `ctx.web`: `search(query, news=, recency=, limit=)`
    # answers searches with [{title, url, snippet, published}], `pages` maps an address to the
    # page ({url, title, text, links, ...}, or just its text), `data` an address to its JSON and
    # `images` an address to a picture's bytes (its type read from them).
    # Returns the list the calls land in, each {"kind", ...what was asked}.
    def web(
        self,
        search: Callable[..., list[dict[str, Any]]] | None = None,
        pages: Mapping[str, Any] | None = None,
        data: Mapping[str, Any] | None = None,
        images: Mapping[str, bytes] | None = None,
    ) -> list[dict[str, Any]]:
        if search:
            self.door.answers["web.search"] = lambda asked: search(
                asked["query"], news=asked["news"], recency=asked["recency"], limit=asked["limit"]
            )
        self.door.answers["web.read"] = lambda asked: _page(pages or {}, asked["url"])
        self.door.answers["web.json"] = lambda asked: _known(data or {}, asked["url"])
        self.door.answers["web.image"] = lambda asked: _picture(images or {}, asked["url"])
        return self.door.calls

    # Stands in for an outside system behind `ctx.connector(name)`: `answers` maps each action
    # to its data, or is a function of (action, arguments). Returns the list of calls.
    def connector(
        self, name: str, answers: Mapping[str, Any] | Callable[[str, dict[str, Any]], Any]
    ) -> list[dict[str, Any]]:
        self.door.connectors[name] = answers
        self.door.answers["connector"] = self.door.connect
        return self.door.calls

    # Stands in for the documents service behind `ctx.files.read`: `answer` is the reading's
    # `data` for every file, or a function of (file name, task) that returns it; `doubts` are
    # added to every reading. Returns the list of calls.
    def reading(
        self,
        answer: Mapping[str, Any] | Callable[[str, str], Mapping[str, Any]],
        doubts: list[dict[str, Any]] | None = None,
    ) -> list[dict[str, Any]]:
        def read(asked: dict[str, Any]) -> dict[str, Any]:
            given = answer(asked["name"], asked["task"]) if callable(answer) else answer
            told = doubts or []
            return {"data": to_json(dict(given)), "doubts": told, "needs_review": bool(told),
                    "cost_usd": 0.002, "model": "test"}  # fmt: skip

        self.door.answers["file.read"] = read
        return self.door.calls

    def close(self) -> None:
        if self._model is not None:
            gateway.transport = self._model[0]
            for name, value in self._model[1].items():
                if value is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = value
        self.client.close()
        self.runtime.close()
        self._owner.close()


# Core's door in a module's tests: what `org.web`, `org.connector` and `org.reading` set up
# answers; anything else is refused as in a runtime without core, and mail is kept.
class _Door:
    def __init__(self) -> None:
        self.answers: dict[str, Callable[[dict[str, Any]], Any]] = {}
        self.connectors: dict[str, Any] = {}
        self.calls: list[dict[str, Any]] = []
        self.documents: list[dict[str, Any]] = []
        self.mailboxes = True

    def call(self, kind: str, body: Mapping[str, Any]) -> Any:
        if kind == "mail":
            return {"sent": True, "sender": "local"}
        # every person has a mailbox linked unless a test says otherwise (`org.door.mailboxes`)
        if kind == "mailbox":
            return {"linked": self.mailboxes, "toolkit": "test"}
        # a filled Word template is kept for the test to read; its PDF is a page that says its name
        if kind == "document.pdf":
            filled = base64.b64decode(body["docx"])
            text = "\n".join(Document(io.BytesIO(filled)).element.itertext())
            self.documents.append({"name": body["name"], "docx": filled, "text": text})
            return {"pdf": base64.b64encode(Org.pdf(str(body["name"]))).decode()}
        # an e-invoice is kept with what the module stated; its PDF is a page that says its name
        if kind == "document.e_invoice":
            self.documents.append({"name": body["name"], "invoice": body["invoice"]})
            return {"pdf": base64.b64encode(Org.pdf(str(body["name"]))).decode()}
        asked = {key: value for key, value in body.items() if key != "content"}
        self.calls.append({"kind": kind, **asked})
        if kind not in self.answers:
            raise NotAvailable(CLOSED[kind])
        return to_json(self.answers[kind](asked))

    def connect(self, asked: dict[str, Any]) -> Any:
        given = self.connectors.get(asked["connector"])
        if given is None:
            raise NotAvailable(f"{asked['connector']} ist nicht verbunden.")
        if callable(given):
            return given(asked["action"], asked["arguments"])
        if asked["action"] not in given:
            raise LookupError(f"org.connector({asked['connector']!r}) has no answer for "
                              f"{asked['action']}.")  # fmt: skip
        return given[asked["action"]]


def _page(pages: Mapping[str, Any], url: str) -> dict[str, Any]:
    page = _known(pages, url)
    if isinstance(page, str):
        return {"url": url, "title": None, "description": None, "text": page, "links": [],
                "published": None}  # fmt: skip
    return {"url": url, "title": None, "description": None, "links": [], "published": None,
            **page}  # fmt: skip


def _picture(images: Mapping[str, bytes], url: str) -> dict[str, Any]:
    picture = _known(images, url)
    with Image.open(io.BytesIO(picture)) as opened:
        mime = opened.get_format_mimetype()
    return {"url": url, "mime": mime, "data": base64.b64encode(picture).decode("ascii")}


def _known(found: Mapping[str, Any], url: str) -> Any:
    if url not in found:
        raise NotAvailable(f"Die Seite {url} ließ sich nicht lesen.")
    return found[url]


def _closure(manifests: dict[str, Manifest], module: str) -> dict[str, Manifest]:
    providers = {c: name for name, manifest in manifests.items() for c in manifest.provides}
    needed, todo = {}, [module]
    while todo:
        name = todo.pop()
        if name in needed:
            continue
        if name not in manifests:
            raise LookupError(f"There is no module `{name}` under --modules-root.")
        needed[name] = manifests[name]
        missing = [c for c in manifests[name].requires if c not in providers]
        if missing:
            raise LookupError(f"No module under --modules-root provides {missing[0]}.")
        todo += [*(providers[c] for c in manifests[name].requires), *manifests[name].uses]
    return needed


# The organization the tests take their databases from: the one core made for this run (it hands
# over only its owner's and runtime's addresses, never the admin's), or, on a developer's machine,
# one made here with the admin's address and dropped at the end.
@pytest.fixture(scope="session")
def _organization() -> Iterator[OrgDatabase]:
    handed = handed_test_organization(os.environ)
    if handed:
        yield handed
        return
    with module_test_organization(
        os.environ.get("MODULE_PLATFORM_ADMIN_DSN", LOCAL_ADMIN_DSN)
    ) as made:
        yield made


# One synced template database per module under test; each test works on a copy of it. The
# organization's owner makes and drops them, connected to its home database.
@pytest.fixture(scope="session")
def _templates(
    _organization: OrgDatabase, tmp_path_factory: pytest.TempPathFactory
) -> Callable[[Path, str], tuple[OrgDatabase, Path]]:
    made: dict[tuple[Path, str], tuple[OrgDatabase, Path]] = {}

    def template(root: Path, module: str) -> tuple[OrgDatabase, Path]:
        if (root, module) not in made:
            needed = _closure(load_modules(root), module)
            package = tmp_path_factory.mktemp(f"package_{module}")
            (package / "modules").mkdir()
            for name in needed:
                (package / "modules" / name).symlink_to(root / "modules" / name)
            if (root / "capabilities").is_dir():
                (package / "capabilities").symlink_to(root / "capabilities")
            database = clone(
                home_dsn(_organization), _organization, f"{_organization.slug}_{module}"
            )
            with psycopg.connect(database.owner_dsn, autocommit=True) as owner:
                sync(owner, needed)
            made[root, module] = database, package
        return made[root, module]

    return template


@pytest.fixture
def org(
    request: pytest.FixtureRequest,
    _organization: OrgDatabase,
    _templates: Callable[[Path, str], tuple[OrgDatabase, Path]],
    tmp_path: Path,
) -> Iterator[Org]:
    path = request.path.resolve()
    named = request.config.getoption("--modules-root")
    folders = [parent for parent in path.parents if parent.parent.name == "modules"]
    if not folders:
        raise LookupError(f"{path} is not inside <root>/modules/<module>/tests/.")
    root = Path(named).resolve() if named else folders[0].parent.parent
    template, package = _templates(root, folders[0].name)
    database = clone(home_dsn(_organization), template, f"{_organization.slug}_{next(_numbers)}")
    stands_for = json.loads(request.config.getoption("--positions"))
    fresh = Org(database, folders[0].name, package, tmp_path / "files", stands_for)
    yield fresh
    fresh.close()
    drop_database(home_dsn(_organization), fresh.database.database)
