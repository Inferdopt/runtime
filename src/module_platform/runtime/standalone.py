from __future__ import annotations

import ipaddress
import logging
import os
import socket
import subprocess
import sys
import threading
import time
from collections.abc import AsyncIterator, Iterator, Mapping
from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import urlsplit

import httpx
import uvicorn
import yaml
from psycopg.conninfo import make_conninfo
from starlette.applications import Starlette
from starlette.background import BackgroundTask
from starlette.middleware import Middleware
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, RedirectResponse, Response, StreamingResponse
from starlette.routing import Route

from module_platform.database.provision import OrgDatabase, at_home
from module_platform.environment import clean_environment
from module_platform.gateway import KEY_VARIABLE, URL_VARIABLE
from module_platform.rights.passes import sign_pass
from module_platform.runtime import gate, shell
from module_platform.settings import StandaloneSettings, load_settings
from module_platform.spec.models import Document, Wanted

# An installation that stands alone: this process beside one PostgreSQL, and no control plane. It
# makes the organization's database when there is none, applies the spec from its file as the gate
# does (runtime/gate.py), starts the runtime's web and job process and stands in front of them where
# core stands in the cloud: it serves the shell, says who asks and signs their pass. Nothing it
# does calls anything of ours.
log = logging.getLogger("standalone")
REQUIRED = (
    "RUNTIME_SPEC",
    "RUNTIME_ADMIN_DSN",
    "RUNTIME_PACKAGE",
    "RUNTIME_SHELL",
    "RUNTIME_FILES",
    "RUNTIME_PORT",
    "RUNTIME_SIGN_IN",
)
PROTECTED_BY_ME = "RUNTIME_I_PROTECT_THIS_ADDRESS_MYSELF"
NO_SIGN_IN_YET = (
    "RUNTIME_SIGN_IN={}: this version signs nobody in itself. The one mode is `none`, with "
    "RUNTIME_ACTS_AS naming by e-mail the person of the spec everybody acts as."
)
NOBODY_NAMED = "RUNTIME_ACTS_AS names {}: the spec has no active person with that e-mail."
OPEN_TO_OTHERS = (
    "Without sign-in the runtime listens on this machine only, and RUNTIME_HOST is {}. To open it "
    f"to others without sign-in, protect the address yourself and say so: {PROTECTED_BY_ME}=yes."
)
EVERYONE = "No sign-in: everyone who reaches %s:%s acts as %s <%s>."
NOBODY = "Hier ist niemand angemeldet."
NO_APP = "Diese App gibt es hier nicht."
PROCESSES = ("web", "worker")
# as core's router: headers of one connection, and what only this process may say
HOP_BY_HOP = frozenset(
    {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers",
     "transfer-encoding", "upgrade"}
)  # fmt: skip
NEVER_FORWARDED = HOP_BY_HOP | {"host", "authorization", "x-pass", "x-job-pass", "x-view-as"}
# work that goes on in the job process after the request runs as the person, with a longer pass
LONG_WORK = ("actions/", "imports/")
METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
KEY, REFERENCE = "_key", "$"


@dataclass(frozen=True)
class Asking:
    person: str
    name: str
    admin: bool
    session: str


# Who a request acts as; None: nobody this installation knows. The seam for a sign-in of the
# gate's own (the platform's launch, OIDC: open-source plan, phases 4 and 6).
class SignIn(Protocol):
    name: str

    def asking(self, request: Request, wanted: Wanted) -> Asking | None: ...


# RUNTIME_SIGN_IN=none: every request acts as the one person RUNTIME_ACTS_AS names, as the spec
# has them now.
@dataclass(frozen=True)
class OnePerson:
    email: str
    name: str = "none"

    def asking(self, request: Request | None, wanted: Wanted) -> Asking | None:
        found = next((p for p in wanted.people if p.email == self.email and p.active), None)
        return found and Asking(str(found.id), found.name, found.admin, self.name)


