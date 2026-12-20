from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from zoneinfo import ZoneInfo

from module_platform.data.errors import Invalid, NotFound
from module_platform.data.query import ID_TYPES
from module_platform.data.records import Record, Records
from module_platform.data.session import Session, Step
from module_platform.data.values import display, label
from module_platform.exchange import sheets
from module_platform.manifest.models import DATE_FORMATS, FieldSpec, Layout, LayoutColumn
from module_platform.settings import load_settings

# A list as the person sees it, as a CSV or Excel file: the rows their rights and filters keep, in
# their order, every field they see (the list's columns first), fields hidden from them left out.
# And files in a declared layout (`exports:` in module.yaml): the columns, headings, number and
# date forms and fixed cells another system or a customer's form wants.

# How Excel shows a value of each type; a percent field holds the percentage (12.5), Excel the
# share (0.125).
NUMBER_FORMATS = {
    "int": "0",
    "money": '#,##0.00 "€"',
    "percent": "0.0%",
    "date": "DD.MM.YYYY",
    "datetime": "DD.MM.YYYY HH:MM",
}
_PLACEHOLDER = re.compile(r"\{([a-z][a-z0-9_]*)\}")
_UNSAFE = re.compile(r'[\\/:*?"<>|\r\n]+')


@dataclass(frozen=True)
class Made:
    name: str
    content: bytes
    mime: str


# A value as a cell: numbers as numbers, days as days, a moment in the organization's time, a
# reference by its title, a choice by its label, yes and no as words.
def cell(name: str, spec: FieldSpec, record: Mapping[str, Any], zone: ZoneInfo) -> sheets.Cell:
    value = record.get(name)
    if value is None:
        return None
    if spec.type in ID_TYPES:
        return (record.get("_refs", {}).get(name) or {}).get("title")
    if spec.options:
        return next((o.label for o in spec.options if o.value == value), value)
    if spec.type == "datetime":
        return value.astimezone(zone).replace(tzinfo=None)
    if spec.type == "bool":
        return "Ja" if value else "Nein"
    return value


# Excel calculates with a percentage as a share: 12.5 % is 0.125, shown as 12,5 %.
def excel(value: sheets.Cell, field_type: str | None) -> sheets.Cell:
    if field_type == "percent" and isinstance(value, Decimal):
        return value / 100
    return value


# A value as text in a CSV file the way German programs read it: 1234,5 and 31.12.2026.
def text(value: sheets.Cell, decimal: str = ",", day: str = "%d.%m.%Y") -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.strftime(f"{day} %H:%M")
    if isinstance(value, date):
        return value.strftime(day)
    if isinstance(value, Decimal | float | int) and not isinstance(value, bool):
        written = format(Decimal(str(value)).normalize(), "f")
        return written.replace(".", decimal)
    return str(value)


def _file_name(name: str) -> str:
    return _UNSAFE.sub(" ", name).strip()[:120] or "Export"


def _records(session: Session, module: str, entity: str) -> Records:
    info = session.setup.schema.entities.get(f"{module}.{entity}")
    if info is None or info.spec.parent:
        raise NotFound("Diese Liste gibt es nicht.")
    return Records(session, info)


def _logged(session: Session, module: str, entity: str, count: int, where: Any) -> None:
    attrs = {"results": count, "where": where or None}
    session.record(Step("list.exported", module, entity, attrs=attrs))


# The list of `entity` as CSV or Excel, with the filters of the list screen and the person.
def list_file(
    session: Session,
    module: str,
    entity: str,
    kind: str,
    *,
    columns: Sequence[str] = (),
    where: Mapping[str, Any] | None = None,
    q: str | None = None,
    sort: str = "-created_at",
    fixed: Mapping[str, Any] | None = None,
) -> Made:
    if kind not in sheets.MIMES:
        raise Invalid("Exportieren geht als CSV oder Excel (xlsx).", field="format")
    records = _records(session, module, entity)
    fields = records.fields
    names = list(dict.fromkeys([*(c for c in columns if c in fields), *fields]))
    most = load_settings().exchange.exports.max_rows
    rows = records.every(where, q, sort, fixed, most=most)
    zone = session.setup.zone
    typed = [[cell(n, fields[n], row, zone) for n in names] for row in rows]
    headers = [label(name, fields[name]) for name in names]
    info = session.setup.schema.entities[f"{module}.{entity}"]
    title = f"{info.spec.label.many} {session.today().isoformat()}"
    if kind == "xlsx":
        shown = [
            sheets.Column(h, NUMBER_FORMATS.get(fields[n].type))
            for h, n in zip(headers, names, strict=True)
        ]
        kinds = [fields[n].type for n in names]
        cells = [[excel(v, k) for v, k in zip(row, kinds, strict=True)] for row in typed]
        content = sheets.xlsx(info.spec.label.many, shown, cells)
    else:
        content = sheets.csv_file(
            headers, [[text(v) for v in row] for row in typed], ";", "utf-8-sig"
        )
    _logged(session, module, entity, len(rows), where)
    return Made(f"{_file_name(title)}.{kind}", content, sheets.MIMES[kind])


