from __future__ import annotations

import json
import os
import re
import zipfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile, SpooledTemporaryFile
from typing import Annotated, Any, BinaryIO

from fastapi import APIRouter, Body, Request
from fastapi.responses import FileResponse, JSONResponse
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from module_platform.data.errors import Invalid, NotFound, Unauthenticated
from module_platform.data.session import Session
from module_platform.files import photos, store
from module_platform.files.notes import add_note
from module_platform.graph.knowledge import Ref
from module_platform.runtime.http import Signed, reply
from module_platform.runtime.state import Runtime
from module_platform.settings import load_settings

router = APIRouter()


def _about(given: Any) -> list[Ref]:
    if given is None:
        return []
    if not isinstance(given, list):
        raise Invalid("„about“ ist eine Liste von Einträgen.")
    return [Ref.of(ref) for ref in given]


def _json(text: Any, what: str) -> Any:
    try:
        return json.loads(text) if text else None
    except (ValueError, TypeError):
        raise Invalid(f"„{what}“ ist nicht richtig aufgebaut.") from None


# The form is read here, before any transaction is open; a body that is too large by its own
# account is refused before a byte of it is read.
@router.post("/api/files")
async def upload_file(request: Request) -> JSONResponse:
    runtime: Runtime = request.app.state.runtime
    most = runtime.settings.files.max_bytes + runtime.settings.runtime.max_body_bytes
    if int(request.headers.get("content-length") or 0) > most:
        megabytes = runtime.settings.files.max_bytes // (1 << 20)
        raise Invalid(f"Die Datei ist zu groß. Mehr als {megabytes} MB gehen nicht.")
    async with request.form() as form:
        file = form.get("file")
        if not isinstance(file, UploadFile):
            raise Invalid("Es fehlt die Datei.", field="file")
        about = _about(_json(form.get("about"), "about"))
        audience = _json(form.get("audience"), "audience")
        token = request.headers.get("x-pass", "")
        kept = await run_in_threadpool(
            _upload, runtime, token, file.filename or "", file.file, about, audience
        )
    return reply(kept, 201)


def _upload(
    runtime: Runtime, token: str, name: str, stream: BinaryIO, about: list[Ref], audience: Any
) -> dict[str, Any]:
    with runtime.session(token) as session:
        if not session.signed_in:
            raise Unauthenticated
        return store.upload(session, name, stream, about, audience)


# A page (a document a module made, or an uploaded one) is shown without scripts and apart from
# the platform's own pages; it can still be printed.
_PAGE_POLICY = {
    "Content-Security-Policy": "sandbox allow-modals; default-src 'none'; "
    "style-src 'unsafe-inline'; img-src data:"
}


# Content that is already packed is stored in a ZIP as it is.
_PACKED = frozenset({"image/jpeg", "image/png", "application/pdf", "application/zip"})
_SAFE = {"X-Content-Type-Options": "nosniff"}


# Several files the person may see in one ZIP, by their ids; one they may not see answers 404
# for the whole download. Same names are told apart: „Foto.jpg“, „Foto (2).jpg“.
@router.get("/api/files/zip")
def download_zip(session: Signed, ids: str = "", name: str = "Dateien") -> FileResponse:
    wanted = list(dict.fromkeys(part for part in ids.split(",") if part))
    most = load_settings().files.zip_most
    if not wanted or len(wanted) > most:
        raise Invalid(f"Wähle 1 bis {most} Dateien für ein ZIP.", field="ids")
    found = [store.find(session, file_id) for file_id in wanted]
    used: dict[str, int] = {}
    with (
        NamedTemporaryFile(suffix=".zip", delete=False) as packed,
        zipfile.ZipFile(packed, "w") as archive,
    ):
        for file, path in found:
            count = used[file["name"]] = used.get(file["name"], 0) + 1
            stored = zipfile.ZIP_STORED if file["mime"] in _PACKED else zipfile.ZIP_DEFLATED
            archive.write(path, _numbered(file["name"], count), compress_type=stored)
    title = Path(name).name.strip().removesuffix(".zip") or "Dateien"
    return FileResponse(
        packed.name,
        media_type="application/zip",
        filename=f"{title}.zip",
        headers=_SAFE,
        background=BackgroundTask(os.unlink, packed.name),
    )


def _numbered(name: str, count: int) -> str:
    if count == 1:
        return name
    stem, dot, ending = name.rpartition(".")
    return f"{stem} ({count}).{ending}" if dot else f"{name} ({count})"


# A file to see in the browser, or with `download` to save under its name; `original` is a
# photo as it was uploaded, before it was turned or made smaller.
@router.get("/api/files/{file_id}")
def download_file(
    session: Signed, file_id: str, download: bool = False, original: bool = False
) -> FileResponse:
    file, path = store.find(session, file_id, original=original)
    page = _PAGE_POLICY if file["mime"] == "text/html" else {}
    return FileResponse(
        path,
        media_type=file["mime"],
        filename=file["name"],
        content_disposition_type="attachment" if download else "inline",
        headers={**_SAFE, **page},
    )


# The small picture of a photo, for lists, cards and galleries.
@router.get("/api/files/{file_id}/thumbnail")
def file_thumbnail(session: Signed, file_id: str) -> FileResponse:
    file, path = store.find(session, file_id, quiet=True)
    if file["mime"] not in photos.FORMATS:
        raise NotFound("Diese Datei ist kein Foto.")
    small = photos.thumbnail(path, load_settings().files.photos.thumbnail_pixels)
    return FileResponse(small, media_type="image/jpeg", headers=_SAFE)


@router.get("/api/documents")
def list_documents(session: Signed, about: str | None = None) -> JSONResponse:
    return reply(store.documents(session, Ref.parse(about) if about else None))


@router.post("/api/notes")
def post_note(session: Signed, body: Annotated[dict[str, Any], Body()]) -> JSONResponse:
    note = add_note(session, _about(body.get("about")), body.get("text"), body.get("audience"))
    return reply(note, 201)


# Uploaded files by their content, for core alone (its backups and restores, core/backups.py): its
# system pass, which no person's request carries, and an address core's router never forwards.
DIGEST = re.compile(r"[0-9a-f]{64}")
# a file core puts back stays in memory up to this size while it arrives, larger ones on disk
_SPOOLED = 1 << 20


@contextmanager
def _system(request: Request, digest: str) -> Iterator[Session]:
    runtime: Runtime = request.app.state.runtime
    with runtime.session(request.headers.get("x-pass", "")) as session:
        if not session.system:
            raise Unauthenticated
        if not DIGEST.fullmatch(digest):
            raise NotFound
        yield session


@router.get("/platform/files/{digest}")
def kept_file(request: Request, digest: str) -> FileResponse:
    with _system(request, digest) as session:
        path = store.place(session, digest)
    return FileResponse(path, media_type="application/octet-stream")


@router.put("/platform/files/{digest}", status_code=204)
async def keep_file(request: Request, digest: str) -> None:
    size, most = 0, load_settings().files.max_bytes
    with SpooledTemporaryFile(max_size=_SPOOLED) as body:
        async for chunk in request.stream():
            size += len(chunk)
            if size > most:
                raise Invalid("Die Datei ist größer, als eine Datei hier sein darf.")
            body.write(chunk)
        body.seek(0)
        await run_in_threadpool(_keep, request, digest, body, most)


def _keep(request: Request, digest: str, body: BinaryIO, most: int) -> None:
    with _system(request, digest) as session:
        store.keep(session, body, most, expected=digest)
