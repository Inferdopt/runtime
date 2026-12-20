from __future__ import annotations

import csv
import io
import zipfile
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.utils.exceptions import InvalidFileException
from openpyxl.utils.indexed_list import IndexedList

from module_platform.data.errors import Invalid

CSV = "text/csv"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
PDF = "application/pdf"
MIMES = {"csv": CSV, "xlsx": XLSX, "pdf": PDF}
Cell = str | int | float | Decimal | date | datetime | bool | None
UNREADABLE = (
    "Die Datei lässt sich nicht als Tabelle lesen. Nimm eine CSV-, Excel- (.xlsx) oder PDF-Datei."
)
NO_HEADER = "In der Datei steht keine Kopfzeile mit den Namen der Spalten."
NO_SHEET = "Ein Blatt „{name}“ gibt es in der Datei nicht."
TOO_LONG = "Die Datei hat mehr als {most} Zeilen. Teile sie auf."
_SEPARATORS = ";,\t|"
_SNIFFED = 64 * 1024
# the headings may stand this far down: a title, a date, an empty line above them
_HEADINGS_SEARCHED = 20
Lines = list[tuple[int, list[Cell]]]


# German programs separate with a semicolon; a file too short to tell is read that way.
class _Semicolon(csv.excel):
    delimiter = ";"


# Where a value of a PDF stands, as the model read it: its page and its line on that page.
@dataclass(frozen=True)
class Spot:
    page: int
    line: int


# A table read from a file: the headings of its columns and its rows, each with the number of
# its line in the file or sheet, so that a refusal can say „Zeile 7“. A workbook names its sheets
# and the one read; a PDF where each cell of a row stands, by the row's line.
@dataclass(frozen=True)
class Table:
    header: list[str]
    rows: list[tuple[int, list[Cell]]]
    sheets: tuple[str, ...] = ()
    sheet: str | None = None
    spots: Mapping[int, Sequence[Spot | None]] = field(default_factory=dict)


# Every sheet of a workbook by its name, a CSV file's one lines without a name.
def _book(path: Path, mime: str) -> dict[str, Lines]:
    if mime == XLSX:
        return _xlsx(path)
    if mime == CSV:
        return {"": _csv(path)}
    raise Invalid(UNREADABLE)


# Every line of a file as it stands, empty ones too, so that line 7 of the file is the seventh:
# for a report another program printed into a sheet, which has no one line of headings.
def grid(path: Path, mime: str, most: int) -> list[list[Cell]]:
    lines = next(iter(_book(path, mime).values()), [])
    if len(lines) > most:
        raise Invalid(TOO_LONG.format(most=most))
    return [row for _, row in lines]


# The table of a file: of a workbook the sheet asked for, else the one whose headings name most
# fields (`named` counts them for a row of headings). Its headings are the row among the first
# ones that names most fields, else holds most texts: a title or a date may stand above them.
def read(
    path: Path,
    mime: str,
    most: int,
    named: Callable[[list[str]], int] = len,
    sheet: str | None = None,
) -> Table:
    book = _book(path, mime)
    if sheet is not None and sheet not in book:
        raise Invalid(NO_SHEET.format(name=sheet))
    found = [
        (score, start, name)
        for name, lines in book.items()
        if sheet in (None, name)
        for score, start in [_headings(lines, named)]
        if start
    ]
    if not found:
        raise Invalid(NO_HEADER)
    _, start, name = max(found, key=lambda one: one[0])
    lines = book[name]
    head = next(row for number, row in lines if number == start)
    header = [str(cell).strip() if _filled(cell) else "" for cell in head]
    while header and not header[-1]:
        header.pop()
    rows = []
    for number, row in lines:
        if number <= start or not any(_filled(cell) for cell in row):
            continue
        if len(rows) == most:
            raise Invalid(TOO_LONG.format(most=most))
        rows.append((number, [*row[: len(header)], *[None] * (len(header) - len(row))]))
    named_sheets = tuple(book) if mime == XLSX else ()
    return Table(header, rows, named_sheets, name if named_sheets else None)


