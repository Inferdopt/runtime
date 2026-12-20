from __future__ import annotations

import unicodedata
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from functools import cache
from io import BytesIO
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

from pypdf import PdfReader, PdfWriter
from pypdf.errors import PyPdfError
from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    Image,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

from module_platform.data.errors import Invalid, ModuleMistake
from module_platform.files import photos
from module_platform.files.store import FileRef
from module_platform.sdk.e_invoice import PDF, EInvoices
from module_platform.sdk.files import Files, _ending
from module_platform.sdk.templates import Picture, Templates
from module_platform.settings import load_settings

# A letter on A4 as a real PDF: the organization's letterhead (its logo, when the profile has
# one), a window for the address with the facts beside it, the content, the footer with the
# company's facts from its profile on every page. Built from parts
# that write every value the German way, kept as a file attached to the record. ReportLab draws
# it in the runtime itself (pure Python and the DejaVu fonts the platform carries, embedded), so
# the runtime image needs no browser and no system libraries (docs/KUBERNETES.md, "The pod").
FONT, BOLD = "DejaVu", "DejaVu-Bold"
FONTS = Path(__file__).parents[1] / "fonts"
INK, MUTED, LINE = (
    colors.HexColor("#111111"),
    colors.HexColor("#555555"),
    colors.HexColor("#999999"),
)
LEFT, RIGHT, TOP, BOTTOM = 22 * mm, 18 * mm, 18 * mm, 30 * mm
WIDTH = A4[0] - LEFT - RIGHT
# the room the logo gets at the top right
LOGO_WIDTH, LOGO_HEIGHT = 50 * mm, 20 * mm
# The footer's columns, as wide as the page together: the profile's keys, each with what stands
# before its value. An empty value leaves its line out.
FOOTER: tuple[tuple[float, tuple[tuple[str, str], ...]], ...] = (
    (38 * mm, (("name", ""), ("street", ""), ("place", ""), ("seat", "Sitz: "))),
    (42 * mm, (("phone", "Tel. "), ("fax", "Fax "), ("email", ""), ("website", ""))),
    (
        44 * mm,
        (
            ("register", ""),
            ("managing_directors", "Geschäftsführer: "),
            ("tax_number", "Steuernummer "),
            ("vat_id", "USt-IdNr. "),
        ),
    ),
    (46 * mm, (("bank_name", ""), ("iban", "IBAN "), ("bic", "BIC "))),
)


def euro(amount: Decimal | int | float | None) -> str:
    if amount is None:
        return ""
    text = format(Decimal(str(amount)).quantize(Decimal("0.01")), ",f")
    return text.replace(",", "_").replace(".", ",").replace("_", ".") + " €"


