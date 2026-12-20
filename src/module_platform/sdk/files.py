from __future__ import annotations

import logging
import zipfile
from collections.abc import Mapping, Sequence
from datetime import date, datetime
from io import BytesIO
from pathlib import Path
from typing import Any

from PIL import Image

from module_platform.data.errors import Invalid, ModuleMistake, NotAvailable, NotFound
from module_platform.data.session import Session
from module_platform.data.values import parse
from module_platform.exchange import exports, sheets
from module_platform.exchange import sheets as sheets_module
from module_platform.files import store
from module_platform.files.extract import Unreadable, sections
from module_platform.files.photos import FORMATS as PICTURES
from module_platform.files.store import FileRef
from module_platform.graph.knowledge import Ref
from module_platform.manifest.models import FieldSpec, Option
from module_platform.sdk.ai import VALUE_TYPES
from module_platform.sdk.outside import Call, answered, text_of
from module_platform.settings import load_settings

log = logging.getLogger(__name__)

MODES = ("fast", "standard", "verified")
_STATE = "select props ->> 'text' as state from graph.node where id = %s"
_PASSAGES = (
    "select text from graph.node where kind = 'passage' and props ->> 'document' = %s "
    "order by (props ->> 'n')::int"
)
_KEPT = "select answer from platform.file_reading where file = %s and key = %s"
_INFO = """
select f.id::text, f.name, f.mime, f.size, f.width, f.height, f.taken_at, f.uploaded_at,
       f.uploaded_by::text, f.latitude, f.longitude
from platform.file f where f.id = %s
"""
NO_TEXT = (
    "Aus der Datei „{name}“ liest die App keinen Text heraus. Bei Fotos, Scans und Office-Dateien "
    "hilft das Auslesen."
)
SCHEMA_TYPES = {
    "text": {"type": ["string", "null"]},
    "longtext": {"type": ["string", "null"]},
    "int": {"type": ["integer", "null"]},
    "decimal": {"type": ["number", "null"]},
    "money": {"type": ["number", "null"], "description": "an amount in euros"},
    "percent": {"type": ["number", "null"], "description": "a percentage, 19 for 19 %"},
    "bool": {"type": ["boolean", "null"]},
    "date": {"type": ["string", "null"], "format": "date"},
}


def _ref(about: Mapping[str, Any]) -> Ref:
    entity = getattr(about, "entity", "")
    if not entity or not about.get("id"):
        raise ModuleMistake("`about` must be a record read or written through ctx.records.")
    return Ref(entity, about["id"])