# The line of a sheet's headings and how well they fit: the fields they name, then how many cells
# are words, then the rows below them; an earlier line before a later one that fits as well.
def _headings(lines: Lines, named: Callable[[list[str]], int]) -> tuple[tuple[int, ...], int]:
    filled = [(n, row) for n, row in lines if any(_filled(cell) for cell in row)]
    best: tuple[tuple[int, ...], int] = ((-1,), 0)
    for at, (number, row) in enumerate(filled[:_HEADINGS_SEARCHED]):
        texts = [cell.strip() for cell in row if _worded(cell)]
        score = (named(texts), len(texts), len(filled) - at)
        if score[:2] > best[0][:2]:
            best = (score, number)
    return best


# A heading is words: a cell with more letters than digits (not a number, a day or an invoice's).
def _worded(cell: Cell) -> bool:
    if not isinstance(cell, str):
        return False
    letters = sum(character.isalpha() for character in cell)
    return letters > 0 and letters > sum(character.isdigit() for character in cell)


def _filled(cell: Cell) -> bool:
    return cell is not None and not (isinstance(cell, str) and not cell.strip())


# CSV as programs write it: UTF-8 (with or without the mark Excel puts in front), else the
# Windows encoding of older programs; the separator is found from the beginning of the file.
def _csv(path: Path) -> Lines:
    data = path.read_bytes()
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp1252", errors="replace")
    try:
        dialect: Any = csv.Sniffer().sniff(text[:_SNIFFED], delimiters=_SEPARATORS)
    except csv.Error:
        dialect = _Semicolon
    reader = csv.reader(io.StringIO(text, newline=""), dialect)
    try:
        return [(reader.line_num, list(row)) for row in reader]
    except csv.Error:
        raise Invalid(UNREADABLE) from None


# Every sheet of an Excel workbook with the values its cells show (formulas as computed; a number
# shown as a percentage, 0.19 as 19 %, as the percentage).
def _xlsx(path: Path) -> dict[str, Lines]:
    # a stored file is named by its hash, so it goes in as a file, not a name with an ending
    with path.open("rb") as stream:
        try:
            book = load_workbook(stream, read_only=True, data_only=True)
        except (InvalidFileException, KeyError, OSError, ValueError, zipfile.BadZipFile):
            raise Invalid(UNREADABLE) from None
        try:
            return {
                sheet.title: [
                    (number, [_shown(cell) for cell in row])
                    for number, row in enumerate(sheet.iter_rows(), 1)
                ]
                for sheet in book.worksheets
            }
        finally:
            book.close()


def _shown(cell: Any) -> Cell:
    value = cell.value
    percent = "%" in str(getattr(cell, "number_format", "") or "")
    if percent and isinstance(value, int | float) and not isinstance(value, bool):
        return Decimal(str(value)) * 100
    return value


# How a column of an Excel file shows its values: a number format and a width.
@dataclass(frozen=True)
class Column:
    header: str
    number_format: str | None = None
    width: int | None = None


def xlsx(
    sheet_name: str,
    columns: Sequence[Column],
    rows: Sequence[Sequence[Cell]],
    *,
    start: int = 1,
    header: bool = True,
    cells: Mapping[str, Cell] | None = None,
) -> bytes:
    book = Workbook()
    sheet = book.active
    sheet.title = _sheet_title(sheet_name)
    for reference, value in (cells or {}).items():
        sheet[reference] = value
    first = start
    if header:
        for index, column in enumerate(columns, 1):
            sheet.cell(start, index, column.header).font = Font(bold=True)
        first = start + 1
    for offset, row in enumerate(rows):
        for index, value in enumerate(row, 1):
            cell = sheet.cell(first + offset, index, value)
            if columns[index - 1].number_format and value is not None:
                cell.number_format = columns[index - 1].number_format
    for index, column in enumerate(columns, 1):
        widest = max([len(column.header), *(len(_text(row[index - 1])) for row in rows[:200])])
        sheet.column_dimensions[get_column_letter(index)].width = column.width or min(
            max(widest + 2, 8), 60
        )
    if header and rows:
        sheet.auto_filter.ref = f"A{start}:{get_column_letter(len(columns))}{start + len(rows)}"
        sheet.freeze_panes = f"A{start + 1}"
    kept = io.BytesIO()
    book.save(kept)
    return kept.getvalue()


