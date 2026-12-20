from __future__ import annotations

import os
import shutil
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
import yaml
from starlette.testclient import TestClient

from module_platform.database.provision import OrgDatabase, at_home, drop
from module_platform.manifest.loading import load_modules
from module_platform.runtime import gate, shell, standalone
from module_platform.settings import load_settings

ROOT = Path(__file__).parents[1]
EXAMPLE = ROOT / "standalone" / "example"
SLUG = f"t{os.getpid()}_alone"
ANNA, BEN = "anna@musterfirma.example", "ben@musterfirma.example"
TOLD = {
    "RUNTIME_SPEC": "spec.yaml",
    "RUNTIME_ADMIN_DSN": "postgresql://nobody@127.0.0.1/none",
    "RUNTIME_PACKAGE": "package",
    "RUNTIME_SHELL": "shell",
    "RUNTIME_FILES": "files",
    "RUNTIME_PORT": "8443",
    "RUNTIME_SIGN_IN": "none",
    "RUNTIME_ACTS_AS": ANNA,
}
PROTECTED = {standalone.PROTECTED_BY_ME: "yes"}


# Without sign-in everybody who reaches the address is one person: that is the default only on this
# machine, and elsewhere only for whoever says they protect the address themselves.
@pytest.mark.parametrize(
    ("said", "refused"),
    [
        ({}, None),
        ({"RUNTIME_HOST": "localhost"}, None),
        ({"RUNTIME_HOST": "::1"}, None),
        ({"RUNTIME_HOST": "0.0.0.0"}, standalone.PROTECTED_BY_ME),
        ({"RUNTIME_HOST": "192.168.1.20"}, standalone.PROTECTED_BY_ME),
        ({"RUNTIME_HOST": "0.0.0.0", standalone.PROTECTED_BY_ME: "no"}, "listens on this machine"),
        ({"RUNTIME_HOST": "0.0.0.0"} | PROTECTED, None),
        ({"RUNTIME_SIGN_IN": "oidc"}, "signs nobody in itself"),
        ({"RUNTIME_ACTS_AS": ""}, "RUNTIME_ACTS_AS"),
        ({"RUNTIME_SPEC": ""}, "RUNTIME_SPEC"),
    ],
)
def test_without_sign_in_it_listens_beyond_this_machine_only_when_told(
    said: dict[str, str], refused: str | None
) -> None:
    if refused is None:
        assert standalone.Told.from_env(TOLD | said).sign_in == standalone.OnePerson(ANNA)
        return
    with pytest.raises(SystemExit, match=refused):
        standalone.Told.from_env(TOLD | said)


# The example a stranger starts first is checked like code: the spec is one, its modules are
# the folder beside it, and what `make standalone` tells the runtime fits both.
def test_the_example_is_a_spec_with_its_modules_and_rows() -> None:
    document = gate.read(EXAMPLE / "spec.yaml")
    manifests = load_modules(EXAMPLE / "package")
    assert {module for app in document.spec.apps for module in app.modules} == set(manifests)
    rows = yaml.safe_load((EXAMPLE / "rows.yaml").read_text(encoding="utf-8"))
    entities = {f"{name}.{entity}" for name, m in manifests.items() for entity in m.entities}
    assert set(rows) == entities
    composed = yaml.safe_load((ROOT / "standalone" / "compose.yaml").read_text(encoding="utf-8"))
    runtime = composed["services"]["runtime"]
    told = standalone.Told.from_env(runtime["environment"] | {"RUNTIME_SHELL": "/app/shell"})
    acting = told.sign_in.asking(None, document.spec)
    assert (acting.name, acting.admin) == ("Anna Beispiel", True)
    # a container listens on its own address: the machine's loopback is where its port is published
    published = [port.rsplit(":", 2) for port in runtime["ports"]]
    assert published == [["127.0.0.1", "8480", str(told.port)]]
    assert document.spec.public_url == f"http://localhost:8480/o/{document.metadata.name}"


