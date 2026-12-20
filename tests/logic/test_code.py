from __future__ import annotations

import io
from decimal import Decimal
from uuid import uuid4

import httpx
import psycopg
import pytest
from openpyxl import load_workbook
from PIL import Image
from pypdf import PdfReader

from module_platform import gateway
from module_platform.data.errors import Invalid, ModuleMistake, NotAvailable, NotFound
from module_platform.runtime import ai


@pytest.fixture
def quote(shop, worker):
    shop.admin().records("tier").create({"from_quantity": 1, "unit_price": "12.00"})
    return worker.records("quote").create({"subject": "Schrauben", "quantity": 250})


def idle_in_transaction(shop) -> int:
    with psycopg.connect(shop.database.owner_dsn) as conn:
        return conn.execute(
            "select count(*) from pg_stat_activity "
            "where datname = current_database() and state like 'idle in transaction%'"
        ).fetchone()[0]


def test_a_question_is_answered_with_no_transaction_open(shop, worker, quote):
    open_while_asking = []

    def answer(task, data):
        open_while_asking.append(idle_in_transaction(shop))
        return {"pitch": "Gern liefern wir 250 Schrauben.", "category": "large"}

    asked = shop.model(answer)
    done = worker.action("write_pitch", quote["id"])
    stored = worker.records("quote").get(quote["id"])
    assert (done["message"], stored["pitch"], stored["category"]) == (
        "Text geschrieben.",
        "Gern liefern wir 250 Schrauben.",
        "large",
    )
    assert len(asked) == 1 and '"quantity": 250' in asked[0]["data"]
    assert open_while_asking == [0]


def test_what_a_question_cost_is_in_the_activity_log(shop, worker, quote):
    shop.model({"pitch": "Text", "category": "small"})
    worker.action("write_pitch", quote["id"])
    with shop.runtime.session(shop.runtime.config.system_pass) as session:
        logged = session.execute(
            "select person, module, attrs from activity.event where type = 'ai.asked'"
        ).fetchone()
    assert (str(logged["person"]), logged["module"], logged["attrs"]["answered"]) == (
        worker.id,
        "planning",
        True,
    )
    assert Decimal(str(logged["attrs"]["cost_usd"])) > 0


def test_an_unfit_answer_goes_back_once(shop, worker, quote):
    answers = iter(
        [{"pitch": "Text", "category": "medium"}, {"pitch": "Text", "category": "small"}]
    )
    asked = shop.model(lambda task, data: next(answers))
    worker.action("write_pitch", quote["id"])
    assert len(asked) == 2
    assert worker.records("quote").get(quote["id"])["category"] == "small"


def test_without_a_fitting_answer_the_step_is_refused(shop, worker, quote):
    shop.model({"pitch": "Text"})
    with pytest.raises(NotAvailable, match="keine passende Antwort"):
        worker.action("write_pitch", quote["id"])


@pytest.mark.parametrize(("tokens", "asked_for"), [(None, 1500), (4000, 4000), (200, 200)])
def test_a_question_may_ask_for_a_longer_or_shorter_answer(shop, worker, quote, tokens, asked_for):
    asked = shop.model({"pitch": "Ein langer Text."})
    worker.action("describe_quote", quote["id"], {"tokens": tokens})
    assert asked[0]["max_tokens"] == asked_for
    with shop.runtime.session(shop.runtime.config.system_pass) as session:
        logged = session.execute(
            "select attrs from activity.event where type = 'ai.asked'"
        ).fetchone()
    assert logged["attrs"]["max_tokens"] == asked_for


@pytest.mark.parametrize("tokens", [4001, 0])
def test_an_answer_longer_than_the_platform_allows_is_a_mistake_of_the_module(
    shop, worker, quote, tokens
):
    shop.model({"pitch": "Text"})
    with pytest.raises(ModuleMistake, match="`max_tokens` is a whole number from 1 to 4000"):
        worker.action("describe_quote", quote["id"], {"tokens": tokens})


def test_a_long_answer_counts_against_the_most_one_question_may_cost(
    shop, worker, quote, monkeypatch
):
    shop.model({"pitch": "Text"})
    settings = shop.runtime.settings.ai.model_copy(update={"call_budget_usd": 0.008})
    monkeypatch.setattr(
        shop.runtime, "settings", shop.runtime.settings.model_copy(update={"ai": settings})
    )
    assert worker.action("describe_quote", quote["id"], {"tokens": 1500})
    with pytest.raises(NotAvailable, match="zu viel auf einmal"):
        worker.action("describe_quote", quote["id"], {"tokens": 4000})


