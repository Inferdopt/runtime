from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class Request:
    method: str
    path: str
    query: dict[str, str] = field(default_factory=dict)
    headers: dict[str, str] = field(default_factory=dict)
    body: bytes = b""
    fields: dict[str, str] = field(default_factory=dict)

    def json(self) -> Any | None:
        if not self.body:
            return None
        try:
            return json.loads(self.body)
        except ValueError:
            return None

    def form(self) -> dict[str, str]:
        return dict(self.fields)


@dataclass(frozen=True)
class Response:
    status: int
    media: str
    content: Any
    headers: dict[str, str] = field(default_factory=dict)

    @classmethod
    def html(cls, text: str, status: int = 200) -> Response:
        return cls(status, "text/html", text)

    @classmethod
    def json(cls, data: Any, status: int = 200) -> Response:
        return cls(status, "application/json", data)

    @classmethod
    def redirect(cls, url: str) -> Response:
        return cls(303, "text/plain", "", {"Location": url})
