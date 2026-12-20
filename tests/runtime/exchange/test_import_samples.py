from __future__ import annotations

import io

import pytest
from openpyxl import Workbook
from pypdf import PdfWriter

from module_platform import gateway
from module_platform.data.errors import Invalid
from module_platform.exchange import imports

MANIFEST = {
    "module": "rechnungen",
    "title": "Rechnungen",
    "version": "0.1.0",
    "description": "Rechnungen",
    "entities": {
        "rechnung": {
            "title": "nummer",
            "label": {"one": "Rechnung", "many": "Rechnungen"},
            "fields": {
                "nummer": {"type": "text", "label": "Rechnungsnummer", "required": True},
                "kunde": {"type": "text", "label": "Kunde"},
                "betrag": {"type": "money", "label": "Betrag netto"},
                "faellig": {"type": "date", "label": "Fällig am"},
            },
            "import": {"key": ["nummer"]},
        }
    },
}


def _book() -> bytes:
    book = Workbook()
    book.active.title = "Deckblatt"
    book.active.append(["Export aus der Buchhaltung"])
    sheet = book.create_sheet("Offene Posten")
    sheet.append(["Offene Posten, Stand 30.11.2026"])
    sheet.append(["Rechnungsnummer", "Kunde", "Betrag", "Fällig am"])
    sheet.append(["R-1", "Muster Bau GmbH", 1234.5, "15.12.2026"])
    written = io.BytesIO()
    book.save(written)
    return written.getvalue()


def test_a_sample_workbook_is_read_from_the_sheet_and_line_its_headings_fit():
    read = imports.sample("op.xlsx", _book(), MANIFEST, "rechnung")
    assert (read["sheets"], read["sheet"]) == (["Deckblatt", "Offene Posten"], "Offene Posten")
    assert read["header"] == ["Rechnungsnummer", "Kunde", "Betrag", "Fällig am"]
    assert read["rows"] == [[3, ["R-1", "Muster Bau GmbH", "1234,5", "15.12.2026"]]]
    with pytest.raises(Invalid):
        imports.sample("op.docx", b"x", MANIFEST, "rechnung")


def test_a_sample_pdf_is_read_by_the_model_with_the_page_and_line_of_each_value(monkeypatch):
    blank = PdfWriter()
    blank.add_blank_page(595, 842)
    written = io.BytesIO()
    blank.write(written)
    asked = {}

    def answer(system, turns, call, *, component):
        asked["text"] = turns[0]["content"][1]["text"]
        text = (
            '{"rows": [{"nummer": ["R-7", 1, 4], "kunde": ["Muster Bau GmbH", 1, 6],'
            ' "betrag": ["1.190,00", 1, 21], "faellig": null}]}'
        )
        return gateway.Reply(text, 900, 60, "inferdopt-gemini")

    monkeypatch.setattr(gateway, "ask", answer)
    read = imports.sample("rechnung.pdf", written.getvalue(), MANIFEST, "rechnung")
    assert "nummer: „Rechnungsnummer“" in asked["text"]
    assert read["kind"] == "pdf"
    assert read["rows"] == [[1, ["R-7", "Muster Bau GmbH", "1.190,00", None]]]
    assert read["spots"] == {"1": [[1, 4], [1, 6], [1, 21], None]}
    assert read["spent"]["input_tokens"] == 900


def test_a_heading_finds_its_field_by_a_word_they_share():
    from module_platform.manifest.models import Manifest

    fields = Manifest.model_validate(MANIFEST).entities["rechnung"].fields
    found = imports.suggested(["Nr.", "Kunde", "Datum", "Fällig", "Netto (EUR)", "Status"], fields)
    assert found == {0: "nummer", 1: "kunde", 3: "faellig", 4: "betrag"}
