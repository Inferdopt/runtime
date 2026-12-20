from __future__ import annotations

import os
import signal
import socket
import subprocess
import sys
import time
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx
import pytest

from module_platform.data.errors import Forbidden, Invalid, ModuleMistake, NotFound
from module_platform.manifest.models import ORGANIZATION_SETTINGS
from module_platform.runtime import hooks
from module_platform.runtime.app import create_app
from module_platform.runtime.config import REQUIRED, RuntimeConfig


def test_what_module_code_gets(runtime, sales, customer, owner_conn):
    owner_conn.execute(
        "insert into platform.setting (scope, key, value) "
        "values ('visits', 'company', '\"Sandbox\"')"
    )
    with runtime.session(sales.token) as session:
        ctx = runtime.context(session, "visits")
        assert ctx.person == {
            "id": sales.id,
            "name": "Anna",
            "email": ctx.person["email"],
            "admin": False,
        }
        assert (ctx.actor, ctx.settings, ctx.log.name) == (
            None,
            {"company": "Sandbox", "reminder_days": 2, "fee": None, "report": None},
            "module.visits",
        )
        assert ctx.url("/confirm/x") == "http://testserver/o/sandbox/public/visits/confirm/x"
        assert ctx.now().tzinfo is UTC
        assert ctx.today() == datetime.now(ZoneInfo("Europe/Berlin")).date()
        visit = ctx.records("visit").create(
            {"customer": customer["id"], "report": "mueller.example/bericht"}
        )
        assert (visit["day"], visit["report"]) == (ctx.today(), "https://mueller.example/bericht")
        assert ctx.records("customers.customer").get(customer["id"])["name"] == "Müller GmbH"
        assert ctx.call("visits.confirm", visit["id"])["confirmed"] is True
        created = ctx.call("customers.create_customer", params={"name": "Neu"})
        assert created["name"] == "Neu"
        ctx.emit("visit.confirmed", visit)
        ctx.mail.send(
            to="info@mueller.example", subject="Hallo", text="Text", html="<p>Text</p>", about=visit
        )
        system = ctx.system()
        assert (system.person, system.actor) == (None, ctx.person)
        assert system.records("visit").count() == 1
    mail = owner_conn.execute("select * from platform.mail").fetchone()
    assert (mail["module"], str(mail["actor"]), mail["html"], mail["about_entity"]) == (
        "visits",
        sales.id,
        "<p>Text</p>",
        "visits.visit",
    )


@pytest.mark.parametrize(
    ("step", "mistake"),
    [
        (
            lambda ctx, visit: ctx.records("invoice"),
            "asks for records of `invoice`, which does not exist",
        ),
        (
            lambda ctx, visit: ctx.records("offers.offer"),
            r"may not read `offers.offer`: list `offer: \[\]` under `uses.offers.entities`",
        ),
        (lambda ctx, visit: ctx.records("customers.contact"), "may not read `customers.contact`"),
        (
            lambda ctx, visit: ctx.call("offers.send_offer", visit["id"]),
            r"may not call `offers.send_offer`: `offers` has the action `send_offer` but does not "
            "promise it",
        ),
        (
            lambda ctx, visit: ctx.emit("visit.cancelled", visit),
            "emits `visit.cancelled`, which module.yaml does",
        ),
        (
            lambda ctx, visit: ctx.mail.send(
                to="a@b.example", subject="s", text="t", about={"id": visit["id"]}
            ),
            "`about` must be a record",
        ),
        (
            lambda ctx, visit: ctx.records("customers.customer").update(
                visit["customer"], {"name": "X"}
            ),
            r"may only read `customers.customer`.*ctx.call\('customers.<action>'\)",
        ),
    ],
)
def test_mistakes_in_module_code_say_what_to_do(runtime, sales, customer, step, mistake):
    with runtime.session(sales.token) as session:
        ctx = runtime.context(session, "visits")
        visit = ctx.records("visit").create({"customer": customer["id"]})
        with pytest.raises(ModuleMistake, match=mistake):
            step(ctx, visit)