# Answers with lists of objects, lists of texts and allowed texts that are names, not identifiers.
def test_an_answer_holds_rows_texts_and_free_allowed_texts(shop, worker, quote):
    answers = iter(
        [
            {
                "days": [{"weekday": "Mittwoch", "hours": 2, "note": "x"}],
                "risks": [],
                "area": "CRM",
            },
            {
                "days": [
                    {"weekday": "montag", "hours": "2,5", "note": "Anruf"},
                    {"weekday": "Dienstag", "hours": None, "note": None},
                ],
                "risks": ["Urlaub", " "],
                "area": "ki-agenten",
            },
        ]
    )
    asked = shop.model(lambda task, data: next(answers))
    found = worker.action("plan_days", quote["id"])["result"]
    assert found == {
        "days": [
            {"weekday": "Montag", "hours": Decimal("2.5"), "note": "Anruf"},
            {"weekday": "Dienstag", "hours": None, "note": None},
        ],
        "risks": ["Urlaub"],
        "area": "KI-Agenten",
    }
    # the first answer named a day that is not allowed: it went back once with the reason
    assert "`weekday` must be one of ['Montag', 'Dienstag']" in asked[1]["task"]


def test_the_months_money_is_a_limit(shop, worker, quote, monkeypatch):
    shop.model({"pitch": "Text", "category": "small"})
    settings = shop.runtime.settings.ai.model_copy(update={"month_budget_usd": 0})
    monkeypatch.setattr(
        shop.runtime, "settings", shop.runtime.settings.model_copy(update={"ai": settings})
    )
    with pytest.raises(NotAvailable, match="aufgebraucht"):
        worker.action("write_pitch", quote["id"])


def test_without_a_model_code_can_go_on(shop, worker, quote, monkeypatch):
    shop.model({"category": "small"})
    monkeypatch.delenv(gateway.URL_VARIABLE)
    assert shop.system().action("sort_quotes")["message"] == "Eingeordnet: 1"
    assert worker.records("quote").get(quote["id"])["category"] is None


def test_a_scheduled_or_called_action_asks_too(shop, worker, quote):
    shop.model({"category": "large"})
    shop.system().action("sort_quotes")
    assert worker.records("quote").get(quote["id"])["category"] == "large"


def test_a_gateway_that_fails_is_a_sentence(shop, worker, quote, monkeypatch):
    shop.model({"category": "large"})
    monkeypatch.setattr(gateway, "transport", httpx.MockTransport(lambda r: httpx.Response(400)))
    with pytest.raises(NotAvailable, match=ai.SILENT.split(".")[0]):
        worker.action("write_pitch", quote["id"])


def test_a_document_is_kept_with_the_record_as_a_real_pdf(shop, worker, quote):
    shop.settings(
        "organization", name="Muster GmbH", city="Köln", iban="DE02 1203 0000 0000 2020 51"
    )
    kept = worker.action("print_quote", quote["id"])["result"]
    assert (kept["name"], kept["mime"]) == ("Angebot Schrauben.pdf", "application/pdf")
    page = shop.client.get(f"/api/files/{kept['id']}", headers={"X-Pass": worker.token})
    assert (page.status_code, page.content[:5]) == (200, b"%PDF-")
    text = PdfReader(io.BytesIO(page.content)).pages[0].extract_text()
    assert "Muster GmbH" in text and "IBAN DE02 1203 0000 0000 2020 51" in text
    assert "3.000,00 €" in text and "<bitte prüfen>" in text and "Muster & Söhne" in text
    documents = shop.client.get(
        "/api/documents",
        params={"about": f"planning.quote:{quote['id']}"},
        headers={"X-Pass": worker.token},
    ).json()
    assert [document["name"] for document in documents] == ["Angebot Schrauben.pdf"]


# The letterhead and footer follow the profile: the logo at the top when there is one, each
# company fact with its word before it, a fact left empty without its line.
@pytest.mark.parametrize(
    ("profile", "shown", "left_out", "pictures"),
    [
        ({}, ["Angebot Schrauben", "Seite 1"], ["Fax", "Geschäftsführer", "Sitz", "IBAN"], 0),
        (
            {
                "name": "Planter GmbH",
                "fax": "089 1234-99",
                "seat": "München",
                "register": "HRB 92533, Amtsgericht München",
                "managing_directors": "Walter Eppeneder, Hans Kammeijer",
                "website": "https://www.planter.example",
                "logo": "png",
            },
            [
                "Fax 089 1234-99",
                "Sitz: München",
                "HRB 92533, Amtsgericht München",
                "Geschäftsführer: Walter Eppeneder, Hans Kammeijer",
                "www.planter.example",
            ],
            ["https://", "Tel.", "IBAN", "Steuernummer"],
            1,
        ),
        # a logo that is gone or no picture leaves the letterhead with the address instead
        *(
            ({"street": "Hauptstr. 1", "logo": logo}, ["Angebot Schrauben", "Hauptstr. 1"], [], 0)
            for logo in ("gone", "pdf")
        ),
    ],
)
def test_a_document_shows_the_profile_in_its_letterhead_and_footer(
    shop, worker, quote, profile, shown, left_out, pictures
):
    logos = {
        "png": lambda: worker.upload("Logo.png", _png())["id"],
        "pdf": lambda: worker.upload("Logo.pdf", b"%PDF-1.4 no picture")["id"],
        "gone": lambda: str(uuid4()),
    }
    if profile.get("logo"):
        profile = profile | {"logo": logos[profile["logo"]]()}
    shop.settings("organization", **profile)
    kept = worker.action("print_quote", quote["id"])["result"]
    page = PdfReader(io.BytesIO(worker.download(kept["id"]))).pages[0]
    text = " ".join(page.extract_text().split())
    assert all(fact in text for fact in shown), text
    assert not any(fact in text for fact in left_out), text
    assert len(page.images) == pictures