def _shown(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "Ja" if value else "Nein"
    if isinstance(value, datetime):
        return value.strftime("%d.%m.%Y %H:%M")
    if isinstance(value, date):
        return value.strftime("%d.%m.%Y")
    if isinstance(value, Decimal):
        text = format(value.normalize() if value == value.to_integral() else value, ",f")
        return text.replace(",", "_").replace(".", ",").replace("_", ".")
    return str(value)


def _number(value: Any) -> bool:
    return isinstance(value, Decimal | int | float) and not isinstance(value, bool)


@cache
def _fonts() -> frozenset[int]:
    regular = TTFont(FONT, str(FONTS / "DejaVuSans.ttf"))
    pdfmetrics.registerFont(regular)
    pdfmetrics.registerFont(TTFont(BOLD, str(FONTS / "DejaVuSans-Bold.ttf")))
    pdfmetrics.registerFontFamily(FONT, normal=FONT, bold=BOLD)
    return frozenset(regular.face.charToGlyph)


# A letter the font does not have is written as its plain letter rather than as a box.
def _printable(text: str) -> str:
    known = _fonts()
    return "".join(
        character
        if ord(character) in known or character in "\n\t"
        else unicodedata.normalize("NFKD", character)[0]
        for character in text
    )


def _paragraph(text: Any, style: ParagraphStyle) -> Paragraph:
    lines = escape(_printable(_shown(text))).split("\n")
    return Paragraph("<br/>".join(lines), style)


_BODY = ParagraphStyle("body", fontName=FONT, fontSize=9.5, leading=13.5, textColor=INK)
_STYLES = {
    "title": ParagraphStyle(
        "title", _BODY, fontName=BOLD, fontSize=13, leading=17, spaceAfter=5 * mm
    ),
    "heading": ParagraphStyle(
        "heading",
        _BODY,
        fontName=BOLD,
        fontSize=11,
        leading=14,
        spaceBefore=5 * mm,
        spaceAfter=2 * mm,
        keepWithNext=1,
    ),
    "text": ParagraphStyle("text", _BODY, spaceAfter=3 * mm),
    "cell": ParagraphStyle("cell", _BODY, fontSize=9, leading=12),
    "number": ParagraphStyle("number", _BODY, fontSize=9, leading=12, alignment=TA_RIGHT),
    "head": ParagraphStyle("head", _BODY, fontName=BOLD, fontSize=9, leading=12),
    "head_number": ParagraphStyle(
        "head_number", _BODY, fontName=BOLD, fontSize=9, leading=12, alignment=TA_RIGHT
    ),
    "small": ParagraphStyle("small", _BODY, fontSize=7, leading=9, textColor=MUTED),
    "footer": ParagraphStyle("footer", _BODY, fontSize=6.5, leading=8, textColor=MUTED),
    "window": ParagraphStyle("window", _BODY, fontSize=10, leading=13.5),
    "fact": ParagraphStyle("fact", _BODY, fontSize=9, leading=12, textColor=MUTED),
    "caption": ParagraphStyle(
        "caption", _BODY, fontSize=8, leading=10, textColor=MUTED, spaceBefore=1.5 * mm
    ),
}
# the room between pictures side by side, and how high one picture alone may be
GUTTER, TALLEST = 4 * mm, 120 * mm


@dataclass(frozen=True)
class _Part:
    draw: Callable[[], list[Any]]


# What module code puts into a document, part by part, in reading order. Every value is written
# the German way (dates, numbers, yes and no), amounts with `euro()`.
class Document:
    def __init__(
        self,
        title: str,
        organization: Mapping[str, str],
        files: Files,
        *,
        address: str = "",
        facts: Sequence[tuple[str, Any]] = (),
    ) -> None:
        self.title, self._organization, self._files = title, organization, files
        self._address, self._facts = address, list(facts)
        self._parts: list[_Part] = []
        self._pictures = 0

    def heading(self, text: str) -> Document:
        self._parts.append(_Part(lambda: [_paragraph(text, _STYLES["heading"])]))
        return self

    def text(self, text: str | None) -> Document:
        if text:
            self._parts.append(_Part(lambda: [_paragraph(text, _STYLES["text"])]))
        return self

    # A table: `columns` are the headings, `rows` the values in the same order; columns whose
    # values are numbers (or amounts written with `euro()`) stand right-aligned. A table that runs
    # over a page repeats its headings.
    def table(self, columns: Sequence[str], rows: Sequence[Sequence[Any]]) -> Document:
        if any(len(row) != len(columns) for row in rows):
            raise ModuleMistake("Every row of a document's table needs a value for every column.")
        right = [
            all(_number(row[i]) or str(row[i]).endswith("€") for row in rows if row[i] is not None)
            and any(row[i] is not None for row in rows)
            for i in range(len(columns))
        ]
        self._parts.append(_Part(lambda: [_lines(columns, rows, right), Spacer(0, 4 * mm)]))
        return self

    # Pictures from files this step may see (photos, JPEG and PNG files): `per_row` side by side,
    # each as wide as its share of the line and at most `height` mm high (one alone: 120 mm; side
    # by side: three quarters of its width), with `captions` under them in the same order. A row
    # never breaks over a page. The files are read now, with the rights of whoever runs the step.
    def images(
        self,
        files: Sequence[FileRef],
        *,
        per_row: int = 1,
        captions: Sequence[str | None] = (),
        height: float | None = None,
    ) -> Document:
        tunables = load_settings().files
        if not 1 <= per_row <= 6:
            raise ModuleMistake("Document.images: `per_row` is 1 to 6.")
        if captions and len(captions) != len(files):
            raise ModuleMistake("Document.images: give one caption per picture, or none.")
        self._pictures += len(files)
        if self._pictures > tunables.document_images_most:
            raise ModuleMistake(
                f"A document holds at most {tunables.document_images_most} pictures."
            )
        width = (WIDTH - GUTTER * (per_row - 1)) / per_row
        tallest = height * mm if height else (TALLEST if per_row == 1 else width * 0.75)
        pixels = max(tunables.document_pixels // per_row, tunables.photos.thumbnail_pixels)
        pictures = [self._picture(file, pixels, width, tallest) for file in files]
        named = list(captions) or [None] * len(files)
        rows = [
            (pictures[start : start + per_row], named[start : start + per_row])
            for start in range(0, len(pictures), per_row)
        ]
        self._parts.append(
            _Part(lambda: [_pictures(row, words, per_row, width) for row, words in rows])
        )
        return self

    # One picture: `images([file], …)`.
    def image(
        self, file: FileRef, *, caption: str | None = None, height: float | None = None
    ) -> Document:
        return self.images([file], captions=[caption] if caption else (), height=height)

    def _picture(self, file: FileRef, pixels: int, width: float, tallest: float) -> Image:
        found, path = self._files._find(file, "Document.images")
        if found["mime"] not in photos.FORMATS:
            raise ModuleMistake(
                f"Document.images takes pictures (JPEG, PNG); „{found['name']}“ is none."
            )
        return _drawn(path, found["mime"], pixels, width, tallest)

    # What follows starts on a new page (each day of a bundle on a page of its own).
    def page(self) -> Document:
        self._parts.append(_Part(lambda: [PageBreak()]))
        return self

    # Sums under a table, the last one stands out: [("Netto", euro(net)), ("Brutto", …)].
    def totals(self, lines: Sequence[tuple[str, Any]]) -> Document:
        self._parts.append(_Part(lambda: [_totals(lines)]))
        return self

    def pdf(self) -> bytes:
        _fonts()
        written = BytesIO()
        page = BaseDocTemplate(
            written,
            pagesize=A4,
            title=_printable(self.title),
            author=_printable(self._organization.get("name") or ""),
            creator="inferdopt",
        )
        frame = Frame(LEFT, BOTTOM, WIDTH, A4[1] - TOP - BOTTOM, 0, 0, 0, 0, id="content")
        page.addPageTemplates([PageTemplate("letter", [frame], onPage=self._footer)])
        flow = [
            *self._head(),
            _paragraph(self.title, _STYLES["title"]),
            *(part for each in self._parts for part in each.draw()),
        ]
        page.build(flow)
        return written.getvalue()

    def _head(self) -> list[Any]:
        own = self._organization
        place = " ".join(filter(None, (own.get("zip"), own.get("city"))))
        contact = "\n".join(
            filter(None, (own.get("street"), place, own.get("phone"), own.get("email")))
        )
        name = ParagraphStyle("name", _BODY, fontName=BOLD, fontSize=15, leading=19)
        contact_style = ParagraphStyle(
            "contact", _STYLES["small"], fontSize=8.5, leading=11, alignment=TA_RIGHT
        )
        logo = self._files.logo(own.get("logo") or "")
        pixels = load_settings().files.document_pixels
        right = (
            _drawn(logo[1], logo[0]["mime"], pixels, LOGO_WIDTH, LOGO_HEIGHT)
            if logo
            else _paragraph(contact, contact_style)
        )
        top = Table(
            [[_paragraph(own.get("name") or "", name), right]], colWidths=[WIDTH * 0.6, WIDTH * 0.4]
        )
        top.setStyle(
            _style(
                ("ALIGN", (1, 0), (1, 0), "RIGHT"),
                ("LINEBELOW", (0, 0), (-1, 0), 0.5, LINE),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 4 * mm),
            )
        )
        sender = " · ".join(filter(None, (own.get("name"), own.get("street"), place)))
        window = [
            *([_paragraph(sender, _STYLES["small"]), Spacer(0, 1.5 * mm)] if self._address else []),
            _paragraph(self._address, _STYLES["window"]),
        ]
        facts = Table(
            [
                [_paragraph(name, _STYLES["fact"]), _paragraph(value, _STYLES["cell"])]
                for name, value in self._facts
            ]
            or [[""]]
        )
        facts.setStyle(
            _style(("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 1))
        )
        middle = Table([[window, facts]], colWidths=[85 * mm, WIDTH - 85 * mm])
        middle.setStyle(
            _style(
                ("TOPPADDING", (0, 0), (-1, -1), 10 * mm),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8 * mm),
            )
        )
        return [top, middle]

    def _footer(self, canvas: Canvas, page: Any) -> None:
        own = self._organization
        facts = {
            **own,
            "place": " ".join(filter(None, (own.get("zip"), own.get("city")))),
            "website": (own.get("website") or "").removeprefix("https://"),
        }
        texts = [
            "\n".join(f"{before}{facts[key]}" for key, before in keys if facts.get(key))
            for _, keys in FOOTER
        ]
        columns = Table(
            [[_paragraph(text, _STYLES["footer"]) for text in texts]],
            colWidths=[width for width, _ in FOOTER],
        )
        columns.setStyle(_style(("RIGHTPADDING", (0, 0), (-2, -1), 3 * mm)))
        _, high = columns.wrapOn(canvas, WIDTH, BOTTOM)
        canvas.saveState()
        canvas.setStrokeColor(LINE)
        canvas.setLineWidth(0.5)
        canvas.line(LEFT, BOTTOM - 6 * mm, A4[0] - RIGHT, BOTTOM - 6 * mm)
        canvas.setFont(FONT, 7)
        canvas.setFillColor(MUTED)
        canvas.drawRightString(A4[0] - RIGHT, BOTTOM - 4.5 * mm, f"Seite {canvas.getPageNumber()}")
        canvas.restoreState()
        columns.drawOn(canvas, LEFT, BOTTOM - 8 * mm - high)


# A picture made to fit into `width` and `tallest`, a photo first made smaller.
def _drawn(path: Path, mime: str, pixels: int, width: float, tallest: float) -> Image:
    drawn = photos.thumbnail(path, pixels) if mime == "image/jpeg" else path
    wide, high = ImageReader(str(drawn)).getSize()
    scale = min(width / wide, tallest / high)
    return Image(str(drawn), wide * scale, high * scale)


def _style(*commands: tuple[Any, ...]) -> TableStyle:
    return TableStyle(
        [
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            *commands,
        ]
    )


def _lines(columns: Sequence[str], rows: Sequence[Sequence[Any]], right: Sequence[bool]) -> Table:
    head = [
        _paragraph(name, _STYLES["head_number" if right[i] else "head"])
        for i, name in enumerate(columns)
    ]
    body = [
        [
            _paragraph(value, _STYLES["number" if right[i] else "cell"])
            for i, value in enumerate(row)
        ]
        for row in rows
    ]
    table = Table([head, *body], repeatRows=1, colWidths=_widths(columns, rows, right))
    table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 2 * mm),
                ("RIGHTPADDING", (0, 0), (-1, -1), 2 * mm),
                ("TOPPADDING", (0, 0), (-1, -1), 1.5 * mm),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5 * mm),
                ("LINEBELOW", (0, 0), (-1, 0), 0.75, INK),
                ("LINEBELOW", (0, 1), (-1, -1), 0.25, colors.HexColor("#bbbbbb")),
            ]
        )
    )
    return table