@dataclass(frozen=True)
class Told:
    spec: Path
    admin_dsn: str
    package: Path
    shell: Path
    files: Path
    host: str
    port: int
    sign_in: SignIn
    example_rows: Path | None
    model: dict[str, str]

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ) -> Told:
        missing = [name for name in REQUIRED if not env.get(name)]
        if missing:
            raise SystemExit(f"The runtime needs these environment variables: {', '.join(missing)}")
        host = env.get("RUNTIME_HOST", "127.0.0.1")
        if env["RUNTIME_SIGN_IN"] != OnePerson.name or not env.get("RUNTIME_ACTS_AS"):
            raise SystemExit(NO_SIGN_IN_YET.format(env["RUNTIME_SIGN_IN"]))
        if not _loopback(host) and env.get(PROTECTED_BY_ME) != "yes":
            raise SystemExit(OPEN_TO_OTHERS.format(host))
        rows = env.get("RUNTIME_EXAMPLE_ROWS")
        return cls(
            spec=Path(env["RUNTIME_SPEC"]),
            admin_dsn=env["RUNTIME_ADMIN_DSN"],
            package=Path(env["RUNTIME_PACKAGE"]),
            shell=Path(env["RUNTIME_SHELL"]),
            files=Path(env["RUNTIME_FILES"]),
            host=host,
            port=int(env["RUNTIME_PORT"]),
            sign_in=OnePerson(env["RUNTIME_ACTS_AS"]),
            example_rows=Path(rows) if rows else None,
            # the installation's own model access; without it the AI steps say they are off
            model={name: env[name] for name in (URL_VARIABLE, KEY_VARIABLE) if env.get(name)},
        )


def _loopback(host: str) -> bool:
    try:
        return host == "localhost" or ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    # one line per request it passes on is the web process's to write
    logging.getLogger("httpx").setLevel(logging.WARNING)
    told = Told.from_env()
    document = gate.read(told.spec)
    who = told.sign_in.asking(None, document.spec)
    if who is None:
        raise SystemExit(NOBODY_NAMED.format(os.environ["RUNTIME_ACTS_AS"]))
    log.warning(EVERYONE, told.host, told.port, who.name, os.environ["RUNTIME_ACTS_AS"])
    settings = load_settings().runtime.standalone
    org, new = at_home(told.admin_dsn, document.metadata.name)
    gate.settle(document, org.owner_dsn, told.package)
    with running(told, org, document, settings) as (upstream, alive):
        front = Front(told, org, document, upstream)
        if new and told.example_rows:
            front.give(yaml.safe_load(told.example_rows.read_text(encoding="utf-8")), who)
        server = uvicorn.Server(uvicorn.Config(front.app(), host=told.host, port=told.port))
        threading.Thread(target=front.follow, daemon=True).start()
        threading.Thread(target=_ends_with, args=(server, alive), daemon=True).start()
        server.run()


# The runtime's two processes, as core starts them for a slot (core/slots.py), on a port of this
# machine nobody else reaches; yields the web process's address once it answers, and whether
# both still run.
@contextmanager
def running(
    told: Told, org: OrgDatabase, document: Document, settings: StandaloneSettings
) -> Iterator[tuple[str, Any]]:
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen(socket.SOMAXCONN)
    listener.set_inheritable(True)
    port = listener.getsockname()[1]
    slug = org.slug
    environment = (
        clean_environment()
        | told.model
        | {
            "RUNTIME_ORGANIZATION": slug,
            "RUNTIME_ORGANIZATION_NAME": document.spec.display_name,
            "RUNTIME_DSN": make_conninfo(org.runtime_dsn),
            "RUNTIME_PACKAGE": str(told.package),
            "RUNTIME_FILES": str(told.files),
            "RUNTIME_SLOT": "own",
            "RUNTIME_SLOT_ROLE": "live",
            "RUNTIME_PUBLIC_URL": document.spec.public_url,
            "RUNTIME_SYSTEM_PASS": sign_pass(
                org.secret, org=slug, system=True, ttl_seconds=settings.system_pass_days * 86400
            ),
            "RUNTIME_PORT": str(port),
            "PYTHONDONTWRITEBYTECODE": "1",
        }
    )
    started = {
        name: subprocess.Popen(
            [sys.executable, "-m", f"module_platform.runtime.{name}"],
            env=environment | ({"RUNTIME_SOCKET": str(listener.fileno())} if name == "web" else {}),
            pass_fds=[listener.fileno()] if name == "web" else [],
        )
        for name in PROCESSES
    }

    def alive() -> bool:
        return all(process.poll() is None for process in started.values())

    upstream = f"http://127.0.0.1:{port}"
    try:
        listener.close()
        _answers(upstream, alive, settings.start_seconds)
        yield upstream, alive
    finally:
        for process in started.values():
            process.terminate()
        for process in started.values():
            try:
                process.wait(settings.stop_seconds)
            except subprocess.TimeoutExpired:
                process.kill()


