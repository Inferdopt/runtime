from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from module_platform import gateway


@pytest.fixture
def boss(passes):
    return passes.admin("Eric")


# `ask("GET", "/api/admin/people")` is the admin; `ask(..., who=sara)` someone else. It returns the
# answer's JSON after checking the status.
@pytest.fixture
def ask(api, boss):
    def request(
        method: str, path: str, json: Any = None, *, who: Any = boss, status: int = 200
    ) -> Any:
        answer = api(who, method, path, json=json)
        assert answer.status_code == status, answer.text
        return answer.json() if answer.content else None

    return request


@pytest.fixture
def position_ids(ask) -> dict[str, str]:
    return {position["name"]: position["id"] for position in ask("GET", "/api/admin/positions")}


# The model gateway, played: `model.answers` are given out in order (a dict or text as the
# model's answer, a number as that HTTP status, an exception as a broken connection);
# `model.requests` is what was sent.
class Model:
    def __init__(self) -> None:
        self.answers: list[Any] = []
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        if isinstance(answer, int):
            return httpx.Response(answer, text="not now")
        text = answer if isinstance(answer, str) else json.dumps(answer, ensure_ascii=False)
        usage = {"input_tokens": 900, "output_tokens": 80}
        return httpx.Response(
            200, json={"content": [{"type": "text", "text": text}], "usage": usage}
        )

    @property
    def asked(self) -> list[dict[str, Any]]:
        return [json.loads(request.content) for request in self.requests]


@pytest.fixture
def model(monkeypatch) -> Model:
    played = Model()
    monkeypatch.setenv(gateway.URL_VARIABLE, "http://gateway.test/")
    monkeypatch.setenv(gateway.KEY_VARIABLE, "key-for-tests")
    monkeypatch.setattr(gateway, "transport", httpx.MockTransport(played))
    monkeypatch.setattr(gateway.time, "sleep", lambda seconds: None)
    return played


@pytest.fixture
def log_titles(ask):
    return lambda: [entry["title"] for entry in ask("GET", "/api/admin/rights/log")]
