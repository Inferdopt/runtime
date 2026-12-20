from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, time
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from psycopg import sql

from module_platform.data.errors import DataError, Forbidden, Invalid, NotAvailable, NotFound
from module_platform.data.query import ID_TYPES
from module_platform.data.records import Records, titles
from module_platform.data.schema import PLATFORM_TARGETS, EntityInfo
from module_platform.data.session import Session, Step
from module_platform.data.values import label, parse
from module_platform.exchange import pdf, sheets
from module_platform.exchange.exports import text
from module_platform.files import store
from module_platform.jobs import work as jobs
from module_platform.manifest.models import NUMERIC_TYPES, FieldSpec
from module_platform.sdk.jobs import Again, Job
from module_platform.settings import load_settings

if TYPE_CHECKING:
    from module_platform.runtime.state import Runtime

# A person brings records in from a CSV, Excel or PDF file (or rows a connection read): the
# columns are matched to fields (suggested by their headings, changed by the person), each value
# is read like typed input (a date as 31.12.2026, an amount as 1.234,50 €, a choice by its label,
# a reference by the title or number of a record the person sees), each row is written as the
# person, with their rights and the entity's rules. A workbook's sheet is the one whose headings
# name most fields (or the one asked for), the headings may stand below a title. A PDF is read by
# the model behind the gateway (exchange/pdf.py), each value with its page and line. A row whose
# key (or, without one, whose every value) an earlier row of the file has already is refused as
# doubled. The preview tries the rows and takes everything back, a changed record with what it
# held before; the import runs in the job process in steps (jobs/work.py) and keeps what it made
# and what it changed, so that the whole import can be taken back (`undo`).
TRUE = frozenset({"ja", "j", "x", "yes", "y", "true", "wahr", "1"})
FALSE = frozenset({"nein", "n", "no", "false", "falsch", "0", "-"})
_DATES = ("%d.%m.%Y", "%d.%m.%y", "%Y-%m-%d", "%d/%m/%Y", "%d.%m.%Y %H:%M", "%d.%m.%Y %H:%M:%S")
_MOMENTS = ("%d.%m.%Y %H:%M", "%d.%m.%Y %H:%M:%S", "%d.%m.%y %H:%M", "%d.%m.%Y", "%Y-%m-%d")
_NOT_A_NUMBER = re.compile("[€%\\s\u00a0\u202f]")
_ENGLISH = re.compile(r"^[-+]?\d{1,3}(,\d{3})+\.\d+$")
_GROUPED = re.compile(r"^[-+]?\d{1,3}(\.\d{3})+$")
_UMLAUTS = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"})
OUTCOMES = ("created", "updated", "unchanged", "refused")
# the tables read last, by file, sheet and entity: steps of one import read the file once, a PDF
# goes to the model once
_READ: dict[str, sheets.Table] = {}
_READ_KEPT = 4
TWIN = "Doppelt: steht schon in Zeile {line}."
UNDONE = "Rückgängig gemacht: {told}"
NOT_UNDONE = "Diesen Import kannst du nicht mehr rückgängig machen."
NO_KEY = "„{name}“ ist kein Feld, das ein Import füllt."


class _TakenBack(Exception):
    pass


@dataclass(frozen=True)
class Outcome:
    line: int
    outcome: str
    reason: str | None = None
    field: str | None = None
    values: Mapping[str, Any] | None = None
    # a changed record: its id and what the changed fields held before
    record_id: str | None = None
    before: Mapping[str, Any] | None = None


# The fields a file may fill for this person: the declared ones, else every field people write;
# never one hidden from them.
def importable(session: Session, info: EntityInfo) -> dict[str, FieldSpec]:
    spec = info.spec.importing
    if spec is None:
        raise NotFound("In diese Liste lässt sich nichts importieren.")
    named = spec.fields or [
        name
        for name, field_spec in info.fields.items()
        if not (field_spec.computed or field_spec.auto or field_spec.readonly)
        and field_spec.type != "file"
    ]
    hidden = session.access(info).hidden
    return {name: info.fields[name] for name in named if name not in hidden}


