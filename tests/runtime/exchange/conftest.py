from __future__ import annotations

import json
import shutil
from collections.abc import Callable
from io import BytesIO
from pathlib import Path
from typing import Any

import httpx
import pytest
from PIL import Image

HERE = Path(__file__).parent
FIXTURES = HERE.parents[1] / "fixtures"
# the module the exchange's tests run against is not collected as tests
collect_ignore = ["fixtures"]


# The runtime's package with `sites` beside the shared fixtures: photos, an import, declared
# files, long work.
@pytest.fixture(scope="session")
def package(tmp_path_factory) -> Path:
    directory = tmp_path_factory.mktemp("packages") / "5e1a3b77"
    compiled = shutil.ignore_patterns("__pycache__")
    shutil.copytree(FIXTURES, directory, ignore=compiled)
    shutil.copytree(HERE / "fixtures/sites", directory / "modules/sites", ignore=compiled)
    return directory


@pytest.fixture
def lead(passes):
    return passes.person("Bea", positions=("Bauleitung",))


@pytest.fixture
def fitter(passes):
    return passes.person("Mo", positions=("Monteur",))


# `ask(lead, "GET", "/api/meta")`: a request that must succeed; its JSON.
@pytest.fixture
def ask(api) -> Callable[..., Any]:
    def request(signed: Any, method: str, path: str, **options: Any) -> Any:
        answer = api(signed, method, path, **options)
        assert answer.status_code < 300, answer.text
        return answer.json() if answer.content else None

    return request


@pytest.fixture
def upload(api) -> Callable[..., httpx.Response]:
    def send(signed: Any, name: str, content: bytes, about: tuple = ()) -> httpx.Response:
        form = {"about": json.dumps([{"entity": e, "id": i} for e, i in about])}
        return api(signed, "POST", "/api/files", files={"file": (name, content)}, data=form)

    return send


def _photo(
    width: int,
    height: int,
    *,
    turned: bool = False,
    kind: str = "JPEG",
    place: tuple[tuple[float, float, float], str, tuple[float, float, float], str] | None = None,
) -> bytes:
    image = Image.new("RGB", (width, height), (40, 120, 200))
    exif = Image.Exif()
    exif[0x0112] = 6 if turned else 1
    exif.get_ifd(0x8769)[36867] = "2026:11:20 07:45:00"
    if place:
        gps = exif.get_ifd(0x8825)
        gps[2], gps[1], gps[4], gps[3] = place
    kept = BytesIO()
    image.save(kept, kind, **({"exif": exif} if kind == "JPEG" else {}))
    return kept.getvalue()


# `photo(4000, 3000, turned=True)`: a phone's photo, taken on 2026-11-20 at 07:45; with `place`
# (degrees, minutes, seconds and their N/S, E/W) where it was taken.
@pytest.fixture
def photo() -> Callable[..., bytes]:
    return _photo