def _answers(upstream: str, alive: Any, seconds: float) -> None:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline and alive():
        try:
            if httpx.get(f"{upstream}/healthz", params={"ready": "true"}).is_success:
                return
        except httpx.TransportError:
            pass
        time.sleep(0.2)
    raise SystemExit("The runtime's web process did not come up; its lines above say why.")


# The installation ends when one of its processes does: whatever restarts it starts all of it.
def _ends_with(server: uvicorn.Server, alive: Any) -> None:
    while alive():
        time.sleep(1)
    log.error("a process of the runtime ended; the installation stops")
    server.should_exit = True


class Front:
    def __init__(self, told: Told, org: OrgDatabase, document: Document, upstream: str) -> None:
        self.told, self.org, self.document = told, org, document
        self.settings = load_settings().runtime.standalone
        self.upstream = upstream
        self.client: httpx.AsyncClient | None = None

    def app(self) -> Starlette:
        compress = load_settings().runtime.compress
        org = "/o/{org}"
        return Starlette(
            routes=[
                Route("/healthz", self.health),
                Route("/", self.start),
                Route(org + "/app/{app}/launch", self.launch, methods=["POST"]),
                Route(org + "/links", self.links, methods=["POST"]),
                Route(org + "/{kind:str}/{path:path}", self.forward, methods=METHODS),
                Route("/{path:path}", self.page, methods=["GET", "HEAD"]),
            ],
            middleware=[
                # a page of another site cannot reach the installation under a name of its own
                Middleware(TrustedHostMiddleware, allowed_hosts=self._names()),
                Middleware(
                    GZipMiddleware,
                    minimum_size=compress.minimum_bytes,
                    compresslevel=compress.level,
                ),
            ],
            lifespan=self._open,
        )

    def _names(self) -> list[str]:
        named = urlsplit(self.document.spec.public_url).hostname or ""
        return sorted({named, "localhost", "127.0.0.1"})

    @asynccontextmanager
    async def _open(self, app: Starlette) -> AsyncIterator[None]:
        seconds = self.settings.forward_seconds
        async with httpx.AsyncClient(base_url=self.upstream, timeout=seconds) as self.client:
            yield

    # Applies the spec whenever its file has a new generation; who asks follows it at once.
    def follow(self) -> None:
        def applied(document: Document) -> None:
            self.document = document

        gate.follow(
            lambda: gate.read(self.told.spec),
            self.org.owner_dsn,
            self.told.package,
            applied=self.document.metadata.generation,
            done=applied,
        )

    def _asking(self, request: Request) -> Asking | None:
        if request.path_params.get("org") != self.org.slug:
            return None
        return self.told.sign_in.asking(request, self.document.spec)

    def _pass(self, who: Asking, seconds: int) -> str:
        return sign_pass(
            self.org.secret,
            org=self.org.slug,
            person=who.person,
            admin=who.admin,
            session=who.session,
            ttl_seconds=seconds,
        )

    async def health(self, request: Request) -> Response:
        answer = await self.client.get("/healthz", params={"ready": "true"})
        return Response(answer.content, answer.status_code, media_type="application/json")

    # One installation, its apps: the address alone opens the first the spec has released.
    async def start(self, request: Request) -> Response:
        released = next((app for app in self.document.spec.apps if app.released), None)
        if released is None:
            return _told(404, "not_found", NO_APP)
        return RedirectResponse(f"/o/{self.org.slug}/app/{released.id}", 303)

    # What core's launch answers the shell (docs/JOIN.md, "Launch"), for whoever the sign-in names.
    async def launch(self, request: Request) -> Response:
        who = self._asking(request)
        if who is None:
            return _told(401, "unauthenticated", NOBODY)
        wanted = self.document.spec
        app = next((a for a in wanted.apps if str(a.id) == request.path_params["app"]), None)
        if app is None or not app.released:
            return _told(404, "not_found", NO_APP)
        expires = datetime.now(UTC) + timedelta(hours=self.settings.session_hours)
        return JSONResponse(
            {
                "session": who.session,
                "expires_at": expires.isoformat(timespec="seconds"),
                "organization": {"slug": self.org.slug, "name": wanted.display_name},
                "person": {"id": who.person, "name": who.name},
                "app": {
                    "id": str(app.id),
                    "name": app.name,
                    "modules": list(app.modules),
                    "uses": list(app.uses),
                },
                "draft": None,
            }
        )

    # Core signs a link per download (core/links.py) so a plain address carries who asks. Here
    # the sign-in says that for every request, so the address itself is the link.
    async def links(self, request: Request) -> Response:
        if self._asking(request) is None:
            return _told(401, "unauthenticated", NOBODY)
        paths = (await request.json()).get("paths") or []
        expires = datetime.now(UTC) + timedelta(hours=self.settings.session_hours)
        return JSONResponse(
            {
                "links": {path: f"/o/{self.org.slug}{path}" for path in paths},
                "expires_at": expires.isoformat(timespec="seconds"),
            }
        )

    async def forward(self, request: Request) -> Response:
        kind, path = request.path_params["kind"], request.path_params["path"]
        if kind not in ("api", "public"):
            return await self.page(request)
        if request.path_params["org"] != self.org.slug:
            return _told(404, "not_found", NO_APP)
        named = {n.strip().lower() for n in request.headers.get("connection", "").split(",") if n}
        headers = [
            (name, value)
            for name, value in request.headers.items()
            if name not in NEVER_FORWARDED and name not in named
        ]
        if "accept-encoding" not in request.headers:
            # else the client of this process asks the runtime for a packed answer in its own name
            headers.append(("accept-encoding", "identity"))
        if kind == "api":
            who = self._asking(request)
            if who is None:
                return _told(401, "unauthenticated", NOBODY)
            headers.append(("x-pass", self._pass(who, self.settings.pass_seconds)))
            if request.method == "POST" and path.startswith(LONG_WORK):
                seconds = self.settings.job_pass_hours * 3600
                headers.append(("x-job-pass", self._pass(who, seconds)))
        # the address as it came, after `/o/{org}`
        address = "/" + request.scope["raw_path"].decode().split("/", 3)[3]
        query = f"?{request.url.query}" if request.url.query else ""
        asked = self.client.build_request(
            request.method, address + query, headers=headers, content=request.stream()
        )
        answer = await self.client.send(asked, stream=True)
        back = [(n, v) for n, v in answer.headers.multi_items() if n.lower() not in HOP_BY_HOP]
        streamed = StreamingResponse(
            answer.aiter_raw(), answer.status_code, background=BackgroundTask(answer.aclose)
        )
        streamed.raw_headers = [(n.encode("latin-1"), v.encode("latin-1")) for n, v in back]
        return streamed

    async def page(self, request: Request) -> Response:
        told = {shell.SIGN_IN: self.told.sign_in.name}
        answer = shell.served(self.told.shell, request.path_params["path"], (), told)
        # nothing frames an installation that stands alone
        answer.headers.append("Content-Security-Policy", "frame-ancestors 'none'")
        return answer

    # The example's records, once, when the database is new: sections `module.entity` with the
    # records to create in order, written as core's seed writes them (core/seed.py: `_key` names
    # a record, `$key` is its id in a later one). They go in through the runtime as the person
    # everybody acts as, so every rule of the modules holds for them too.
    def give(self, rows: Mapping[str, list[dict[str, Any]]], who: Asking) -> None:
        ids: dict[str, str] = {}
        headers = {"x-pass": self._pass(who, self.settings.pass_seconds)}
        with httpx.Client(base_url=self.upstream, headers=headers) as client:
            for section, records in rows.items():
                module, entity = section.split(".")
                for record in records:
                    values = {
                        field: ids[value[1:]]
                        if isinstance(value, str) and value.startswith(REFERENCE)
                        else value
                        for field, value in record.items()
                        if field != KEY
                    }
                    answer = client.post(f"/api/data/{module}/{entity}", json=values)
                    if answer.is_error:
                        raise SystemExit(f"The example's {section} {values}: {answer.text}")
                    if KEY in record:
                        ids[record[KEY]] = answer.json()["id"]
        log.info("the example's records are in: %s", ", ".join(rows))


def _told(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status)


if __name__ == "__main__":
    main()
