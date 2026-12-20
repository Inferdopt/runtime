from __future__ import annotations

import json
from typing import Any

import pytest
from fastapi import APIRouter, Response
from fastapi.testclient import TestClient

from module_platform.runtime import app as app_module

MISSING = "01a26469-0000-7000-8000-000000000000"


def _lines(answer: Any) -> list[dict[str, Any]]:
    assert answer.headers["content-type"] == "application/x-ndjson"
    assert answer.headers["cache-control"] == "no-store"
    return [json.loads(line) for line in answer.text.splitlines()]


def _batch(api, signed, *paths: str) -> list[dict[str, Any]]:
    answer = api(signed, "POST", "/api/batch", json={"requests": [{"path": p} for p in paths]})
    assert answer.status_code == 200, answer.text
    return _lines(answer)


# Each read of a batch is answered as if it came alone, in the order asked: its status, its JSON,
# its refusal; an answer that is no JSON (a file) is refused in its line, the batch still holds.
def test_a_batch_answers_each_read_as_if_it_came_alone(api, sales, passes, offer):
    paths = (
        "/data/offers/offer?limit=50",
        f"/data/offers/offer/{offer['id']}",
        f"/data/offers/offer/{MISSING}",
        "/m/visits/mine?limit=1",
        "/data/offers/offer/export?format=csv",
        "/meta",
    )
    lines = _batch(api, sales, *paths)
    assert [(line["i"], line["status"]) for line in lines] == [
        (0, 200), (1, 200), (2, 404), (3, 200), (4, 415), (5, 200),
    ]  # fmt: skip
    alone = [api(sales, "GET", f"/api{path}") for path in paths]
    assert [line["body"] for line in lines if line["status"] != 415] == [
        answer.json() for answer in alone if "json" in answer.headers["content-type"]
    ]
    assert lines[4]["body"]["error"]["code"] == "not_json"
    # the rights are each read's own: someone else sees what they may
    other = _batch(api, passes.person("Ole"), "/data/offers/offer", "/meta")
    assert other[0]["body"] == {"items": [], "total": 0}
    assert other[1]["body"]["me"]["name"] == "Ole"
    assert {line["status"] for line in _batch(api, None, "/meta", "/data/offers/offer")} == {401}


@pytest.mark.parametrize(
    "requests",
    [
        None,
        [{"path": "data/offers/offer"}],
        [{"path": "/batch"}],
        [{"path": "/batch/?x=1"}],
        [{}],
        ["/meta"],
        [{"path": "/meta"}] * 21,
    ],
)
def test_a_batch_takes_only_reads_under_api_and_not_too_many(api, sales, requests):
    answer = api(sales, "POST", "/api/batch", json={"requests": requests})
    assert (answer.status_code, answer.json()["error"]["field"]) == (422, "requests")


def test_a_failed_read_of_a_batch_is_written_down_like_any_failed_request(
    api, sales, offer, owner_conn
):
    _batch(api, sales, f"/data/offers/offer/{MISSING}")
    failed = owner_conn.execute(
        "select attrs from activity.event where type = 'request.failed' order by seq desc limit 1"
    ).fetchone()["attrs"]
    assert (failed["http"], failed["method"], failed["route"]) == (
        404, "GET", "/api/data/{module}/{entity}/{record_id}",
    )  # fmt: skip


@pytest.fixture
def quiet(config, monkeypatch):
    router = APIRouter()

    @router.get("/api/test/nothing")
    def nothing() -> Response:
        return Response(status_code=204)

    monkeypatch.setattr(app_module, "EXTRA_ROUTERS", [router])
    with TestClient(app_module.create_app(config)) as client:
        yield client


def test_a_read_that_answers_nothing_has_no_body_in_its_line(quiet, sales):
    asked = {"requests": [{"path": "/test/nothing"}]}
    answer = quiet.post("/api/batch", json=asked, headers={"X-Pass": sales.token})
    assert _lines(answer) == [{"i": 0, "status": 204, "body": None}]


# OWASP ASVS 14.3.2: what the runtime answers about a person stays out of caches, unless a route
# says otherwise (a module's screens, kept as long as their package set).
def test_json_under_api_stays_out_of_caches_unless_its_route_says_so(api, client, config, sales):
    (config.package / "bundles").mkdir(exist_ok=True)
    (config.package / "bundles" / "visits.js").write_text("export const Visits = () => null;")
    package = api(sales, "GET", "/api/meta").json()["slot"]["package"]
    answers = {
        "meta": api(sales, "GET", "/api/meta"),
        "refused": api(sales, "GET", f"/api/data/offers/offer/{MISSING}"),
        "unsigned": client.get("/api/meta"),
        "screens": api(sales, "GET", "/api/ui/visits", params={"package": package}),
        "health": client.get("/healthz"),
    }
    assert {name: a.headers.get("cache-control") for name, a in answers.items()} == {
        "meta": "no-store",
        "refused": "no-store",
        "unsigned": "no-store",
        "screens": "private, max-age=31536000, immutable",
        "health": None,
    }


# What one request sends to the database, BEGIN and COMMIT counted: pinned, so that it cannot
# creep back. A list: the pool's check, BEGIN, pass and limits, who asks, the rights on the entity
# and on what it points at, the page with the names of its people, the titles of its customers,
# the activity log, COMMIT. A record adds the log's object; meta its own questions.
@pytest.mark.parametrize(
    ("who", "path", "count"),
    [
        ("sales", "/api/data/offers/offer?limit=50", 9),
        ("sales", "/api/data/offers/offer/{offer}", 10),
        ("sales", "/api/meta", 10),
        ("admin", "/api/data/offers/offer?limit=50", 9),
        ("admin", "/api/data/offers/offer/{offer}", 10),
        ("admin", "/api/meta", 9),
    ],
)
def test_a_read_sends_few_statements(api, passes, sales, offer, statements, who, path, count):
    signed = sales if who == "sales" else passes.admin()
    address = path.format(offer=offer["id"])
    assert api(signed, "GET", address).status_code == 200
    with statements() as sent:
        assert api(signed, "GET", address).status_code == 200
    assert len(sent) == count, "\n".join(sent)


# Meta tells per module whether the person reads a record of it, so the shell knows without asking
# each list whether to show examples.
def test_meta_says_where_the_person_reads_records(api, passes, sales, as_, records, grant):
    def filled(signed) -> dict[str, bool]:
        modules = api(signed, "GET", "/api/meta").json()["modules"]
        return {name: module["has_records"] for name, module in modules.items()}

    assert filled(sales) == {"customers": False, "offers": False, "visits": False}
    with as_(sales) as session:
        records(session, "customers.customer").create({"name": "Müller GmbH"})
    assert filled(sales) == {"customers": True, "offers": False, "visits": False}
    grant("Lager", "customers.customer", read="own")
    assert filled(passes.person("Lea", positions=("Lager",)))["customers"] is False
    assert filled(passes.admin())["customers"] is True