def csv_file(
    header: Sequence[str] | None, rows: Sequence[Sequence[str]], separator: str, encoding: str
) -> bytes:
    written = io.StringIO(newline="")
    writer = csv.writer(written, delimiter=separator, lineterminator="\r\n")
    if header is not None:
        writer.writerow(header)
    writer.writerows(rows)
    return written.getvalue().encode(encoding, errors="replace")


# What a workbook's sheet, cell, font, alignment, view and print setup may say (docs/SDK.md).
SHEET_KEYS = {"name", "cells", "widths", "heights", "hidden", "merged", "freeze", "view", "print"}
CELL_KEYS = {"value", "bold", "format", "font", "fill", "border", "align"}
FONT_KEYS = {"name", "size", "bold", "italic", "colour"}
ALIGN_KEYS = {"horizontal", "vertical", "wrap"}
HIDDEN_KEYS = {"rows", "columns"}
VIEW_KEYS = {"zoom", "zeros"}
PRINT_KEYS = {
    "area",
    "landscape",
    "paper",
    "fit",
    "margins",
    "header",
    "footer",
    "gridlines",
    "centered",
}
MARGIN_KEYS = {"left", "right", "top", "bottom", "header", "footer"}
PART_KEYS = {"left", "center", "right"}
SIDES = ("left", "right", "top", "bottom")
PAPERS = {"A3": 8, "A4": 9, "A5": 11, "letter": 1}
_CM = 2.54


def _known(given: Any, keys: set[str], what: str) -> Mapping[str, Any]:
    if not isinstance(given, Mapping):
        raise ValueError(f"{what} is a dict")
    unknown = sorted(set(given) - keys)
    if unknown:
        raise ValueError(
            f"{what} knows no {', '.join(unknown)}; it knows {', '.join(sorted(keys))}"
        )
    return given


# A colour as Excel keeps it: opaque, from six hex digits as in "C0C0C0".
def _colour(hex_digits: str) -> str:
    if len(hex_digits) != 6 or any(c not in "0123456789abcdefABCDEF" for c in hex_digits):
        raise ValueError(f"a colour is six hex digits such as C0C0C0, not {hex_digits!r}")
    return f"FF{hex_digits.upper()}"


def _font(given: Any, bold: bool = False) -> Font:
    font = _known(given or {}, FONT_KEYS, "a font")
    colour = font.get("colour")
    return Font(
        name=font.get("name"),
        sz=font.get("size"),
        b=font.get("bold", bold) or None,
        i=font.get("italic"),
        color=_colour(colour) if colour else None,
    )


def _border(given: str | Mapping[str, str]) -> Border:
    sides = dict.fromkeys(SIDES, given) if isinstance(given, str) else given
    styles = _known(sides, set(SIDES), "a border")
    return Border(**{side: Side(style=styles.get(side)) for side in SIDES})


def _style(cell: Any, spec: Mapping[str, Any], base: Mapping[str, Any]) -> None:
    if spec.get("font") or spec.get("bold"):
        given = _known(spec.get("font") or {}, FONT_KEYS, "a font")
        cell.font = _font({**base, **given}, bool(spec.get("bold")))
    if spec.get("fill"):
        cell.fill = PatternFill("solid", fgColor=_colour(spec["fill"]))
    if spec.get("border"):
        cell.border = _border(spec["border"])
    if spec.get("align"):
        align = _known(spec["align"], ALIGN_KEYS, "an alignment")
        wrap = align.get("wrap")
        cell.alignment = Alignment(align.get("horizontal"), align.get("vertical"), wrap_text=wrap)
    if spec.get("format"):
        cell.number_format = str(spec["format"])


# A header's or footer's part: Excel's text (`&A` the sheet's name, `&D` `&T` the day and time
# it is printed, `&F` the file's name, `&P` the page), alone or with its font and size.
def _part(target: Any, given: str | Mapping[str, Any]) -> None:
    part = {"text": given} if isinstance(given, str) else given
    _known(part, {"text", "font", "size"}, "a header's or footer's part")
    target.text, target.font, target.size = part.get("text"), part.get("font"), part.get("size")