# „Kundennr.“ and „Kundennummer“, „Straße“ and „Strasse“ compare equal.
def normal(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text.lower().translate(_UMLAUTS))
    plain = "".join(character for character in folded if character.isalnum())
    return re.sub(r"nr$", "nummer", plain)


# Which field each column most likely fills: its heading is the field's label or name (upper or
# lower case, umlauts and signs aside), or holds it or is held by it; each field once.
def suggested(header: Sequence[str], fields: Mapping[str, FieldSpec]) -> dict[int, str]:
    words = {normal(label(name, spec)): name for name, spec in fields.items()}
    words |= {normal(name): name for name in fields}
    taken: dict[int, str] = {}
    for index, heading in enumerate(header):
        found = words.get(normal(heading))
        if found and found not in taken.values():
            taken[index] = found
    for index, heading in enumerate(header):
        said = normal(heading)
        near = {
            name
            for word, name in words.items()
            if len(word) >= 3 and len(said) >= 3 and (word in said or said in word)
        }
        free = near - set(taken.values())
        if index not in taken and len(free) == 1:
            taken[index] = free.pop()
    # „Netto (EUR)“ fills „Betrag netto“: a word of four letters or more they share
    words_of = {name: _words(label(name, spec)) | _words(name) for name, spec in fields.items()}
    for index, heading in enumerate(header):
        said = _words(heading)
        free = {n for n, w in words_of.items() if said & w} - set(taken.values())
        if index not in taken and len(free) == 1:
            taken[index] = free.pop()
    return dict(sorted(taken.items()))


def _words(text: str) -> set[str]:
    return {normal(word) for word in re.split(r"[^\w]+", text) if len(normal(word)) >= 4}


# The mapping a person sent, checked: column number -> field, every field at most once.
def checked_mapping(
    given: Any, header: Sequence[str], fields: Mapping[str, FieldSpec]
) -> dict[int, str]:
    if not isinstance(given, Mapping):
        raise Invalid("Es fehlt, welche Spalte in welches Feld gehört.", field="mapping")
    mapping: dict[int, str] = {}
    for column, name in given.items():
        if name in (None, ""):
            continue
        index = int(column) if str(column).isdigit() else -1
        if not 0 <= index < len(header) or name not in fields:
            raise Invalid("Diese Zuordnung von Spalten und Feldern passt nicht.", field="mapping")
        if name in mapping.values():
            spec = fields[name]
            raise Invalid(
                f"„{label(name, spec)}“ ist zwei Spalten zugeordnet; nimm eine davon.",
                field="mapping",
            )
        mapping[index] = name
    if not mapping:
        raise Invalid("Ordne mindestens eine Spalte einem Feld zu.", field="mapping")
    return mapping


# Finds records the person sees by what a file says about them: their id, their title, or a
# unique text field (a customer number), each looked up once per import.
@dataclass
class Lookups:
    session: Session
    most: int
    found: dict[str, dict[str, list[str]]] = field(default_factory=dict)

    def record(self, target: str, said: str) -> str:
        if target not in self.found:
            self.found[target] = self._names(target)
        try:
            return str(UUID(said))
        except ValueError:
            pass
        matches = self.found[target].get(normal(said), [])
        if len(set(matches)) > 1:
            raise ValueError(f"mehrere Einträge heißen „{said}“")
        if not matches:
            raise ValueError(f"„{said}“ gibt es nicht oder du darfst es nicht sehen")
        return matches[0]

    def _names(self, target: str) -> dict[str, list[str]]:
        if target == "platform.person":
            rows = self.session.execute(
                "select id::text, name, email from platform.person where active"
            ).fetchall()
            return _by_words(
                [(row["id"], said) for row in rows for said in (row["name"], row["email"])]
            )
        info = self.session.setup.schema.entities[target]
        unique = [n for n, s in info.fields.items() if s.unique and s.type == "text"]
        hidden = self.session.access(info).hidden
        shown = [name for name in unique if name not in hidden]
        statement = sql.SQL("select id::text as id{} from {} order by id limit %s").format(
            sql.SQL("").join(sql.SQL(", {}").format(sql.Identifier(n)) for n in shown), info.table
        )
        rows = self.session.execute(statement, (self.most,)).fetchall()
        named = titles(self.session, target, [row["id"] for row in rows])
        pairs = [(row["id"], named.get(row["id"], "")) for row in rows]
        pairs += [(row["id"], row[name]) for row in rows for name in shown if row[name]]
        return _by_words(pairs)