# `ctx.files`: the files of the records the context may see. Module code makes and keeps files
# on a record (shown among its files, opened and downloaded like any upload), reads the rows of
# a table someone uploaded, the text the job process read out of PDFs and text files (`text`),
# and fields read out of photos, scans and PDFs by the documents service (`read`, with the
# organization's model; kept per file and question). Every file is read and kept with the
# context's rights.
class Files:
    def __init__(self, session: Session, module: str) -> None:
        self._session, self._module = session, module

    # The files of a record the context may see, newest first: `{"id", "name", "size", "mime", …}`,
    # each ready for `ctx.mail.send(files=…)`, `zip` or `Document.images`; with `photos` only
    # pictures (JPEG, PNG). A module that declares `photos: {position: …}` also gets `latitude`
    # and `longitude` where a photo has them.
    def of(self, about: Mapping[str, Any], *, photos: bool = False) -> list[dict[str, Any]]:
        return [
            file
            for file in store.documents(self._session, _ref(about))
            if not photos or file["mime"] in PICTURES
        ]

    # Keeps `content` as a file named `name` on the record; the ending says the kind (one of
    # platform.yaml `files.kinds`). Returns `{"id", "name", "size", "mime"}`. Without a record
    # the file is the person's alone (a month's export): an action that returns it hands it to
    # them for download at once.
    def save(
        self, name: str, content: bytes | str, about: Mapping[str, Any] | None = None
    ) -> dict[str, Any]:
        data = content.encode("utf-8") if isinstance(content, str) else content
        if not isinstance(data, bytes):
            raise ModuleMistake("ctx.files.save takes the file's content as bytes or text.")
        if about is None:
            if not self._session.person:
                raise ModuleMistake("A file without a record belongs to a person; here is none.")
            return store.upload(self._session, name, BytesIO(data), (), "me")
        return store.upload(self._session, name, BytesIO(data), [_ref(about)])

    # An Excel file: `columns` are the headings, `rows` the values in the same order; numbers
    # stay numbers and days days, so that the file calculates.
    def spreadsheet(
        self,
        name: str,
        columns: Sequence[str],
        rows: Sequence[Sequence[Any]],
        about: Mapping[str, Any] | None,
        sheet: str | None = None,
    ) -> dict[str, Any]:
        _same_width(columns, rows)
        formats = [
            sheets.Column(heading, exports.NUMBER_FORMATS.get(_kind(rows, index)))
            for index, heading in enumerate(columns)
        ]
        zone = self._session.setup.zone
        local = [[_local(value, zone) for value in row] for row in rows]
        content = sheets.xlsx(sheet or name, formats, local)
        return self.save(_ending(name, "xlsx"), content, about)

    # An Excel workbook of several sheets with fixed cells, formulas (`"=SUM(B2:B9)"`), their
    # fonts, fills, borders, alignment and number formats, and each sheet's widths, heights, hidden
    # rows, merged cells, view and print setup (docs/SDK.md, "Files"); `font` is the font of every
    # cell that names none.
    def workbook(
        self,
        name: str,
        sheets: Sequence[Mapping[str, Any]],
        about: Mapping[str, Any] | None,
        font: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        if not sheets or not all(isinstance(sheet, Mapping) for sheet in sheets):
            raise ModuleMistake("ctx.files.workbook takes a list of sheets, each a dict.")
        try:
            content = sheets_module.workbook(sheets, font)
        except (ValueError, KeyError, TypeError) as error:
            raise ModuleMistake(f"ctx.files.workbook: {error}") from error
        return self.save(_ending(name, "xlsx"), content, about)

    # A CSV file the way German programs read it (`;`, 1234,5, 31.12.2026), or with another
    # separator; UTF-8 with the mark Excel looks for.
    def csv(
        self,
        name: str,
        columns: Sequence[str],
        rows: Sequence[Sequence[Any]],
        about: Mapping[str, Any] | None,
        separator: str = ";",
    ) -> dict[str, Any]:
        _same_width(columns, rows)
        written = [[exports.text(value) for value in row] for row in rows]
        content = sheets.csv_file(list(columns), written, separator, "utf-8-sig")
        return self.save(_ending(name, "csv"), content, about)

    # Several files the context may see in one ZIP kept on the record.
    def zip(
        self, name: str, files: Sequence[FileRef], about: Mapping[str, Any] | None
    ) -> dict[str, Any]:
        most = load_settings().files.zip_most
        if not files or len(files) > most:
            raise ModuleMistake(f"ctx.files.zip takes 1 to {most} files.")
        packed = BytesIO()
        with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as archive:
            for file in files:
                found, path = self._find(file, "ctx.files.zip")
                archive.write(path, found["name"])
        return self.save(_ending(name, "zip"), packed.getvalue(), about)

    # The rows of an uploaded CSV or Excel file, each a dict of heading -> value as the file
    # holds it (text, numbers, days).
    def rows(self, file: FileRef) -> list[dict[str, sheets.Cell]]:
        found, path = self._find(file, "ctx.files.rows")
        table = sheets.read(path, found["mime"], load_settings().exchange.imports.max_rows)
        return [dict(zip(table.header, cells, strict=True)) for _, cells in table.rows]

    # Every line of an uploaded CSV or Excel file as it stands, each a list of its cells: for a
    # report another program printed into a sheet (no one line of headings, a customer's name
    # above its lines), which `rows` cannot tell apart.
    def grid(self, file: FileRef) -> list[list[sheets.Cell]]:
        found, path = self._find(file, "ctx.files.grid")
        return sheets.grid(path, found["mime"], load_settings().exchange.imports.max_rows)

    # One file this step may see, as `of` tells it (its name, kind, size, a photo's size, when
    # and, for a module that declares `photos: {position: …}`, where it was taken).
    def info(self, file: FileRef) -> dict[str, Any]:
        found, _ = self._find(file, "ctx.files.info")
        row = self._session.execute(_INFO, (found["id"],)).fetchone()
        manifest = self._session.setup.schema.manifests.get(self._module)
        hidden = () if manifest and manifest.photos else ("latitude", "longitude")
        return {key: value for key, value in row.items() if key not in hidden}

    def text(self, file: FileRef) -> str:
        found, path = self._find(file, "ctx.files.text")
        system = self._session.as_system()
        state = system.execute(_STATE, (f"document:{found['id']}",)).fetchone()
        if state and state["state"] == "pending":
            return self._read_now(found, path)
        if not state or state["state"] != "read":
            raise NotAvailable(NO_TEXT.format(name=found["name"]))
        rows = system.execute(_PASSAGES, (f"document:{found['id']}",))
        return "\n\n".join(row["text"] for row in rows)

    # A file the job process has not read yet is read here, as that process will read it: a
    # step that follows an upload does not wait for it.
    def _read_now(self, found: Mapping[str, Any], path: Path) -> str:
        try:
            return "\n\n".join(text for _, text in sections(path, found["mime"]) if text)
        except Unreadable:
            raise NotAvailable(NO_TEXT.format(name=found["name"])) from None

    def read(
        self,
        file: FileRef,
        task: str,
        answer: Mapping[str, Any],
        *,
        rules: Sequence[str] = (),
        mode: str = "standard",
    ) -> dict[str, Any]:
        found, _ = self._find(file, "ctx.files.read")
        if mode not in MODES:
            raise ModuleMistake(f"ctx.files.read: `mode` is one of {', '.join(MODES)}.")
        asked = Call.of(
            "file.read",
            self._module,
            file=found["id"],
            name=found["name"],
            mime=found["mime"],
            hash=found["hash"],
            task=text_of(task, "task", "ctx.files.read"),
            schema=answer_schema(answer),
            rules=[text_of(rule, "rules", "ctx.files.read") for rule in rules],
            mode=mode,
        )
        kept = self._session.execute(_KEPT, (found["id"], asked.key)).fetchone()
        reading = kept["answer"] if kept else answered(asked, "ctx.files.read")
        return {
            "data": typed(answer, reading.get("data") or {}),
            "doubts": [
                {"field": doubt.get("path"), "kind": doubt.get("kind"), "note": doubt.get("note")}
                for doubt in reading.get("doubts") or []
            ],
            "needs_review": bool(reading.get("needs_review")),
        }

    # Whether `file` is the organization's logo (`ctx.organization["logo"]`, "" while it has none).
    def is_logo(self, file: FileRef) -> bool:
        given = file.get("id") if isinstance(file, Mapping) else file
        return str(given or "") == self._session.organization()["logo"]

    # The organization's logo to draw, its file and where it lies, or None where it has none or the
    # file is gone or no longer reads as a picture: a logo never stops a document.
    def logo(self, file: FileRef) -> tuple[dict[str, Any], Path] | None:
        if not file:
            return None
        try:
            found, path = self._find(file, "the organization's logo")
            with Image.open(path) as picture:
                picture.load()
                readable = picture.format in ("PNG", "JPEG")
        except (NotFound, ModuleMistake, OSError) as problem:
            log.warning("The logo %s cannot be drawn (%r); documents go without it.", file, problem)
            return None
        if not readable:
            log.warning("The logo %s is no PNG or JPEG; documents go without it.", file)
            return None
        return found, Path(path)

    # The file as this step may see it (by its audience and the records it is attached to) and
    # where it lies; a look on the way, not an opening the activity log keeps.
    def _find(self, file: FileRef, member: str) -> tuple[dict[str, Any], Any]:
        return store.find(self._session, store.named(file, member), quiet=True)


def _ending(name: str, ending: str) -> str:
    return name if name.lower().endswith(f".{ending}") else f"{name}.{ending}"


def _same_width(columns: Sequence[str], rows: Sequence[Sequence[Any]]) -> None:
    if any(len(row) != len(columns) for row in rows):
        raise ModuleMistake("Every row of a file's table needs a value for every column.")


# How a column's days are shown in Excel, by the first value that is one.
def _kind(rows: Sequence[Sequence[Any]], index: int) -> str:
    for row in rows:
        value = row[index]
        if isinstance(value, datetime):
            return "datetime"
        if isinstance(value, date):
            return "date"
    return ""


# Excel knows no time zones: a moment is written as the organization's local time.
def _local(value: Any, zone: Any) -> Any:
    if isinstance(value, datetime) and value.tzinfo:
        return value.astimezone(zone).replace(tzinfo=None)
    return value


# The answer's keys as JSON Schema for the documents service: each a kind of `ctx.ai.ask`, a list
# of allowed texts, or a list of rows given as one dict of kinds (`[{"article": "text"}]`).
def answer_schema(answer: Mapping[str, Any]) -> dict[str, Any]:
    if not isinstance(answer, Mapping) or not answer:
        raise ModuleMistake(
            "ctx.files.read needs `answer`: the keys with their kind, such as "
            '{"number": "text", "total": "money", "lines": [{"article": "text", "amount": '
            '"decimal"}]}.'
        )
    return {
        "type": "object",
        "properties": {key: _schema_of(key, kind) for key, kind in answer.items()},
        "required": list(answer),
    }


def _schema_of(key: str, kind: Any) -> dict[str, Any]:
    if isinstance(kind, str) and kind in SCHEMA_TYPES:
        return SCHEMA_TYPES[kind]
    if isinstance(kind, list | tuple) and len(kind) == 1 and isinstance(kind[0], Mapping):
        return {"type": "array", "items": answer_schema(kind[0])}
    if isinstance(kind, list | tuple) and kind and all(isinstance(o, str) for o in kind):
        return {"type": ["string", "null"], "enum": [*kind, None]}
    raise ModuleMistake(
        f"ctx.files.read: the kind of `{key}` must be one of {', '.join(VALUE_TYPES)}, a list of "
        "the texts that may be answered, or a list with one dict of kinds for rows."
    )


# The service's answer typed like field values; a value that does not fit is left out (None).
def typed(answer: Mapping[str, Any], data: Mapping[str, Any]) -> dict[str, Any]:
    return {key: _typed(key, kind, data.get(key)) for key, kind in answer.items()}


def _typed(key: str, kind: Any, value: Any) -> Any:
    if isinstance(kind, list | tuple) and len(kind) == 1 and isinstance(kind[0], Mapping):
        return [typed(kind[0], row) for row in value or [] if isinstance(row, Mapping)]
    spec = (
        FieldSpec(type="choice", options=tuple(Option(value=o, label=o) for o in kind))
        if isinstance(kind, list | tuple)
        else FieldSpec(type=kind)
    )
    try:
        return parse(key, spec, value)
    except Invalid:
        return None