def _job(person, machine, subject):
    fields = {"subject": subject, "machine": machine["id"], "day": "2026-11-23", "hours": 1}
    return person.records("job").create(fields)


def test_a_document_holds_the_records_photos_side_by_side_with_their_captions(
    shop, worker, machine
):
    job = _job(worker, machine, "Fräse Żółć ąęńő")
    pictures = {"Vorne.jpg": shop.photo(800, 600), "Hinten.jpg": shop.photo(600, 900)}
    for name, content in (pictures | {"Seite.png": _png()}).items():
        worker.upload(name, content, job)
    worker.upload("Notiz.txt", b"kein Bild", job)
    kept = worker.action("photo_report", job["id"])["result"]
    pdf = PdfReader(io.BytesIO(worker.download(kept["id"])))
    text = pdf.pages[0].extract_text()
    assert "Fotos Fräse Żółć ąęńő" in text
    assert all(name in text for name in ("Vorne.jpg", "Hinten.jpg", "Seite.png"))
    assert "Notiz.txt" not in text
    assert len(pdf.pages[0].images) == 3


def test_a_document_takes_only_pictures_the_person_who_runs_the_step_may_see(shop, worker, machine):
    helper = shop.person(positions=["Aushilfe"], name="Ida Hilf")
    own, theirs = _job(helper, machine, "Eigener"), _job(worker, machine, "Fremder")
    hidden = worker.upload("Fremd.jpg", shop.photo(), theirs)["id"]
    note = helper.upload("Notiz.txt", b"kein Bild", own)["id"]
    with pytest.raises(NotFound):
        helper.action("photo_report", own["id"], {"extra": hidden})
    kept = worker.action("photo_report", theirs["id"], {"extra": hidden})["result"]
    # the extra picture starts a page of its own
    assert len(PdfReader(io.BytesIO(worker.download(kept["id"]))).pages) == 2
    told = worker.action("file_info", theirs["id"], {"file": hidden})["result"]
    assert (told["name"], told["mime"], told["width"]) == ("Fremd.jpg", "image/jpeg", 64)
    assert "latitude" not in told
    with pytest.raises(ModuleMistake, match="takes pictures"):
        helper.action("photo_report", own["id"], {"extra": note})


# The offer and the customer's own concept go out as one PDF, their pages in the order given.
def test_pdfs_are_joined_into_one_kept_on_the_record(shop, worker, machine):
    job = _job(worker, machine, "Leitung Nord")
    worker.upload("1 Angebot.pdf", shop.pdf("Angebot"), job)
    worker.upload("2 Konzept.pdf", shop.pdf("Konzept Seite 1"), job)
    kept = worker.action("join_papers", job["id"])["result"]
    assert (kept["name"], kept["mime"]) == ("Mappe Leitung Nord.pdf", "application/pdf")
    pages = PdfReader(io.BytesIO(worker.download(kept["id"]))).pages
    assert [page.extract_text().strip() for page in pages] == ["Angebot", "Konzept Seite 1"]


@pytest.mark.parametrize(
    ("name", "content", "said"),
    [
        ("Notiz.txt", b"Bitte anrufen", "„Notiz.txt“ ist keine PDF."),
        ("Kaputt.pdf", b"%PDF-1.4 kaputt", "„Kaputt.pdf“ lässt sich nicht öffnen"),
    ],
)
def test_what_is_no_readable_pdf_is_not_joined(shop, worker, machine, name, content, said):
    job = _job(worker, machine, "Leitung Süd")
    worker.upload("1 Angebot.pdf", shop.pdf("Angebot"), job)
    worker.upload(name, content, job)
    with pytest.raises(Invalid, match=said):
        worker.action("join_papers", job["id"])


