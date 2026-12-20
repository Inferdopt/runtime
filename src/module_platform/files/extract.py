from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

from pypdf import PdfReader
from pypdf.errors import PyPdfError

Sections = list[tuple[int | None, str]]


# The file is of a kind we read, but this one cannot be read (damaged, locked with a password).
class Unreadable(Exception):
    pass


def _pdf(path: Path) -> Sections:
    try:
        pages = PdfReader(path).pages
        return [(number, page.extract_text() or "") for number, page in enumerate(pages, start=1)]
    except (PyPdfError, ValueError, KeyError) as error:
        raise Unreadable(f"{type(error).__name__}: {error}") from error


# Text files come as UTF-8, or from older Windows programs (Excel's CSV export) as cp1252.
def _plain(path: Path) -> Sections:
    data = path.read_bytes()
    try:
        return [(None, data.decode("utf-8-sig"))]
    except UnicodeDecodeError:
        return [(None, data.decode("cp1252", errors="replace"))]


READERS: dict[str, Callable[[Path], Sections]] = {
    "application/pdf": _pdf,
    "text/plain": _plain,
    "text/markdown": _plain,
    "text/csv": _plain,
}


# The text of a file as (page, text) pairs in reading order; PostgreSQL takes no NUL characters.
def sections(path: Path, mime: str) -> Sections:
    return [(page, text.replace("\x00", "")) for page, text in READERS[mime](path)]