def _by_words(pairs: Sequence[tuple[str, str]]) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {}
    for record_id, said in pairs:
        if said:
            found.setdefault(normal(str(said)), []).append(record_id)
    return found


# One cell as the value of a field, read the way people write it; a sentence when it cannot be.
def read_cell(
    session: Session, name: str, spec: FieldSpec, cell: sheets.Cell, lookups: Lookups
) -> Any:
    if cell is None or (isinstance(cell, str) and not cell.strip()):
        return None
    reader = _READERS.get(spec.type)
    try:
        value = reader(session, spec, cell, lookups) if reader else _plain(cell)
    except ValueError as wrong:
        said = str(wrong)
        if said:
            raise Invalid(f"„{label(name, spec)}“: {said}.", field=name) from None
        value = _plain(cell)
    return parse(name, spec, value)


def _plain(cell: sheets.Cell) -> sheets.Cell:
    if isinstance(cell, float) and cell.is_integer():
        return str(int(cell))
    if isinstance(cell, int | float | Decimal) and not isinstance(cell, bool):
        return str(cell)
    if isinstance(cell, datetime | date):
        return cell.strftime("%d.%m.%Y")
    return cell.strip() if isinstance(cell, str) else cell


# A number as Germans write it: 1.234,50 and 1.234 (a thousand); 2,480.00 is written the English
# way and refused rather than read as 2,48.
def _number(session: Session, spec: FieldSpec, cell: sheets.Cell, lookups: Lookups) -> Any:
    if isinstance(cell, int | float | Decimal) and not isinstance(cell, bool):
        return Decimal(str(cell))
    said = _NOT_A_NUMBER.sub("", str(cell))
    if _ENGLISH.match(said):
        raise ValueError(f"unklar geschrieben ({cell.strip() if isinstance(cell, str) else cell})")
    return said.replace(".", "") if _GROUPED.match(said) else said


def _yes_no(session: Session, spec: FieldSpec, cell: sheets.Cell, lookups: Lookups) -> bool:
    if isinstance(cell, bool):
        return cell
    said = normal(str(cell))
    if said in TRUE or said in FALSE:
        return said in TRUE
    raise ValueError("Ja oder Nein, bitte")


def _day(session: Session, spec: FieldSpec, cell: sheets.Cell, lookups: Lookups) -> date:
    if isinstance(cell, datetime):
        return cell.date()
    if isinstance(cell, date):
        return cell
    said = str(cell).strip()
    return _first(_DATES, said, f"„{said}“ ist kein Datum, das es gibt (so: 31.12.2026)").date()


def _moment(session: Session, spec: FieldSpec, cell: sheets.Cell, lookups: Lookups) -> datetime:
    zone = session.setup.zone
    if isinstance(cell, datetime):
        return cell if cell.tzinfo else cell.replace(tzinfo=zone)
    if isinstance(cell, date):
        return datetime(cell.year, cell.month, cell.day, tzinfo=zone)
    found = _first(_MOMENTS, str(cell).strip(), "kein Zeitpunkt, der sich lesen lässt")
    return found.replace(tzinfo=zone)


def _first(forms: Sequence[str], text: str, problem: str) -> datetime:
    for form in forms:
        try:
            return datetime.strptime(text, form)
        except ValueError:
            continue
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        raise ValueError(problem) from None