def test_module_code_reads_with_the_persons_rights_until_it_asks_for_the_system(
    runtime, passes, grant, sales, customer
):
    grant("Innendienst", "visits.visit", read="own", write="own")
    colleague = passes.person("Ben", positions=("Innendienst",))
    with runtime.session(sales.token) as session:
        visit = (
            runtime.context(session, "visits").records("visit").create({"customer": customer["id"]})
        )
    with runtime.session(colleague.token) as session:
        ctx = runtime.context(session, "visits")
        with pytest.raises(NotFound):
            ctx.records("visit").get(visit["id"])
        assert (
            ctx.system().records("visit").get(visit["id"])["_refs"]["customer"]["title"]
            == "Müller GmbH"
        )
        with pytest.raises(Invalid, match="E-Mail-Adresse"):
            ctx.mail.send(to=None, subject="s", text="t")
    with runtime.session("") as session:
        ctx = runtime.context(session, "visits")
        assert (ctx.person, ctx.records("visit")._access.read) == (None, False)


# An admin looking through someone's eyes changes nothing, also not through module code that
# acts as the system or calls actions, and sends no mail.
@pytest.mark.parametrize(
    "step",
    [
        lambda ctx, customer: ctx.system().records("visit").create({"customer": customer}),
        lambda ctx, customer: ctx.system().call("plan_visit", None, {"name": "Neu"}),
        lambda ctx, customer: ctx.call("plan_visit", None, {"name": "Neu"}),
        lambda ctx, customer: ctx.mail.send(to="a@b.example", subject="s", text="t"),
        lambda ctx, customer: ctx.system().mail.send(to="a@b.example", subject="s", text="t"),
    ],
    ids=["system writes", "system calls", "calls", "mails", "system mails"],
)
def test_looking_through_someones_eyes_changes_nothing(
    runtime, passes, sales, customer, owner_conn, step
):
    looking = passes.view_as(passes.admin("Eric"), sales)
    with pytest.raises(Forbidden), runtime.session(looking.token) as session:
        step(runtime.context(session, "visits"), customer["id"])
    counted = "select (select count(*) from m_visits.visit) + (select count(*) from platform.mail)"
    assert owner_conn.execute(counted).fetchone() == {"?column?": 0}


def test_settings_are_the_declared_defaults_until_something_is_stored(runtime, sales, owner_conn):
    def settings() -> dict:
        with runtime.session(sales.token) as session:
            return runtime.context(session, "offers").settings

    assert settings() == {"validity_days": 30}
    owner_conn.execute(
        "insert into platform.setting (scope, key, value) values "
        "('offers', 'validity_days', '45'), ('offers', 'greeting', '\"no longer declared\"'), "
        "('visits', 'fee', '\"49.90\"'), ('visits', 'reminder_days', '\"7\"')"
    )
    assert settings() == {"validity_days": 45}
    with runtime.session(sales.token) as session:
        visits = runtime.context(session, "visits").settings
    assert visits == {"company": None, "reminder_days": 7, "fee": Decimal("49.90"), "report": None}


def test_the_organizations_profile_has_every_key(runtime, sales, owner_conn):
    def profile(token: str) -> dict:
        with runtime.session(token) as session:
            return runtime.context(session, "offers").organization

    assert profile(sales.token) == dict.fromkeys(ORGANIZATION_SETTINGS, "")
    owner_conn.execute(
        "insert into platform.setting (scope, key, value) values "
        "('organization', 'name', '\"Sandbox GmbH\"'), ('organization', 'city', '\"Köln\"')"
    )
    found = profile(sales.token)
    assert (found["name"], found["city"], found["iban"]) == ("Sandbox GmbH", "Köln", "")
    assert len(found) == len(ORGANIZATION_SETTINGS)
    with runtime.session("") as session:
        public = runtime.context(session, "offers")
        assert public.organization["name"] == ""
        assert public.system().organization["name"] == "Sandbox GmbH"


def test_search_reaches_through_references(runtime, sales, customer):
    with runtime.session(sales.token) as session:
        visits = runtime.context(session, "visits").records("visit")
        other = (
            runtime.context(session, "customers").records("customer").create({"name": "Schmidt"})
        )
        visits.create({"customer": customer["id"], "code": "k7"})
        visits.create({"customer": other["id"], "code": "m9"})
        assert [v["code"] for v in visits.list(q="müller")] == ["k7"]
        assert [v["code"] for v in visits.list(q="M9")] == ["m9"]
        assert [v["_title"] for v in visits.list(q="schmidt")] == [f"Schmidt am {date_text()}"]


