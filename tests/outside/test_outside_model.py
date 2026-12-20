from __future__ import annotations

import json

import httpx
import psycopg
import pytest

from module_platform import gateway
from module_platform.data.errors import NotAvailable
from module_platform.runtime import ai
from module_platform.sdk.ai import question
from module_platform.sdk.testing import Org


@pytest.fixture
def answering(monkeypatch):
    asked: list[dict] = []
    answered_by = {"name": "vertex_ai/gemini-3.5-flash-lite"}

    def reply(request: httpx.Request) -> httpx.Response:
        asked.append(json.loads(request.content))
        content = [{"type": "text", "text": '{"category": "quality"}'}]
        usage = {"input_tokens": 10_000, "output_tokens": 10_000}
        headers = {gateway.ANSWERED_HEADER: answered_by["name"]}
        return httpx.Response(200, json={"content": content, "usage": usage}, headers=headers)

    monkeypatch.setenv(gateway.URL_VARIABLE, "http://gateway.test")
    monkeypatch.setenv(gateway.KEY_VARIABLE, "key")
    monkeypatch.delenv(gateway.KEY_FILE_VARIABLE, raising=False)
    monkeypatch.setattr(gateway, "transport", httpx.MockTransport(reply))
    return asked, answered_by


def _choose(org, **chosen) -> None:
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        for key, value in chosen.items():
            owner.execute(
                "insert into platform.setting (scope, key, value) values ('platform', %s, %s) "
                "on conflict (scope, key) do update set value = excluded.value",
                (key, json.dumps(value)),
            )


def _cost(org) -> list[tuple[str, str, float]]:
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        rows = owner.execute(
            "select attrs ->> 'asked_model', attrs ->> 'model', (attrs ->> 'cost_usd')::float "
            "from activity.event where type = 'ai.asked' order by seq"
        )
        return [tuple(row) for row in rows]


def _ask(radar: Org) -> object:
    asked = question("radar", "Ordne ein.", {"text": "kaputt"}, {"category": ["quality", "other"]})
    return ai.ask(radar.runtime, radar.runtime.config.system_pass, asked)


@pytest.mark.parametrize(
    ("chosen", "answered", "cost"),
    [
        (
            {},
            "vertex_ai/gemini-3.5-flash-lite",
            ("inferdopt-gemini", "gemini-3.5-flash-lite", 0.028),
        ),
        # an organization that still names DeepSeek is answered by Gemini, and priced so
        (
            {"model": "inferdopt-deepseek"},
            "vertex_ai/gemini-3.5-flash-lite",
            ("inferdopt-deepseek", "gemini-3.5-flash-lite", 0.028),
        ),
    ],
)
def test_the_organizations_model_answers_and_is_priced_by_who_answered(
    radar: Org, org, answering, chosen, answered, cost
) -> None:
    asked, answered_by = answering
    answered_by["name"] = answered
    _choose(org, **chosen)
    assert _ask(radar) == {"category": "quality"}
    assert asked[0]["model"] == cost[0]
    assert _cost(org) == [cost]


def test_the_month_budget_is_the_organizations(radar: Org, org, answering) -> None:
    _choose(org, month_budget_usd=0.005)
    assert _ask(radar) == {"category": "quality"}
    refused = _ask(radar)
    assert isinstance(refused, NotAvailable)
    assert refused.message == ai.USED_UP
    _choose(org, month_budget_usd=50)
    assert _ask(radar) == {"category": "quality"}


def test_a_model_without_a_price_is_refused(radar: Org, org, answering) -> None:
    _choose(org, model="ein-anderes-modell")
    refused = _ask(radar)
    assert isinstance(refused, NotAvailable) and refused.message == ai.UNPRICED
    assert answering[0] == []