def _choice(session: Session, spec: FieldSpec, cell: sheets.Cell, lookups: Lookups) -> str:
    said = normal(str(cell))
    for option in spec.options:
        if said in (normal(option.value), normal(option.label)):
            return option.value
    labels = " oder ".join(f"„{option.label}“" for option in spec.options)
    raise ValueError(f"nur {labels} gehen")


def _linked(session: Session, spec: FieldSpec, cell: sheets.Cell, lookups: Lookups) -> str:
    return lookups.record(PLATFORM_TARGETS.get(spec.type) or spec.to, str(_plain(cell)))


_READERS: dict[str, Callable[[Session, FieldSpec, sheets.Cell, Lookups], Any]] = {
    **dict.fromkeys(NUMERIC_TYPES, _number),
    "bool": _yes_no,
    "date": _day,
    "datetime": _moment,
    "choice": _choice,
    **dict.fromkeys(ID_TYPES - {"file"}, _linked),
}


# One row written as the person: found again by the declared key and changed where it differs,
# else added (also a row that leaves the key empty: a new record without a number yet).
def write_row(
    records: Records, key: Sequence[str], values: Mapping[str, Any]
) -> tuple[str, str | None, dict[str, Any] | None]:
    if key and all(values.get(name) is not None for name in key):
        found = records.list({name: values[name] for name in key}, limit=2)
        if len(found) > 1:
            raise Invalid("Dazu passen mehrere Einträge; die Zeile ist nicht eindeutig.")
        if found:
            changed = {n: v for n, v in values.items() if not _same(v, found[0].get(n))}
            if not changed:
                return "unchanged", found[0]["id"], None
            before = {name: found[0].get(name) for name in changed}
            return "updated", records.update(found[0]["id"], changed)["id"], before
    return "created", records.create(dict(values))["id"], None


# A value as read and as stored compare equal: 1234.5 and „1234.50“, a day and its ISO text.
def _same(given: Any, stored: Any) -> bool:
    if given == stored:
        return True
    if given is None or stored is None:
        return False
    try:
        return Decimal(str(given)) == Decimal(str(stored))
    except ArithmeticError:
        return str(given) == str(stored)


def _row(
    session: Session,
    records: Records,
    key: Sequence[str],
    fields: Mapping[str, FieldSpec],
    mapping: Mapping[int, str],
    lookups: Lookups,
    line: int,
    cells: Sequence[sheets.Cell],
    twin: int | None = None,
) -> Outcome:
    values: dict[str, Any] = {}
    try:
        with session.savepoint():
            values = {
                name: read_cell(session, name, fields[name], cells[index], lookups)
                for index, name in mapping.items()
            }
            if twin is not None:
                return Outcome(line, "refused", TWIN.format(line=twin), None, values)
            outcome, record_id, before = write_row(records, key, values)
    except DataError as refused:
        return Outcome(line, "refused", refused.message, refused.field, values or None)
    return Outcome(line, outcome, values=values, record_id=record_id, before=before)


# The rows an earlier row of the file has already, each with that row's line: the same key, or
# without a key (or one not taken from the file) the same values in every column taken.
def twins(
    rows: Sequence[tuple[int, Sequence[sheets.Cell]]],
    mapping: Mapping[int, str],
    key: Sequence[str],
) -> dict[int, int]:
    columns = {name: index for index, name in mapping.items()}
    keyed = [columns[name] for name in key if name in columns] if key else []
    compared = keyed if key and len(keyed) == len(key) else sorted(mapping)
    first: dict[tuple[str, ...], int] = {}
    found: dict[int, int] = {}
    for line, cells in rows:
        said = tuple(normal(_said(cells[index])) for index in compared)
        if not any(said):
            continue
        if said in first:
            found[line] = first[said]
        else:
            first[said] = line
    return found