def test_a_file_field_names_its_file(runtime, sales, customer, owner_conn):
    photo = "0197a000-0000-7000-8000-000000000001"

    def visit_refs() -> dict:
        with runtime.session(sales.token) as session:
            visits = runtime.context(session, "visits").records("visit")
            return visits.create({"customer": customer["id"], "photo": photo})["_refs"]

    owner_conn.execute(
        "insert into platform.file (id, name, size, mime, hash) "
        "values (%s, 'bad.jpg', 3, 'image/jpeg', 'x')",
        (photo,),
    )
    assert visit_refs()["photo"] == {"entity": "platform.file", "id": photo, "title": "bad.jpg"}
    with runtime.session(sales.token) as session, pytest.raises(Invalid, match="„Foto“: Diesen"):
        visits = runtime.context(session, "visits").records("visit")
        visits.create({"customer": customer["id"], "photo": "0197a000-0000-7000-8000-000000000002"})


def date_text() -> str:
    return datetime.now(ZoneInfo("Europe/Berlin")).strftime("%d.%m.%Y")


def test_steps_reach_the_registered_recorders(config, sales, monkeypatch):
    from fastapi.testclient import TestClient

    seen = []
    monkeypatch.setattr(
        hooks, "recorders", [lambda session, step: seen.append((session.person["name"], step))]
    )
    with TestClient(create_app(config)) as client:
        headers = {"X-Pass": sales.token}
        customer = client.post(
            "/api/data/customers/customer", json={"name": "A"}, headers=headers
        ).json()
        client.get("/api/data/customers/customer", params={"q": "a"}, headers=headers)
        client.post(
            "/api/actions/visits/plan_visit", json={"params": {"name": "B"}}, headers=headers
        )
    assert [(who, step.type, step.module, step.entity) for who, step in seen] == [
        ("Anna", "record.created", "customers", "customer"),
        ("Anna", "search", "customers", "customer"),
        ("Anna", "record.created", "customers", "customer"),
        ("Anna", "action.run", "customers", None),
        ("Anna", "record.created", "visits", "visit"),
        ("Anna", "action.run", "visits", None),
    ]
    assert seen[0][1].record_id == customer["id"] and seen[0][1].duration_ms >= 0
    assert (seen[2][1].attrs["reader"], seen[4][1].attrs["reader"]) == ("customers", "visits")
    assert seen[5][1].attrs == {"action": "plan_visit", "params": {"name": "B"}}
    assert seen[3][1].attrs == {"action": "create_customer", "params": {"name": "B"}}
    looked = {k: v for k, v in seen[1][1].attrs.items() if k != "reader"}
    assert looked == {"where": None, "q": "a", "sort": "-created_at", "results": 1}


ENVIRONMENT = {
    "RUNTIME_ORGANIZATION": "sandbox",
    "RUNTIME_ORGANIZATION_NAME": "Sandbox GmbH",
    "RUNTIME_DSN": "postgresql://x",
    "RUNTIME_PACKAGE": "/data/packages/3f9a",
    "RUNTIME_SLOT": "a",
    "RUNTIME_SLOT_ROLE": "draft",
    "RUNTIME_PUBLIC_URL": "http://localhost:8700/o/sandbox/",
    "RUNTIME_SYSTEM_PASS": "a.b",
}


def test_config_comes_from_the_environment():
    config = RuntimeConfig.from_env(
        ENVIRONMENT
        | {
            "RUNTIME_PORT": "8711",
            "RUNTIME_CONNECTOR_SKILLS": "/skills",
            "RUNTIME_FILES": "/data/files",
        }
    )
    assert config == RuntimeConfig(
        organization="sandbox",
        organization_name="Sandbox GmbH",
        dsn="postgresql://x",
        package=Path("/data/packages/3f9a"),
        slot="a",
        slot_role="draft",
        public_url="http://localhost:8700/o/sandbox",
        system_pass="a.b",
        host="127.0.0.1",
        port=8711,
        connector_skills=Path("/skills"),
        files=Path("/data/files"),
    )
    assert set(ENVIRONMENT) == set(REQUIRED)