def _print(sheet: Any, given: Mapping[str, Any]) -> None:
    setup = _known(given, PRINT_KEYS, "the print setup")
    if setup.get("area"):
        sheet.print_area = setup["area"]
    if setup.get("landscape"):
        sheet.page_setup.orientation = "landscape"
    if setup.get("paper"):
        if setup["paper"] not in PAPERS:
            raise ValueError(f"the paper is one of {', '.join(PAPERS)}")
        sheet.page_setup.paperSize = PAPERS[setup["paper"]]
    if setup.get("fit"):
        wide, tall = setup["fit"]
        sheet.sheet_properties.pageSetUpPr.fitToPage = True
        sheet.page_setup.fitToWidth, sheet.page_setup.fitToHeight = wide, tall
    for side, cm in _known(setup.get("margins") or {}, MARGIN_KEYS, "the margins").items():
        setattr(sheet.page_margins, side, cm / _CM)
    for where, kept in (("header", sheet.oddHeader), ("footer", sheet.oddFooter)):
        for name, part in _known(setup.get(where) or {}, PART_KEYS, f"the {where}").items():
            _part(getattr(kept, name), part)
    sheet.print_options.gridLines = setup.get("gridlines") or None
    centered = setup.get("centered") or None
    sheet.print_options.horizontalCentered = sheet.print_options.verticalCentered = centered


def _sheet(book: Workbook, given: Mapping[str, Any], base: Mapping[str, Any]) -> None:
    _known(given, SHEET_KEYS, "a sheet")
    sheet = book.create_sheet(_sheet_title(str(given.get("name") or "")))
    for reference, said in dict(given.get("cells") or {}).items():
        spec = _known(said if isinstance(said, Mapping) else {"value": said}, CELL_KEYS, "a cell")
        cell = sheet[reference]
        cell.value = _local(spec.get("value"))
        _style(cell, spec, base)
    for column, width in dict(given.get("widths") or {}).items():
        sheet.column_dimensions[column].width = width
    for row, height in dict(given.get("heights") or {}).items():
        sheet.row_dimensions[int(row)].height = height
    hidden = _known(given.get("hidden") or {}, HIDDEN_KEYS, "`hidden`")
    for row in hidden.get("rows") or ():
        sheet.row_dimensions[int(row)].hidden = True
    for column in hidden.get("columns") or ():
        sheet.column_dimensions[column].hidden = True
    for area in given.get("merged") or ():
        sheet.merge_cells(area)
    if given.get("freeze"):
        sheet.freeze_panes = given["freeze"]
    view = _known(given.get("view") or {}, VIEW_KEYS, "the view")
    if view.get("zoom"):
        sheet.sheet_view.zoomScale = view["zoom"]
    if view.get("zeros") is False:
        sheet.sheet_view.showZeros = False
    if given.get("print"):
        _print(sheet, given["print"])


# A workbook of several sheets (docs/SDK.md, "Files"); a text that begins with `=` is a formula
# Excel works out. `font` is the font of every cell that names none.
def workbook(sheets: Sequence[Mapping[str, Any]], font: Mapping[str, Any] | None = None) -> bytes:
    book = Workbook()
    if font:
        # openpyxl has no setter for a workbook's own font: it is the first of the book's fonts
        book._fonts = IndexedList([_font(font)])
    book.remove(book.active)
    for given in sheets:
        _sheet(book, given, font or {})
    written = io.BytesIO()
    book.save(written)
    return written.getvalue()


# Excel knows no time zones: a moment is written as it was given, without its zone.
def _local(value: Any) -> Any:
    return value.replace(tzinfo=None) if isinstance(value, datetime) and value.tzinfo else value


# Excel allows 31 characters and none of these in a sheet's name.
def _sheet_title(name: str) -> str:
    cleaned = "".join(" " if character in "[]:*?/\\" else character for character in name)
    return cleaned.strip()[:31] or "Tabelle"


def _text(value: Cell) -> str:
    return "" if value is None else str(value)