# The table of an uploaded file for this entity: a workbook's sheet asked for (else the one that
# fits best), a PDF as the model read it (once; its cost the organization's, in the activity log).
def _table(
    session: Session, file_id: str, info: EntityInfo, fields: Mapping[str, FieldSpec],
    sheet: str | None = None,
) -> tuple[dict[str, Any], sheets.Table]:  # fmt: skip
    file, path = store.find(session, file_id, quiet=True)
    tunables = load_settings().exchange.imports
    reading = file["mime"] == sheets.PDF
    known = f"{file['hash']}:{sheet or ''}:{info.key if reading else ''}"
    if known not in _READ:
        if reading:
            read = pdf.read(path.read_bytes(), info.spec.label, fields, tunables.pdf)
            module, entity = info.module, info.name
            spent = {"model": read.model, "input_tokens": read.input_tokens,
                     "output_tokens": read.output_tokens, "name": file["name"]}  # fmt: skip
            session.record(Step("import.read", module, entity, attrs=spent))
            _READ[known] = read.table
        else:
            fit = _fit(fields)
            _READ[known] = sheets.read(path, file["mime"], tunables.max_rows, fit, sheet)
        while len(_READ) > _READ_KEPT:
            _READ.pop(next(iter(_READ)))
    return file, _READ[known]


# How well a row of headings names the fields: the columns it matches.
def _fit(fields: Mapping[str, FieldSpec]) -> Callable[[list[str]], int]:
    return lambda texts: len(suggested(texts, fields))


# Rows a connection (or a module's code) read, as a table: a column per key of the rows.
def given_table(rows: Any) -> sheets.Table:
    if not isinstance(rows, list) or not rows or not all(isinstance(r, Mapping) for r in rows):
        raise Invalid("Es fehlen die Zeilen, die übernommen werden sollen.", field="rows")
    most = load_settings().exchange.imports.max_rows
    if len(rows) > most:
        raise Invalid(sheets.TOO_LONG.format(most=most), field="rows")
    header = list(dict.fromkeys(str(name) for row in rows for name in row))
    lines = [(n, [_cell(row.get(name)) for name in header]) for n, row in enumerate(rows, 1)]
    return sheets.Table(header, lines)


def _cell(value: Any) -> sheets.Cell:
    if value is None or isinstance(value, str | int | float | Decimal | date | bool):
        return value
    return str(value)


# A table kept with an import (rows given, a PDF read) as JSON, and back.
def _kept(table: sheets.Table) -> dict[str, Any]:
    return {
        "header": table.header,
        "rows": [
            [line, [_said(cell) if cell is not None else None for cell in cells]]
            for line, cells in table.rows
        ],
        "spots": {
            str(n): [[s.page, s.line] if s else None for s in found]
            for n, found in table.spots.items()
        },
    }


def _unkept(kept: Mapping[str, Any]) -> sheets.Table:
    spots = {
        int(n): [sheets.Spot(*s) if s else None for s in found]
        for n, found in (kept.get("spots") or {}).items()
    }
    rows = [(line, cells) for line, cells in kept["rows"]]
    return sheets.Table(kept["header"], rows, spots=spots)


# The key rows are found again by: the one asked for (field names), else the entity's declared one.
def _key(info: EntityInfo, fields: Mapping[str, FieldSpec], given: Any) -> list[str]:
    if given in (None, "", []):
        return list(info.spec.importing.key)
    names = [given] if isinstance(given, str) else given
    if not isinstance(names, list):
        raise Invalid("Der Schlüssel ist nicht richtig angegeben.", field="key")
    for name in names:
        if name not in fields:
            raise Invalid(NO_KEY.format(name=name), field="key")
    return list(names)


def _entity(session: Session, module: str, entity: str) -> EntityInfo:
    info = session.setup.schema.entities.get(f"{module}.{entity}")
    if info is None:
        raise NotFound
    return info