# Number columns as wide as their longest value; text columns share the rest by their length.
def _widths(
    columns: Sequence[str], rows: Sequence[Sequence[Any]], right: Sequence[bool]
) -> list[float]:
    _fonts()
    longest = [
        max(
            [
                pdfmetrics.stringWidth(_printable(columns[i]), BOLD, 9),
                *(
                    pdfmetrics.stringWidth(_printable(_shown(row[i])), FONT, 9)
                    for row in rows[:200]
                ),
            ]
        )
        + 6 * mm
        for i in range(len(columns))
    ]
    fixed = sum(width for width, number in zip(longest, right, strict=True) if number)
    loose = [width for width, number in zip(longest, right, strict=True) if not number]
    room = max(WIDTH - fixed, WIDTH * 0.3)
    wanted = sum(loose)
    return [
        width
        if number
        else width * room / wanted
        if wanted > room
        else width + (room - wanted) / len(loose)
        for width, number in zip(longest, right, strict=True)
    ]


# One row of pictures side by side, each with its caption under it: a table of one row, which
# never breaks over a page.
def _pictures(
    pictures: Sequence[Image], captions: Sequence[str | None], per_row: int, width: float
) -> Table:
    cells = [
        [picture, *([_paragraph(caption, _STYLES["caption"])] if caption else [])]
        for picture, caption in zip(pictures, captions, strict=True)
    ]
    table = Table(
        [[*cells, *[""] * (per_row - len(cells))]],
        colWidths=[width + GUTTER] * (per_row - 1) + [width],
        hAlign="LEFT",
    )
    between = [("RIGHTPADDING", (0, 0), (-2, -1), GUTTER)] if per_row > 1 else []
    table.setStyle(_style(*between, ("BOTTOMPADDING", (0, 0), (-1, -1), 4 * mm)))
    return table