def test_a_declared_picture_is_drawn_from_values_and_kept_on_the_record(shop, worker, quote):
    worker.upload("Logo.png", _png(), quote)
    kept = worker.action("draw_teaser", quote["id"])["result"]
    assert (kept["name"], kept["mime"]) == ("Teaser Montag.png", "image/png")
    picture = Image.open(io.BytesIO(worker.download(kept["id"])))
    assert picture.size == (1200, 1200)
    # the background where nothing is drawn, the accent's pill behind the area
    assert picture.getpixel((20, 1190)) == (14, 27, 52)
    assert picture.getpixel((100, 128)) == (242, 165, 65)


@pytest.mark.parametrize(
    ("params", "said"),
    [({"without": "accent"}, "needs values for: accent"), ({}, "needs the files: logo")],
)
def test_a_picture_without_its_values_or_files_is_a_mistake_of_the_module(
    shop, worker, quote, params, said
):
    if params:
        worker.upload("Logo.png", _png(), quote)
    with pytest.raises(ModuleMistake, match=said):
        worker.action("draw_teaser", quote["id"], params)


def test_a_workbook_has_several_sheets_with_fixed_cells_and_formulas(shop, worker, machine):
    job = _job(worker, machine, "Leitung Nord")
    kept = worker.action("pipe_book", job["id"])["result"]
    book = load_workbook(io.BytesIO(worker.download(kept["id"])))
    assert book.sheetnames == ["Gräben", "Kabel"]
    sheet = book["Kabel"]
    assert (sheet["A1"].value, sheet["A1"].font.bold) == ("Kabel Leitung Nord", True)
    assert (sheet["B4"].value, sheet["B4"].number_format) == ("=SUM(B2:B3)", "0.00")
    assert sheet.column_dimensions["A"].width == 30


# A file that belongs to no record is its maker's alone; the action hands it over.
def test_a_file_without_a_record_is_the_persons_alone(shop, worker):
    kept = worker.action("month_export")["result"]
    assert worker.download(kept["id"]).decode("utf-8-sig").startswith("Auftrag")
    other = shop.person(positions=["Werkstatt"], name="Ute Kolb")
    answer = shop.client.get(f"/api/files/{kept['id']}", headers={"X-Pass": other.token})
    assert answer.status_code == 404
    with pytest.raises(ModuleMistake, match="belongs to a person"):
        shop.system().action("month_export")


def _png() -> bytes:
    written = io.BytesIO()
    Image.new("RGBA", (300, 300), (200, 40, 40, 128)).save(written, "PNG")
    return written.getvalue()


def test_a_generated_picture_is_kept_on_the_record_and_its_cost_logged(shop, worker, quote):
    asked = shop.pictures(width=80, height=60)
    kept = worker.action("photo_teaser", quote["id"], {"prompt": "Ein Lager mit Regalen"})["result"]
    assert asked == [{"prompt": "Ein Lager mit Regalen", "aspect": "1:1"}]
    names = sorted(file["name"] for file in worker.files(quote))
    assert names == ["Foto.png", "Teaser Montag.png"]
    assert Image.open(io.BytesIO(worker.download(kept["id"]))).size == (1200, 1200)
    with shop.runtime.session(shop.runtime.config.system_pass) as session:
        logged = session.execute(
            "select person, module, attrs from activity.event where type = 'ai.pictured'"
        ).fetchone()
    assert (str(logged["person"]), logged["module"]) == (worker.id, "planning")
    assert (logged["attrs"]["drawn"], logged["attrs"]["output_tokens"]) == (True, 1120)
    assert Decimal(str(logged["attrs"]["cost_usd"])) > Decimal("0.03")


def test_a_picture_without_the_image_model_is_not_available(shop, worker, quote):
    shop.model({"pitch": "Text", "category": "small"})
    with pytest.raises(NotAvailable, match="kein Bild"):
        worker.action("photo_teaser", quote["id"], {"prompt": "Ein Lager"})
    assert worker.files(quote) == []


@pytest.mark.parametrize(
    ("params", "said"),
    [
        ({"prompt": " "}, "needs `prompt`"),
        ({"prompt": "Lager", "aspect": "5:7"}, "`aspect` is one of"),
    ],
)
def test_a_picture_asked_wrongly_is_a_mistake_of_the_module(shop, worker, quote, params, said):
    shop.pictures()
    with pytest.raises(ModuleMistake, match=said):
        worker.action("photo_teaser", quote["id"], params)


@pytest.mark.parametrize("kind", ["svg", "html", "xhtml"])
def test_whatever_a_module_route_answers_runs_no_scripts(shop, kind):
    page = shop.get(f"/page/{kind}")
    assert page.status_code == 200
    assert page.headers["content-security-policy"].startswith("sandbox")
    assert page.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize("kind", ["relabelled", "loosened", "cookie"])
def test_a_module_route_sets_no_header_that_would_loosen_the_page(shop, kind):
    with pytest.raises(ModuleMistake, match="sets only the headers"):
        shop.get(f"/page/{kind}")