# What the file holds and what would happen to its rows: the columns with a few values each and
# the field each would fill, and the rows tried as the person, everything taken back afterwards.
def preview(
    session: Session,
    module: str,
    entity: str,
    file_id: str | None,
    given: Any = None,
    *,
    sheet: str | None = None,
    key: Any = None,
    rows: Any = None,
) -> dict[str, Any]:
    tunables = load_settings().exchange.imports
    info = _entity(session, module, entity)
    fields = importable(session, info)
    records = Records(session, info)
    if not session.access(info).create:
        raise Forbidden(f"Du darfst {info.spec.label.many} nicht anlegen.")
    if rows is not None:
        file, table = {"id": None, "name": None, "mime": None}, given_table(rows)
    else:
        file, table = _table(session, str(file_id or ""), info, fields, sheet)
    mapping = (
        suggested(table.header, fields)
        if given is None
        else checked_mapping(given, table.header, fields)
    )
    key = _key(info, fields, key)
    lookups = Lookups(session, tunables.known_titles)
    tried = table.rows[: tunables.checked_rows]
    doubled = twins(tried, mapping, key)
    outcomes: list[Outcome] = []
    befores: dict[int, dict[str, Any]] = {}
    try:
        with session.savepoint():
            for line, cells in tried:
                found = _row(
                    session, records, key, fields, mapping, lookups, line, cells, doubled.get(line)
                )
                outcomes.append(found)
                if found.before is not None:
                    befores[line] = _before(session, found.before, fields)
            raise _TakenBack
    except _TakenBack:
        pass
    counts = {name: sum(o.outcome == name for o in outcomes) for name in OUTCOMES}
    shown = {o.line for o in outcomes[: tunables.shown_rows]}
    columns_of = {name: index for index, name in mapping.items()}
    return {
        "file": {"id": file["id"], "name": file["name"]},
        "kind": "pdf" if file["mime"] == sheets.PDF else "rows" if rows is not None else "table",
        "sheets": list(table.sheets),
        "sheet": table.sheet,
        "rows": len(table.rows),
        "checked": len(tried),
        "key": list(key),
        "columns": [
            {
                "index": index,
                "header": heading,
                "samples": [_said(cells[index]) for _, cells in table.rows[:3]],
                "field": mapping.get(index),
            }
            for index, heading in enumerate(table.header)
        ],
        "fields": [
            {"name": name, "label": label(name, spec), "type": spec.type, "required": spec.required}
            for name, spec in fields.items()
        ],
        "counts": counts,
        "lines": [
            {
                "line": o.line,
                "outcome": o.outcome,
                "reason": o.reason,
                "field": o.field,
                "cells": [_said(cell) for cell in dict(tried)[o.line]],
                "values": _shown(o.values, fields, mapping, dict(tried)[o.line]),
                **({"before": befores[o.line]} if o.line in befores else {}),
                **({"spots": _spots(table, o.line, columns_of)} if table.spots else {}),
            }
            for o in outcomes
            if o.line in shown or o.outcome in ("refused", "updated")
        ][: tunables.shown_rows + tunables.refusals_kept],
    }


# What a changed record's fields held before, as the preview shows a value: a link by its title.
def _before(
    session: Session, before: Mapping[str, Any], fields: Mapping[str, FieldSpec]
) -> dict[str, Any]:
    shown: dict[str, Any] = {}
    for name, value in before.items():
        spec = fields.get(name)
        if spec is not None and spec.type in ID_TYPES and spec.type != "file" and value:
            target = PLATFORM_TARGETS.get(spec.type) or spec.to
            value = titles(session, target, [str(value)]).get(str(value), value)
        shown[name] = to_text(value)
    return shown


def to_text(value: Any) -> Any:
    if isinstance(value, Decimal | date | datetime):
        return str(value) if not isinstance(value, date) else value.isoformat()
    return value


# Where each field's value of a PDF's row stands: {field: {page, line}}.
def _spots(table: sheets.Table, line: int, columns: Mapping[str, int]) -> dict[str, Any]:
    found = table.spots.get(line) or []
    return {
        name: {"page": spot.page, "line": spot.line}
        for name, index in columns.items()
        if index < len(found) and (spot := found[index]) is not None
    }


# A row as the app will hold it, so the preview can draw it in the app's own forms; a link to
# another record by the words the file found it with.
def _shown(
    values: Mapping[str, Any] | None,
    fields: Mapping[str, FieldSpec],
    mapping: Mapping[int, str],
    cells: Sequence[sheets.Cell],
) -> dict[str, Any]:
    columns = {name: index for index, name in mapping.items()}
    return {
        name: _said(cells[columns[name]]) if fields[name].type in ID_TYPES and value else value
        for name, value in (values or {}).items()
    }