def _totals(lines: Sequence[tuple[str, Any]]) -> Table:
    last = len(lines) - 1
    rows = [
        [
            _paragraph(name, _STYLES["head" if index == last else "cell"]),
            _paragraph(value, _STYLES["head_number" if index == last else "number"]),
        ]
        for index, (name, value) in enumerate(lines)
    ]
    table = Table(rows or [[""]], colWidths=[45 * mm, 35 * mm], hAlign="RIGHT")
    table.setStyle(
        TableStyle(
            [
                ("LEFTPADDING", (0, 0), (-1, -1), 2 * mm),
                ("RIGHTPADDING", (0, 0), (-1, -1), 2 * mm),
                ("LINEABOVE", (0, last), (-1, last), 0.75, INK),
            ]
        )
    )
    return table


class Documents:
    def __init__(self, organization: Mapping[str, str], files: Files, templates: Templates) -> None:
        self._organization, self._files, self._templates = organization, files, templates

    # A document from a Word template (sdk/templates.py): `template` the organization's own file
    # (a setting of type file) or None for `default`, a .docx in the module's folder; `values`
    # fill its placeholders, `picture(...)` among them as a picture. Kept as a PDF on `about`.
    def from_template(
        self,
        template: str | None,
        default: str,
        values: Mapping[str, Any],
        *,
        about: Mapping[str, Any],
        name: str,
    ) -> dict[str, Any]:
        return self._templates.pdf(template, default, values, about, name)

    # E-invoices of invoices that exist as a PDF: `gaps`, `sums`, `make` (sdk/e_invoice.py).
    @property
    def e_invoice(self) -> EInvoices:
        return EInvoices(self._files._module, self._files)

    def picture(self, file: str, width_mm: float = 35, height_mm: float | None = None) -> Picture:
        return Picture(file, width_mm, height_mm)

    # A new document with the organization's letterhead: `address` is the recipient's address
    # (lines), `facts` stand beside it (("Datum", day), ("Nummer", "AN-2026-0001")).
    def new(
        self, title: str, *, address: str = "", facts: Sequence[tuple[str, Any]] = ()
    ) -> Document:
        return Document(title, self._organization, self._files, address=address, facts=facts)

    # Keeps the document as `<name>.pdf` attached to the record (a record from `ctx.records`); it
    # shows under the record's files. Returns `{"id", "name", "size", "mime"}`.
    def save(self, document: Document, about: Mapping[str, Any], name: str) -> dict[str, Any]:
        return self._files.save(_ending(name, "pdf"), document.pdf(), about)

    # One PDF of the given PDFs, their pages in that order (the offer, then the customer's concept),
    # kept on `about` as `<name>.pdf` like `save` keeps one.
    def join(
        self, files: Sequence[FileRef], *, about: Mapping[str, Any], name: str
    ) -> dict[str, Any]:
        most = load_settings().files.join_most
        if not files or len(files) > most:
            raise ModuleMistake(f"ctx.documents.join takes 1 to {most} files.")
        joined = PdfWriter()
        for file in files:
            found, path = self._files._find(file, "ctx.documents.join")
            if found["mime"] != PDF:
                raise Invalid(f"„{found['name']}“ ist keine PDF.")
            try:
                joined.append(PdfReader(path))
            except (PyPdfError, ValueError, KeyError) as error:
                raise Invalid(
                    f"„{found['name']}“ lässt sich nicht öffnen: Die PDF ist beschädigt oder mit "
                    "einem Passwort geschützt."
                ) from error
        written = BytesIO()
        joined.write(written)
        return self._files.save(_ending(name, "pdf"), written.getvalue(), about)
