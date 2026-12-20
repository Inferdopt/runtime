from __future__ import annotations

import base64
import io
import json
import logging
import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from pypdf import PdfReader
from pypdf.errors import PyPdfError

from module_platform import gateway
from module_platform.data.errors import Invalid, NotAvailable
from module_platform.data.values import label
from module_platform.exchange.sheets import PDF, UNREADABLE, Cell, Spot, Table
from module_platform.manifest.models import FieldSpec, Label
from module_platform.settings import PdfReading

log = logging.getLogger(__name__)

# A PDF (a table, an invoice, a bank statement, a scan without text too) is read by the model
# behind the gateway (Gemini in the EU): the file itself and the fields of the entity it goes into,
# their names, labels and kinds, nothing else of the organization. It writes out the records with
# every value as printed and where it stands; reading the values is the import's, as for a CSV.
SYSTEM = """You read a business document for a small German company's software: an invoice, a bank
statement, a delivery note, a list, a scanned page. Write out the records it holds as one JSON
object and nothing else:
{"rows": [{"<field>": ["<value as printed>", <page>, <line>] or null, ...}, ...]}
- One row per record of the kind asked for: an invoice is one record, a bank statement one per
  booking, a list one per line of the list. No row for headings, sums or carried totals.
- The keys of a row are exactly the field names given. A value the document does not show is null.
- Copy each value exactly as printed: dates like 31.12.2026, amounts like 1.234,50, names and
  numbers letter by letter. Never reformat, compute, translate or guess. An amount that is net,
  gross or tax is the one the field asks for.
- A value is the one line it is printed on: a company's name without the person, street and town
  printed below it.
- page: the page the value is printed on, counted from 1. line: its line on that page, counted from
  the top, every printed line counted (letterhead, address, headings, table rows).
- No records of that kind in the document: {"rows": []}."""
KINDS = {
    "text": "text",
    "longtext": "text",
    "int": "a whole number",
    "decimal": "a number",
    "money": "an amount of money",
    "percent": "a percentage",
    "bool": "yes or no",
    "date": "a day",
    "datetime": "a day and time",
    "email": "an e-mail address",
    "phone": "a phone number",
    "url": "a web address",
    "ref": "the name or number of another record",
    "person": "a person's name",
}
TOO_MANY_PAGES = "Die PDF hat mehr als {most} Seiten. Teile sie auf."
NOT_CONNECTED = "PDFs lassen sich hier nicht lesen. Nimm eine CSV- oder Excel-Datei."
SILENT = "Die PDF ließ sich gerade nicht lesen. Versuch es gleich noch einmal."
_OBJECT = re.compile(r"\{.*\}", re.DOTALL)


# What the model read and what it cost.
@dataclass(frozen=True)
class Reading:
    table: Table
    input_tokens: int
    output_tokens: int
    model: str


# The records of the PDF as a table: a column per field, headed by its label, so that each is
# matched to its field; a row per record, numbered from 1, with where each value stands.
def read(content: bytes, kind: Label, fields: Mapping[str, FieldSpec], call: PdfReading) -> Reading:
    try:
        pages = len(PdfReader(io.BytesIO(content)).pages)
    except (PyPdfError, ValueError, KeyError, OSError):
        raise Invalid(UNREADABLE) from None
    if pages > call.max_pages:
        raise Invalid(TOO_MANY_PAGES.format(most=call.max_pages))
    document = {"type": "base64", "media_type": PDF, "data": base64.b64encode(content).decode()}
    turns = [
        {
            "role": "user",
            "content": [
                {"type": "document", "source": document},
                {"type": "text", "text": _asked(kind, fields)},
            ],
        }
    ]
    try:
        reply = gateway.ask(SYSTEM, turns, call, component="imports")
    except gateway.NotConnected:
        raise NotAvailable(NOT_CONNECTED) from None
    except gateway.GatewayError as error:
        log.warning("a PDF was not read: %s", error)
        raise NotAvailable(SILENT) from None
    rows = _rows(reply.text)
    if rows is None:
        log.warning("the model's reading of a PDF is no table: %.300s", reply.text)
        raise NotAvailable(SILENT)
    names = list(fields)
    cells = {number: [_cell(row.get(name)) for name in names] for number, row in enumerate(rows, 1)}
    table = Table(
        header=[label(name, fields[name]) for name in names],
        rows=[(number, [value for value, _ in found]) for number, found in cells.items()],
        spots={number: [spot for _, spot in found] for number, found in cells.items()},
    )
    return Reading(table, reply.input_tokens, reply.output_tokens, reply.model)


def _asked(kind: Label, fields: Mapping[str, FieldSpec]) -> str:
    lines = [f"Records of the kind „{kind.many}“ (one is „{kind.one}“). Fields:"]
    for name, spec in fields.items():
        options = f": one of {', '.join(o.label for o in spec.options)}" if spec.options else ""
        said = KINDS.get(spec.type, "text")
        lines.append(f"- {name}: „{label(name, spec)}“, {said}{options}")
    return "\n".join(lines)


def _rows(text: str) -> list[dict[str, Any]] | None:
    found = _OBJECT.search(text)
    try:
        answer = json.loads(found.group(0)) if found else None
    except ValueError:
        return None
    rows = answer.get("rows") if isinstance(answer, dict) else None
    if not isinstance(rows, list):
        return None
    return [row for row in rows if isinstance(row, dict)]


# One value as the model wrote it, `[value, page, line]`, and where it stands.
def _cell(given: Any) -> tuple[Cell, Spot | None]:
    if not isinstance(given, list) or not given:
        return None, None
    value = given[0] if isinstance(given[0], str | int | float) else None
    page, line = [*given[1:3], None, None][:2]
    whole = isinstance(page, int) and isinstance(line, int)
    return value, Spot(page, line) if whole else None