# A cell as the preview shows it: written the German way, as the person would type it.
def _said(cell: sheets.Cell) -> str:
    if isinstance(cell, float) and cell.is_integer():
        cell = int(cell)
    if isinstance(cell, datetime) and cell.time() == time():
        cell = cell.date()
    return text(cell.strip() if isinstance(cell, str) else cell)


# Starts the import: the job process writes the rows as the person, step by step.
def start(
    session: Session,
    module: str,
    entity: str,
    file_id: str | None,
    given: Any,
    job_pass: str | None,
    *,
    sheet: str | None = None,
    key: Any = None,
    rows: Any = None,
) -> dict[str, Any]:
    info = _entity(session, module, entity)
    fields = importable(session, info)
    if not session.access(info).create:
        raise Forbidden(f"Du darfst {info.spec.label.many} nicht anlegen.")
    if rows is not None:
        file, table = {"id": None, "name": "Verbindung", "mime": None}, given_table(rows)
    else:
        file, table = _table(session, str(file_id or ""), info, fields, sheet)
    mapping = checked_mapping(given, table.header, fields)
    # what the job process cannot read again as it was: rows given, a PDF the model read
    kept = rows is not None or file["mime"] == sheets.PDF
    state = {
        "file": file["id"],
        "sheet": table.sheet,
        "key": _key(info, fields, key),
        **({"table": _kept(table)} if kept else {}),
        "mapping": {str(index): name for index, name in mapping.items()},
        "next": 0,
        "counts": dict.fromkeys(OUTCOMES, 0),
        "refused": [],
        "made": [],
        "was": [],
    }
    queued, _ = jobs.queue(
        session,
        "import",
        module,
        entity,
        f"{info.spec.label.many} importieren",
        state=state,
        job_pass=job_pass,
    )
    session.record(Step("import.started", module, entity, attrs={"name": file["name"]}))
    return queued


# The table of a running import: as kept with it, else read from its file again.
def _job_table(session: Session, state: Mapping[str, Any], info: EntityInfo,
               fields: Mapping[str, FieldSpec]) -> sheets.Table:  # fmt: skip
    if state.get("table"):
        return _unkept(state["table"])
    return _table(session, state["file"], info, fields, state.get("sheet"))[1]


def step(runtime: Runtime, session: Session, claimed: Mapping[str, Any], handle: Job) -> Any:
    tunables = runtime.settings.exchange.imports
    state = handle.state
    info = _entity(session, claimed["module"], claimed["name"])
    fields = importable(session, info)
    table = _job_table(session, state, info, fields)
    mapping = checked_mapping(state["mapping"], table.header, fields)
    records = Records(session, info)
    lookups = Lookups(session, tunables.known_titles)
    begin = state["next"]
    batch = table.rows[begin : begin + tunables.rows_per_step]
    key = state.get("key", info.spec.importing.key)
    # a twin is found among all rows, also those of the steps before
    doubled = twins(table.rows[: begin + len(batch)], mapping, key)
    counts = dict(state["counts"])
    refused = list(state["refused"])
    made, was = list(state.get("made") or []), list(state.get("was") or [])
    for line, cells in batch:
        if handle.cancelled:
            break
        outcome = _row(
            session, records, key, fields, mapping, lookups, line, cells, doubled.get(line)
        )
        counts[outcome.outcome] += 1
        if outcome.outcome == "created":
            made.append(outcome.record_id)
        if outcome.outcome == "updated":
            was.append({"id": outcome.record_id, "before": to_json_values(outcome.before)})
        if outcome.outcome == "refused" and len(refused) < tunables.refusals_kept:
            refused.append({"line": line, "reason": outcome.reason, "field": outcome.field})
    done = begin + len(batch)
    handle.progress(done, len(table.rows), _told(counts))
    kept = {**state, "next": done, "counts": counts, "refused": refused, "made": made, "was": was}
    if done < len(table.rows) and not handle.cancelled:
        return Again(kept)
    handle.state = kept
    undoable = bool(made or was)
    return {"message": _told(counts), "counts": counts, "refused": refused, "undo": undoable}


