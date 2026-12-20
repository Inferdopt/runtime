from __future__ import annotations

import html
import re
from collections.abc import Mapping
from pathlib import Path

from starlette.responses import FileResponse, HTMLResponse, Response

# The shell's built pages, served by whoever stands in front of a runtime: core in the cloud, the
# runtime itself where it stands alone (runtime/standalone.py).
SHELL_MISSING = (
    "Die Oberfläche ist noch nicht gebaut. Bau sie mit `npm --prefix shell run build` und lade neu."
)
FOREVER = {"Cache-Control": "public, max-age=31536000, immutable"}
# What the page is told in its head (shell/src/embedded.ts): the platform's origins, whose frame
# bridge alone the shell answers, and how people sign in when no platform launches the app.
FRAME_ORIGINS = "inferdopt-frame-origins"
SIGN_IN = "inferdopt-sign-in"
# The platform's relay for product analytics, where the shell reports what people use.
ANALYTICS_RELAY = "/relay/"
# Where a map screen's street map comes from: its style, tiles, glyphs and sprites
# (shell/src/screens/StreetMap.tsx), the source the platform's own map uses too.
MAP_TILES = "https://tiles.versatiles.org"


# The shell talks only to this address (its server's own routes and the runtimes behind it), the
# platform's analytics relay and the street map's host, which serves nothing but map data, so a
# module's own screen, which runs in the shell's page, has no way to anything else; its bundle is
# imported from a blob, its styles are put into the page. The map's worker comes from the shell's
# own address, the sprites it draws from blobs.
def shell_policy(frame_origins: tuple[str, ...]) -> str:
    relays = "".join(f" {origin}{ANALYTICS_RELAY}" for origin in frame_origins)
    return (
        "default-src 'self'; script-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
        f"img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' {MAP_TILES}"
        f"{relays}; object-src 'none'; base-uri 'none'; form-action 'self'"
    )


# A file of the build, or the page for every other address with what it is `told` in its head.
def served(
    dist: Path, path: str, frame_origins: tuple[str, ...], told: Mapping[str, str]
) -> Response:
    wanted = (dist / path).resolve()
    if wanted.is_file() and wanted.is_relative_to(dist):
        # a build names its scripts, styles and fonts by their content: they never change
        built = wanted.is_relative_to(dist / "assets")
        return FileResponse(wanted, headers=FOREVER if built else None)
    if not (dist / "index.html").is_file():
        return Response(SHELL_MISSING, status_code=503, media_type="text/plain; charset=utf-8")
    # The page itself is never cached, so a new build of the shell shows on the next load.
    headers = {"Cache-Control": "no-cache", "Content-Security-Policy": shell_policy(frame_origins)}
    named = "".join(
        f'<meta name="{name}" content="{html.escape(content)}">' for name, content in told.items()
    )
    page = (dist / "index.html").read_text()
    head = re.search(r"<head[^>]*>|<!doctype html>", page, re.IGNORECASE)
    at = head.end() if head else 0
    return HTMLResponse(page[:at] + named + page[at:], headers=headers)