# A file in a layout the module declares: for one record (`by`), or for the list as filtered.
def layout_file(
    session: Session,
    module: str,
    name: str,
    *,
    record_id: str | None = None,
    where: Mapping[str, Any] | None = None,
    q: str | None = None,
    fixed: Mapping[str, Any] | None = None,
) -> Made:
    manifest = session.setup.schema.manifests.get(module)
    layout = manifest.exports.get(name) if manifest else None
    if layout is None:
        raise NotFound("Diese Datei gibt es hier nicht.")
    info = session.setup.schema.entity(f"{module}.{layout.entity}")
    records = Records(session, info)
    words = {"today": session.today().strftime("%d.%m.%Y")}
    # for one record its rows alone; else the list as the person filtered it, the layout's own
    # filter on top (it wins where both name a field)
    kept = {**(fixed or {}), **layout.where}
    if layout.by:
        if not record_id:
            raise Invalid("Es fehlt der Eintrag, für den die Datei ist.", field="record")
        target = info.fields[layout.by].to
        owner = Records(session, session.setup.schema.entity(target)).get(record_id)
        words |= _words(session, target, owner)
        kept, where, q = {**layout.where, layout.by: owner["id"]}, None, None
    most = load_settings().exchange.exports.max_rows
    rows = records.every(where, q, layout.sort, kept, most=most)
    content = _laid_out(session, layout, records.fields, rows, words)
    _logged(session, module, layout.entity, len(rows), where)
    file = _PLACEHOLDER.sub(lambda found: words.get(found[1], ""), layout.file)
    return Made(f"{_file_name(file)}.{layout.format}", content, sheets.MIMES[layout.format])


def _words(session: Session, target: str, record: Record) -> dict[str, str]:
    info = session.setup.schema.entities[target]
    zone = session.setup.zone
    return {
        name: str(cell(name, spec, record, zone) or "")
        if spec.type in ID_TYPES
        else display(spec, record.get(name), zone)
        for name, spec in info.fields.items()
    }


def _laid_out(
    session: Session,
    layout: Layout,
    fields: Mapping[str, Any],
    rows: Sequence[Record],
    words: Mapping[str, str],
) -> bytes:
    zone = session.setup.zone
    typed = [[_value(column, fields, row, zone) for column in layout.columns] for row in rows]
    headers = [column.header for column in layout.columns]
    if layout.format == "csv":
        csv = layout.csv
        written = [
            [
                _csv(column, value, csv.decimal)
                for column, value in zip(layout.columns, row, strict=True)
            ]
            for row in typed
        ]
        return sheets.csv_file(
            headers if layout.header else None, written, csv.separator, csv.encoding
        )
    shown = [
        sheets.Column(column.header, _excel_format(column, fields), column.width)
        for column in layout.columns
    ]
    cells = {
        reference: _PLACEHOLDER.sub(lambda found: words.get(found[1], ""), said)
        for reference, said in layout.cells.items()
    }
    # a column with a number form of its own (`decimals`) writes the value as it stands
    kinds = [
        None
        if column.decimals is not None
        else getattr(fields.get(column.field or ""), "type", None)
        for column in layout.columns
    ]
    return sheets.xlsx(
        layout.sheet or layout.label,
        shown,
        [[excel(v, k) for v, k in zip(row, kinds, strict=True)] for row in typed],
        start=layout.start,
        header=layout.header,
        cells=cells,
    )


# A hidden field leaves its column empty: the layout keeps its places, the value never shows.
def _value(
    column: LayoutColumn, fields: Mapping[str, Any], row: Record, zone: ZoneInfo
) -> sheets.Cell:
    if column.field is None:
        return column.value
    spec = fields.get(column.field)
    found = cell(column.field, spec, row, zone) if spec else _system(column.field, row)
    if column.decimals is not None and isinstance(found, Decimal | int | float):
        step = Decimal(1).scaleb(-column.decimals)
        found = Decimal(str(found)).quantize(step, ROUND_HALF_UP)
    return found


def _system(name: str, row: Record) -> sheets.Cell:
    value = row.get(name)
    if isinstance(value, datetime):
        return value.astimezone(UTC).replace(tzinfo=None)
    return value


def _excel_format(column: LayoutColumn, fields: Mapping[str, Any]) -> str | None:
    if column.date:
        return DATE_FORMATS[column.date][1]
    if column.decimals is not None:
        return "0" if column.decimals == 0 else f"0.{'0' * column.decimals}"
    spec = fields.get(column.field or "")
    return NUMBER_FORMATS.get(spec.type) if spec else None


def _csv(column: LayoutColumn, value: sheets.Cell, decimal: str) -> str:
    day = DATE_FORMATS[column.date][0] if column.date else "%d.%m.%Y"
    if column.decimals is not None and isinstance(value, Decimal):
        return format(value, "f").replace(".", decimal)
    return text(value, decimal, day)