def to_json_values(values: Mapping[str, Any] | None) -> dict[str, Any]:
    return {name: to_text(value) for name, value in (values or {}).items()}


_UNDO_JOB = """
select j.id::text, j.kind, j.module, j.name, j.status, j.state, j.result, j.message,
       j.person::text
from platform.job j where j.id = %s for update
"""


# Takes a finished import back as a whole, as the person who started it: the records it made go,
# the ones it changed get back what they held. Once only.
def undo(session: Session, job_id: str) -> dict[str, Any]:
    job = session.execute(_UNDO_JOB, (job_id,)).fetchone()
    if job is None or job["kind"] != "import":
        raise NotFound
    result = job["result"] or {}
    if job["status"] != "done" or not result.get("undo") or job["person"] != session.actor:
        raise NotAvailable(NOT_UNDONE)
    info = _entity(session, job["module"], job["name"])
    records = Records(session, info)
    state = job["state"] or {}
    gone = back = 0
    for record_id in reversed(state.get("made") or []):
        try:
            with session.savepoint():
                records.delete(record_id)
                gone += 1
        except NotFound:
            continue
    for changed in reversed(state.get("was") or []):
        try:
            with session.savepoint():
                records.update(changed["id"], dict(changed["before"]))
                back += 1
        except NotFound:
            continue
    told = UNDONE.format(told=f"{gone} entfernt, {back} zurückgesetzt.")
    session.execute(
        "update platform.job set result = result || %s::jsonb, message = %s where id = %s",
        ('{"undo": false, "undone": true}', told, job_id),
    )
    module, entity = info.module, info.name
    done = {"removed": gone, "restored": back, "message": told}
    session.record(Step("import.undone", module, entity, attrs=done))
    return {"removed": gone, "restored": back, "message": told}


def _told(counts: Mapping[str, int]) -> str:
    parts = [
        f"{counts['created']} neu",
        f"{counts['updated']} geändert",
        *([f"{counts['unchanged']} unverändert"] if counts["unchanged"] else []),
        f"{counts['refused']} abgelehnt",
    ]
    return ", ".join(parts) + "."


# A sample file read for an app that has no records yet (the workshop's live preview): the table
# the entity's import would see, each cell as a person would type it, a PDF's values with their
# page and line. Nothing is written or kept; the preview checks the rows itself (shell/mock).
def sample(
    name: str, content: bytes, manifest: Mapping[str, Any], entity: str, sheet: str | None = None
) -> dict[str, Any]:
    from module_platform.manifest.models import Manifest

    read = Manifest.model_validate(manifest)
    spec = read.entities.get(entity)
    if spec is None:
        raise NotFound(f"Eine Liste „{entity}“ gibt es in dieser App nicht.")
    fields = {
        n: f
        for n, f in spec.fields.items()
        if not (f.computed or f.auto or f.readonly) and f.type != "file"
    }
    mime = sheets.MIMES.get(name.rsplit(".", 1)[-1].lower())
    if mime is None:
        raise Invalid(sheets.UNREADABLE)
    tunables = load_settings().exchange.imports
    spent: dict[str, Any] = {}
    if mime == sheets.PDF:
        reading = pdf.read(content, spec.label, fields, tunables.pdf)
        table = reading.table
        spent = {"model": reading.model, "input_tokens": reading.input_tokens,
                 "output_tokens": reading.output_tokens}  # fmt: skip
    else:
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "sample"
            path.write_bytes(content)
            table = sheets.read(path, mime, tunables.max_rows, _fit(fields), sheet)
    kept = _kept(table)
    return {
        "kind": "pdf" if mime == sheets.PDF else "table",
        "sheets": list(table.sheets),
        "sheet": table.sheet,
        **kept,
        "spent": spent,
    }
