from __future__ import annotations

import io
from decimal import Decimal

import psycopg
import pytest

from module_platform.data.errors import Invalid, NotAvailable, NotFound
from module_platform.files.store import upload
from module_platform.graph.knowledge import Ref
from module_platform.sdk.testing import Org

READING = {
    "number": "LS-4711",
    "total": "312.40",
    "lines": [
        {"article": "Rasensamen 10 kg", "quantity": "3"},
        {"article": "Dünger", "quantity": "x"},
    ],
}


def _uploaded(radar: Org, person, name: str, content: bytes, note: dict) -> str:
    with radar.runtime.session(person.token) as session:
        kept = upload(session, name, io.BytesIO(content), [Ref("radar.note", note["id"])])
    return kept["id"]


@pytest.fixture
def note(sales):
    return sales.records("note").create({})


def test_a_scan_is_read_into_typed_fields_once(radar: Org, sales, note, org) -> None:
    file = _uploaded(radar, sales, "lieferschein.jpg", Org.photo(), note)
    calls = radar.reading(READING, doubts=[{"path": "lines[1].quantity", "kind": "illegible",
                                            "note": "Menge unleserlich"}])  # fmt: skip
    reading = sales.action("read_note", note["id"], {"file": file})["result"]
    assert reading["data"] == {
        "number": "LS-4711",
        "total": Decimal("312.40"),
        "lines": [
            {"article": "Rasensamen 10 kg", "quantity": Decimal(3)},
            {"article": "Dünger", "quantity": None},
        ],
    }
    assert reading["doubts"] == [
        {"field": "lines[1].quantity", "kind": "illegible", "note": "Menge unleserlich"}
    ]
    assert reading["needs_review"] is True
    assert sales.records("note").get(note["id"])["number"] == "LS-4711"
    sales.action("read_note", note["id"], {"file": file})
    assert len(calls) == 1
    (call,) = calls
    assert (call["name"], call["mime"], call["mode"]) == (
        "lieferschein.jpg",
        "image/jpeg",
        "standard",
    )
    assert call["schema"]["properties"]["lines"]["type"] == "array"
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        (cost,) = owner.execute(
            "select attrs ->> 'cost_usd' from activity.event where type = 'file.read'"
        ).fetchone()
    assert cost == "0.002"


def test_the_text_of_a_text_file_before_and_after_the_job_process_read_it(
    radar: Org, sales, note
) -> None:
    file = _uploaded(radar, sales, "stunden.txt", b"Montag 8 Stunden\n\nDienstag 6", note)
    said = {"text": "Montag 8 Stunden\n\nDienstag 6"}
    assert sales.action("note_text", note["id"], {"file": file})["result"] == said
    radar.deliver_events()
    assert sales.action("note_text", note["id"], {"file": file})["result"] == said
    photo = _uploaded(radar, sales, "foto.jpg", Org.photo(), note)
    with pytest.raises(NotAvailable, match="hilft das Auslesen"):
        sales.action("note_text", note["id"], {"file": photo})


def test_a_file_someone_may_not_see_is_not_read(radar: Org, sales, note) -> None:
    file = _uploaded(radar, sales, "stunden.txt", b"geheim", note)
    radar.reading(READING)
    stranger = radar.person(positions=["Werkstatt"], name="Wim")
    with radar.runtime.session(stranger.token) as session:
        files = radar.runtime.context(session, "radar").files
        with pytest.raises(NotFound):
            files.text(file)


def test_an_e_invoice_of_a_pdf_is_kept_on_the_record_and_gaps_are_said(
    radar: Org, sales, note
) -> None:
    file = _uploaded(radar, sales, "rechnung.pdf", b"%PDF-1.4\n%%EOF\n", note)
    kept = sales.action("note_e_invoice", note["id"], {"file": file, "number": "RE-1"})["result"]
    assert (kept["name"], kept["mime"]) == ("RE 1.pdf", "application/pdf")
    assert radar.documents()[-1]["invoice"]["number"] == "RE-1"
    assert kept["id"] in [one["id"] for one in sales.files(note)]
    with pytest.raises(Invalid, match="Es fehlt die Rechnungsnummer"):
        sales.action("note_e_invoice", note["id"], {"file": file, "number": ""})
    text = _uploaded(radar, sales, "rechnung.txt", b"Rechnung", note)
    with pytest.raises(Invalid, match="ist keine PDF"):
        sales.action("note_e_invoice", note["id"], {"file": text, "number": "RE-1"})