@dataclass
class Alone:
    told: standalone.Told
    org: OrgDatabase
    front: standalone.Front
    client: TestClient
    spec: Path

    def say(self, generation: int, **person: Any) -> None:
        said = yaml.safe_load(self.spec.read_text(encoding="utf-8"))
        said["metadata"]["generation"] = generation
        said["spec"]["people"][0] |= person
        self.spec.write_text(yaml.safe_dump(said, allow_unicode=True), encoding="utf-8")


# The whole of an installation on its own, as runtime/standalone.py `main` puts it together: the
# example's spec from a file, a database made for it, the runtime's two processes and the front.
# Nothing of core is imported or running.
@pytest.fixture(scope="module")
def alone(admin_dsn: str, tmp_path_factory: pytest.TempPathFactory) -> Iterator[Alone]:
    folder = tmp_path_factory.mktemp("alone")
    said = yaml.safe_load((EXAMPLE / "spec.yaml").read_text(encoding="utf-8"))
    said["metadata"]["name"] = SLUG
    spec = folder / "spec.yaml"
    spec.write_text(yaml.safe_dump(said, allow_unicode=True), encoding="utf-8")
    shutil.copytree(EXAMPLE / "package", folder / "package")
    (folder / "shell" / "assets").mkdir(parents=True)
    (folder / "shell" / "index.html").write_text("<!doctype html><html><head></head></html>")
    (folder / "shell" / "assets" / "app.js").write_text("export {};")
    told = standalone.Told.from_env(
        TOLD
        | {
            "RUNTIME_SPEC": str(spec),
            "RUNTIME_ADMIN_DSN": admin_dsn,
            "RUNTIME_PACKAGE": str(folder / "package"),
            "RUNTIME_SHELL": str(folder / "shell"),
            "RUNTIME_FILES": str(folder / "files"),
            "RUNTIME_EXAMPLE_ROWS": str(EXAMPLE / "rows.yaml"),
        }
    )
    document = gate.read(spec)
    drop(admin_dsn, SLUG)
    org, new = at_home(admin_dsn, SLUG)
    assert new
    try:
        gate.settle(document, org.owner_dsn, told.package)
        settings = load_settings().runtime.standalone
        with standalone.running(told, org, document, settings) as (upstream, alive):
            front = standalone.Front(told, org, document, upstream)
            rows = yaml.safe_load(told.example_rows.read_text(encoding="utf-8"))
            front.give(rows, told.sign_in.asking(None, document.spec))
            with TestClient(front.app(), base_url="http://localhost") as client:
                yield Alone(told, org, front, client, spec)
            assert alive()
    finally:
        drop(admin_dsn, SLUG)


def test_the_address_alone_opens_the_app_as_the_person_the_installation_names(alone: Alone) -> None:
    app = alone.front.document.spec.apps[0]
    opened = alone.client.get("/", follow_redirects=False)
    assert (opened.status_code, opened.headers["location"]) == (303, f"/o/{SLUG}/app/{app.id}")
    page = alone.client.get(opened.headers["location"])
    assert f'<meta name="{shell.SIGN_IN}" content="none">' in page.text
    policies = page.headers.get_list("content-security-policy")
    assert policies == [shell.shell_policy(()), "frame-ancestors 'none'"]
    assert (
        alone.client.get("/assets/app.js").headers["cache-control"]
        == shell.FOREVER["Cache-Control"]
    )
    launched = alone.client.post(f"/o/{SLUG}/app/{app.id}/launch", json={})
    assert launched.status_code == 200, launched.text
    told = launched.json()
    assert (told["organization"], told["person"]["name"], told["draft"]) == (
        {"slug": SLUG, "name": "Musterfirma GmbH"},
        "Anna Beispiel",
        None,
    )
    assert told["app"] == {
        "id": str(app.id),
        "name": "Kunden",
        "modules": ["customers"],
        "uses": [],
    }
    assert alone.client.get("/healthz").json()["modules"] == {"customers": {"state": "ok"}}