def test_in_a_pod_the_secrets_come_from_files(tmp_path):
    (tmp_path / "dsn").write_text("postgresql://from-a-file\n")
    (tmp_path / "system-pass").write_text("c.d")
    told = {k: v for k, v in ENVIRONMENT.items() if k not in ("RUNTIME_DSN", "RUNTIME_SYSTEM_PASS")}
    config = RuntimeConfig.from_env(told | {"RUNTIME_SECRETS": str(tmp_path)})
    assert (config.dsn, config.system_pass) == ("postgresql://from-a-file", "c.d")


@pytest.mark.parametrize(
    ("environment", "message"),
    [
        ({"RUNTIME_DSN": ""}, "The runtime needs these environment variables: RUNTIME_DSN"),
        ({"RUNTIME_SLOT_ROLE": "preview"}, "RUNTIME_SLOT_ROLE must be `live` or `draft`"),
    ],
)
def test_config_says_what_is_missing(environment, message):
    with pytest.raises(SystemExit, match=message):
        RuntimeConfig.from_env(ENVIRONMENT | environment)


def test_connector_definitions_come_from_a_checkout(config, sales, tmp_path):
    from fastapi.testclient import TestClient

    folder = tmp_path / "connectors" / "lexware"
    folder.mkdir(parents=True)
    (folder / "connector.yaml").write_text(
        "connector: lexware\ntitle: Lexware Office\napi_version: v1\n"
        "rate_limit: {requests: 2, per_seconds: 1, scope: all}\noperations: []\n"
    )
    (folder / "SKILL.md").write_text("# Lexware")
    config = config.__class__(**{**config.__dict__, "connector_skills": tmp_path})
    with TestClient(create_app(config)) as client:
        (lexware,) = client.get("/api/connectors", headers={"X-Pass": sales.token}).json()
    assert lexware["definition"] == {
        "title": "Lexware Office",
        "api_version": "v1",
        "rate_limit": {"requests": 2, "per_seconds": 1},
        "skill": True,
    }


def test_public_pages_answer_people_in_words(client):
    missing = client.get("/public/visits/confirm/nope", headers={"Accept": "text/html,*/*"})
    assert (missing.status_code, missing.headers["content-type"]) == (
        404,
        "text/html; charset=utf-8",
    )
    assert "<p>Diesen Besuch gibt es nicht.</p>" in missing.text


def test_web_and_job_process_start_from_the_environment(config, passes, sales, owner_conn):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    environment = os.environ | {
        "RUNTIME_ORGANIZATION": config.organization,
        "RUNTIME_ORGANIZATION_NAME": config.organization_name,
        "RUNTIME_DSN": config.dsn,
        "RUNTIME_PACKAGE": str(config.package),
        "RUNTIME_SLOT": config.slot,
        "RUNTIME_SLOT_ROLE": config.slot_role,
        "RUNTIME_PUBLIC_URL": config.public_url,
        "RUNTIME_SYSTEM_PASS": config.system_pass,
        "RUNTIME_PORT": str(port),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    processes = [
        subprocess.Popen([sys.executable, "-m", f"module_platform.runtime.{name}"], env=environment)
        for name in ("web", "worker")
    ]
    try:
        base, headers = f"http://127.0.0.1:{port}", {"X-Pass": sales.token}
        health = wait_for(lambda: httpx.get(f"{base}/healthz"))
        assert health.json()["modules"]["visits"] == {"state": "ok"}
        customer = httpx.post(
            f"{base}/api/data/customers/customer", json={"name": "A"}, headers=headers
        )
        assert customer.status_code == 201
        address = f"{base}/api/data/customers/customer/{customer.json()['id']}"
        assert httpx.patch(address, json={"name": "B"}, headers=headers).status_code == 200
        pending = "select 1 from platform.delivery where status <> 'done'"
        wait_for(lambda: owner_conn.execute(pending).fetchone() is None or None)
        assert (
            owner_conn.execute("select count(*) as n from platform.delivery").fetchone()["n"] == 2
        )
    finally:
        for process in processes:
            process.send_signal(signal.SIGTERM)
        codes = [process.wait(timeout=15) for process in processes]
    # uvicorn finishes open requests, then ends with the signal it was sent
    assert codes == [-signal.SIGTERM, 0]


def wait_for(attempt, seconds: float = 15):
    deadline = time.monotonic() + seconds
    while True:
        try:
            if (found := attempt()) is not None:
                return found
        except httpx.TransportError:
            pass
        assert time.monotonic() < deadline, "waited too long"
        time.sleep(0.1)
