from __future__ import annotations

import base64
from typing import Any
from urllib.parse import urlencode, urlsplit

from module_platform.data.errors import ModuleMistake
from module_platform.manifest.models import Manifest
from module_platform.sdk.outside import Call, answered, declared, text_of

RECENCY = ("day", "week", "month", "year")


# The public web through core's door and the research service, which refuses addresses inside
# networks (docs/OUTSIDE.md). Each call is made with no transaction open; the step runs again.
class Web:
    def __init__(self, manifest: Manifest) -> None:
        self._manifest = manifest

    def search(
        self,
        query: str,
        *,
        news: bool = False,
        recency: str | None = None,
        limit: int | None = None,
    ) -> list[dict[str, Any]]:
        self._declared("ctx.web.search")
        if recency is not None and recency not in RECENCY:
            raise ModuleMistake(f"ctx.web.search: `recency` is one of {', '.join(RECENCY)}.")
        if limit is not None and (not isinstance(limit, int) or limit < 1):
            raise ModuleMistake("ctx.web.search: `limit` is a whole number above 0.")
        asked = Call.of(
            "web.search",
            self._manifest.module,
            query=text_of(query, "query", "ctx.web.search"),
            news=bool(news),
            recency=recency,
            limit=limit,
        )
        return answered(asked, "ctx.web.search")

    def read(self, url: str) -> dict[str, Any]:
        self._declared("ctx.web.read")
        asked = Call.of("web.read", self._manifest.module, url=_address(url, "ctx.web.read"))
        return answered(asked, "ctx.web.read")

    def json(self, url: str, params: dict[str, Any] | None = None) -> Any:
        self._declared("ctx.web.json")
        address = _address(url, "ctx.web.json")
        if params:
            joiner = "&" if urlsplit(address).query else "?"
            address = f"{address}{joiner}{urlencode(params, doseq=True)}"
        return answered(Call.of("web.json", self._manifest.module, url=address), "ctx.web.json")

    # A picture (JPEG, PNG, WebP, GIF) to keep with ctx.files.save: pages show only their own files.
    def image(self, url: str) -> dict[str, Any]:
        self._declared("ctx.web.image")
        asked = Call.of("web.image", self._manifest.module, url=_address(url, "ctx.web.image"))
        got = answered(asked, "ctx.web.image")
        return {"url": got["url"], "mime": got["mime"], "data": base64.b64decode(got["data"])}

    def _declared(self, member: str) -> None:
        declared(
            self._manifest.web, self._manifest.module, member, "`web: {purpose: <why, in German>}`"
        )


def _address(url: Any, member: str) -> str:
    address = text_of(url, "url", member)
    parts = urlsplit(address)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ModuleMistake(f"{member} needs a whole web address beginning with https://.")
    return address