def test_the_example_rows_are_there_and_a_person_writes_with_their_rights(alone: Alone) -> None:
    api = f"/o/{SLUG}/api"
    listed = alone.client.get(f"{api}/data/customers/customer", params={"sort": "name"})
    assert listed.status_code == 200, listed.text
    customers = listed.json()["items"]
    # packed only for who asks for it
    unasked = alone.client.build_request("GET", f"{api}/data/customers/customer")
    del unasked.headers["accept-encoding"]
    plain = alone.client.send(unasked)
    assert ("content-encoding" in listed.headers, "content-encoding" in plain.headers) == (
        True,
        False,
    )
    assert len(customers) == 8
    assert customers[0]["name"] == "Beispiel Elektrotechnik Ost GmbH"
    assert alone.client.get(f"{api}/data/customers/contact").json()["total"] == 10
    made = alone.client.post(f"{api}/data/customers/customer", json={"name": "Muster Neu GmbH"})
    assert made.status_code == 201, made.text
    # the person everybody acts as is who wrote it
    meta = alone.client.get(f"{api}/meta").json()
    assert made.json()["cared_by"] == meta["me"]["id"]
    assert (meta["me"]["name"], meta["me"]["admin"]) == ("Anna Beispiel", True)
    path = f"/api/data/customers/customer/{made.json()['id']}"
    linked = alone.client.post(f"/o/{SLUG}/links", json={"paths": [path]}).json()["links"]
    assert alone.client.get(linked[path]).json()["name"] == "Muster Neu GmbH"


@pytest.mark.parametrize(
    ("method", "address", "headers", "status"),
    [
        ("GET", "/o/another/api/meta", {}, 404),
        ("POST", "/o/another/app/a/launch", {}, 401),
        ("POST", f"/o/{SLUG}/app/unknown/launch", {}, 404),
        # a page of another site that points a name of its own at this machine
        ("GET", f"/o/{SLUG}/api/meta", {"host": "evil.example"}, 400),
        # whatever the caller says about who they are is not passed on
        ("GET", f"/o/{SLUG}/api/meta", {"x-pass": "forged", "authorization": "Bearer x"}, 200),
    ],
)
def test_what_the_front_refuses_and_what_it_never_passes_on(
    alone: Alone, method: str, address: str, headers: dict[str, str], status: int
) -> None:
    assert alone.client.request(method, address, headers=headers).status_code == status


# Last: it changes who everybody is.
def test_a_new_generation_of_the_file_is_applied_and_a_later_start_keeps_the_data(
    alone: Alone, admin_dsn: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    rounds: list[None] = []
    monkeypatch.setattr(gate.time, "sleep", lambda _: rounds.append(None))
    monkeypatch.setattr(gate, "follow", _twice(gate.follow, rounds))
    alone.say(2, name="Anna Muster")
    alone.front.follow()
    assert alone.client.get(f"/o/{SLUG}/api/meta").json()["me"]["name"] == "Anna Muster"
    alone.say(3, active=False)
    rounds.clear()
    alone.front.follow()
    assert alone.client.get(f"/o/{SLUG}/api/meta").status_code == 401
    # the next start finds the database, gives its roles new passwords and its passes a new secret
    again, new = at_home(admin_dsn, SLUG)
    assert (new, again.database) == (False, alone.org.database)
    assert (again.secret, again.owner_dsn) != (alone.org.secret, alone.org.owner_dsn)
    with gate.psycopg.connect(again.owner_dsn) as owner:
        kept = owner.execute("select count(*) from m_customers.customer").fetchone()
        secret = owner.execute("select secret from auth.secret").fetchone()
    assert (kept, secret) == ((9,), (again.secret,))


def _twice(follow: Any, rounds: list[None]) -> Any:
    def bounded(*given: Any, **named: Any) -> None:
        follow(*given, going=lambda: len(rounds) < 2, **named)

    return bounded
