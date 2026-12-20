from __future__ import annotations

import io
from datetime import date

import pytest
from openpyxl import Workbook

from module_platform.jobs import work as jobs

HEADER = "Nr.;Name der Baustelle;Kunde;Beginn;Budget;Marge;Stand;Dringend?"


@pytest.fixture
def mueller(ask, grant, lead):
    grant("Bauleitung", "customers.customer", read="all", write="all")
    return ask(lead, "POST", "/api/data/customers/customer", json={"name": "Müller GmbH"})


def _csv(rows: list[str], encoding: str = "utf-8-sig") -> bytes:
    return "\n".join([HEADER, *rows]).encode(encoding)


def _preview(ask, signed, upload, content, name="baustellen.csv", mapping=None):
    file = upload(signed, name, content).json()
    body = {"file": file["id"], **({"mapping": mapping} if mapping is not None else {})}
    return file, ask(signed, "POST", "/api/imports/sites/site/preview", json=body)


def test_columns_are_matched_by_their_headings_and_rows_are_read_like_typed_input(
    ask, upload, lead, mueller
):
    rows = ["B-1;Ringstraße;Müller GmbH;01.12.2026;1.234,50 €;12,5 %;läuft;ja"]
    _, seen = _preview(ask, lead, upload, _csv(rows, "cp1252"))
    assert {column["header"]: column["field"] for column in seen["columns"]} == {
        "Nr.": "number", "Name der Baustelle": "name", "Kunde": "customer", "Beginn": "start",
        "Budget": "budget", "Marge": "margin", "Stand": "status", "Dringend?": "urgent",
    }  # fmt: skip
    mapping = {str(c["index"]): c["field"] for c in seen["columns"]}
    _, seen = _preview(ask, lead, upload, _csv(rows, "cp1252"), mapping=mapping)
    assert seen["counts"] == {"created": 1, "updated": 0, "unchanged": 0, "refused": 0}
    assert seen["lines"][0]["values"] == {
        "number": "B-1", "name": "Ringstraße", "customer": "Müller GmbH", "start": "2026-12-01",
        "budget": "1234.50", "margin": "12.5", "status": "running", "urgent": True,
    }, "the rows as the app holds them, a link by the words that found it"  # fmt: skip
    assert ask(lead, "GET", "/api/data/sites/site")["total"] == 0, "the preview takes it back"


def test_an_import_of_hundreds_of_rows_with_mistakes_runs_as_long_work_and_names_each_refusal(
    ask, api, runtime, upload, lead, mueller
):
    good = [f"B-{n};Baustelle {n};Müller GmbH;{n % 28 + 1:02d}.12.2026;{n}00,00;;Geplant;nein"
            for n in range(1, 301)]  # fmt: skip
    bad = [
        "B-301;Ohne Kunde;Niemand AG;01.12.2026;;;;",
        "B-302;Falscher Tag;;32.12.2026;;;;",
        "B-303;Minus;;;-5,00;;;",
        "B-304;Unklar;;;;;vielleicht;",
        ";Ohne Nummer;;;;;;",
    ]
    mapping = {"0": "number", "1": "name", "2": "customer", "3": "start", "4": "budget",
               "6": "status", "7": "urgent"}  # fmt: skip
    file, seen = _preview(ask, lead, upload, _csv(good + bad), mapping=mapping)
    assert seen["rows"] == seen["checked"] == 305
    assert seen["counts"] == {"created": 301, "updated": 0, "unchanged": 0, "refused": 4}
    refused = {line["line"]: line["reason"] for line in seen["lines"] if line["reason"]}
    assert refused == {
        302: "„Kunde“: „Niemand AG“ gibt es nicht oder du darfst es nicht sehen.",
        303: "„Beginn“: „32.12.2026“ ist kein Datum, das es gibt (so: 31.12.2026).",
        304: "Das Budget kann nicht unter null liegen.",
        305: "„Stand“: nur „Geplant“ oder „Läuft“ oder „Fertig“ gehen.",
    }
    started = api(lead, "POST", "/api/imports/sites/site", json={"file": file["id"],
                  "mapping": mapping}, headers={"X-Job-Pass": lead.token})  # fmt: skip
    assert started.status_code == 201, started.text
    job = started.json()
    assert (job["kind"], job["label"]) == ("import", "Baustellen importieren")
    steps = 0
    while jobs.work(runtime):
        steps += 1
    assert steps == 2  # 200 rows per step
    done = ask(lead, "GET", f"/api/jobs/{job['id']}")
    assert done["message"] == "301 neu, 0 geändert, 4 abgelehnt."
    assert [row["line"] for row in done["result"]["refused"]] == [302, 303, 304, 305]
    listed = ask(lead, "GET", "/api/data/sites/site?sort=number&limit=1&q=B-17")["items"][0]
    assert (listed["start"], listed["budget"], listed["owner"]) == (
        "2026-12-18",
        "1700.00",
        lead.id,
    )
    assert listed["_refs"]["customer"]["title"] == "Müller GmbH"
    with runtime.session(runtime.config.system_pass) as session:
        logged = session.execute(
            "select type, person::text, attrs from activity.event "
            "where type in ('import.started', 'job.ended') order by time"
        ).fetchall()
    assert [(row["type"], row["person"]) for row in logged] == [
        ("import.started", lead.id),
        ("job.ended", lead.id),
    ]
    assert logged[1]["attrs"]["message"] == "301 neu, 0 geändert, 4 abgelehnt."


def test_a_second_import_changes_what_its_key_finds_instead_of_adding_it(
    ask, api, runtime, upload, lead
):
    mapping = {"0": "number", "1": "name", "4": "budget"}
    for rows in (
        ["B-1;Alt;;;100;;;"],
        ["B-1;Neu;;;100;;;", "B-2;Zweite;;;;;;", "B-1;Neu;;;100;;;"],
    ):
        file = upload(lead, "b.csv", _csv(rows)).json()
        api(lead, "POST", "/api/imports/sites/site", json={"file": file["id"], "mapping": mapping},
            headers={"X-Job-Pass": lead.token})  # fmt: skip
        while jobs.work(runtime):
            pass
    found = ask(lead, "GET", "/api/data/sites/site?sort=number")["items"]
    assert [(site["number"], site["name"]) for site in found] == [("B-1", "Neu"), ("B-2", "Zweite")]
    last = ask(lead, "GET", "/api/jobs")[0]
    assert last["message"] == "1 neu, 1 geändert, 1 abgelehnt.", "the third row doubles the first"
    assert last["result"]["refused"] == [
        {"line": 4, "reason": "Doppelt: steht schon in Zeile 2.", "field": None}
    ]


def test_an_excel_file_is_read_with_its_days_numbers_and_percentages(ask, upload, lead):
    book = Workbook()
    sheet = book.active
    sheet.append(["Nummer", "Name", "Beginn", "Budget", "Marge"])
    sheet.append(["X-1", "Halle", date(2026, 12, 3), 2500.5, 0.19])
    sheet["E2"].number_format = "0%"
    written = io.BytesIO()
    book.save(written)
    mapping = {"0": "number", "1": "name", "2": "start", "3": "budget", "4": "margin"}
    _, seen = _preview(ask, lead, upload, written.getvalue(), "liste.xlsx", mapping)
    assert seen["counts"]["created"] == 1, seen["lines"]
    assert [column["samples"] for column in seen["columns"][2:]] == [
        ["03.12.2026"],
        ["2500,5"],
        ["19"],
    ]


def test_an_import_writes_only_what_the_person_may(ask, api, upload, lead, fitter, passes):
    content = _csv(["B-9;Halle;;;;10;;"])
    file = upload(fitter, "b.csv", content).json()
    refused = api(fitter, "POST", "/api/imports/sites/site/preview", json={"file": file["id"]})
    assert (refused.status_code, refused.json()["error"]["message"]) == (
        403, "Du darfst Baustellen nicht anlegen."
    )  # fmt: skip
    # the margin is hidden from fitters: a position that may create but not see it
    passes.owner_conn.execute(
        "update platform.position_rule set write = 'all' "
        "where entity = 'sites.site' and position_id = (select id from platform.position "
        "where name = 'Monteur')"
    )
    file = upload(fitter, "b.csv", content).json()
    seen = ask(fitter, "POST", "/api/imports/sites/site/preview", json={"file": file["id"]})
    assert "margin" not in [field["name"] for field in seen["fields"]]
    sneaked = api(fitter, "POST", "/api/imports/sites/site/preview",
                  json={"file": file["id"], "mapping": {"0": "number", "5": "margin"}})  # fmt: skip
    assert (sneaked.status_code, sneaked.json()["error"]["field"]) == (422, "mapping")
    # a file uploaded for an import is for its uploader alone
    other = api(lead, "POST", "/api/files", files={"file": ("b.csv", content)},
                data={"audience": '"me"'}).json()  # fmt: skip
    assert api(fitter, "POST", "/api/imports/sites/site/preview",
               json={"file": other["id"]}).status_code == 404  # fmt: skip


def test_the_preview_shows_what_a_changed_record_held_and_which_rows_a_file_doubles(
    ask, api, runtime, upload, lead
):
    mapping = {"0": "number", "1": "name", "4": "budget"}
    file = upload(lead, "b.csv", _csv(["B-1;Alt;;;100;;;"])).json()
    api(lead, "POST", "/api/imports/sites/site", json={"file": file["id"], "mapping": mapping},
        headers={"X-Job-Pass": lead.token})  # fmt: skip
    while jobs.work(runtime):
        pass
    rows = ["B-1;Neu;;;150;;;", "B-2;Zweite;;;;;;", "B-2;Zweite nochmal;;;;;;", "B-3;;;;;;;"]
    _, seen = _preview(ask, lead, upload, _csv(rows), mapping=mapping)
    assert seen["counts"] == {"created": 1, "updated": 1, "unchanged": 0, "refused": 2}
    lines = {line["line"]: line for line in seen["lines"]}
    assert lines[2]["before"] == {"name": "Alt", "budget": "100.00"}
    assert lines[2]["values"]["name"] == "Neu"
    assert lines[4]["reason"] == "Doppelt: steht schon in Zeile 3."
    assert lines[5]["outcome"] == "refused" and lines[5]["reason"]
    # without the declared key every column taken decides what doubles
    _, seen = _preview(ask, lead, upload, _csv(rows), mapping={"1": "name", "4": "budget"})
    assert seen["counts"]["refused"] == 1


def test_a_whole_import_is_taken_back_once(ask, api, runtime, upload, lead):
    mapping = {"0": "number", "1": "name", "4": "budget"}

    def imported(rows):
        file = upload(lead, "b.csv", _csv(rows)).json()
        job = api(lead, "POST", "/api/imports/sites/site", json={"file": file["id"],
                  "mapping": mapping}, headers={"X-Job-Pass": lead.token}).json()  # fmt: skip
        while jobs.work(runtime):
            pass
        return ask(lead, "GET", f"/api/jobs/{job['id']}")

    imported(["B-1;Alt;;;100;;;"])
    second = imported(["B-1;Neu;;;150;;;", "B-2;Zweite;;;;;;"])
    assert second["result"]["undo"] is True
    undone = ask(lead, "POST", f"/api/jobs/{second['id']}/undo")
    assert (undone["removed"], undone["restored"]) == (1, 1)
    found = ask(lead, "GET", "/api/data/sites/site?sort=number")["items"]
    assert [(s["number"], s["name"], s["budget"]) for s in found] == [("B-1", "Alt", "100.00")]
    assert api(lead, "POST", f"/api/jobs/{second['id']}/undo").status_code == 409
    assert ask(lead, "GET", f"/api/jobs/{second['id']}")["message"].startswith("Rückgängig")


def test_a_workbook_sheet_is_found_by_its_headings_below_a_title(ask, upload, lead):
    book = Workbook()
    book.active.title = "Hinweise"
    book.active.append(["Bitte nicht ändern"])
    sheet = book.create_sheet("Baustellen")
    sheet.append(["Baustellen Stand 01.12.2026"])
    sheet.append([])
    sheet.append(["Nummer", "Name", "Beginn", "Budget"])
    sheet.append(["X-1", "Halle", "03.12.2026", "2.500,50"])
    written = io.BytesIO()
    book.save(written)
    _, seen = _preview(ask, lead, upload, written.getvalue(), "liste.xlsx")
    assert (seen["sheets"], seen["sheet"]) == (["Hinweise", "Baustellen"], "Baustellen")
    assert [column["field"] for column in seen["columns"]] == ["number", "name", "start", "budget"]
    assert seen["counts"]["created"] == 1, seen["lines"]
    assert seen["lines"][0]["line"] == 4, "the line as the sheet numbers it"
    file = upload(lead, "liste.xlsx", written.getvalue()).json()
    asked = ask(lead, "POST", "/api/imports/sites/site/preview",
                json={"file": file["id"], "sheet": "Hinweise"})  # fmt: skip
    assert asked["sheet"] == "Hinweise"


def test_rows_a_connection_read_go_through_the_same_preview_and_import(ask, api, runtime, lead):
    rows = [{"Nummer": "V-1", "Name": "Aus Lexware", "Budget": 99.5}]
    seen = ask(lead, "POST", "/api/imports/sites/site/preview", json={"rows": rows})
    assert (seen["kind"], seen["counts"]["created"]) == ("rows", 1)
    mapping = {str(c["index"]): c["field"] for c in seen["columns"]}
    job = api(lead, "POST", "/api/imports/sites/site", json={"rows": rows, "mapping": mapping,
              "key": ["number"]}, headers={"X-Job-Pass": lead.token}).json()  # fmt: skip
    while jobs.work(runtime):
        pass
    assert ask(lead, "GET", f"/api/jobs/{job['id']}")["message"].startswith("1 neu")
    assert ask(lead, "GET", "/api/data/sites/site")["items"][0]["budget"] == "99.50"
    wrong = api(lead, "POST", "/api/imports/sites/site/preview", json={"rows": rows, "key": "x"})
    assert (wrong.status_code, wrong.json()["error"]["field"]) == (422, "key")


@pytest.mark.parametrize(
    ("said", "read"),
    [("1.234,50", "1234.50"), ("1.234", "1234"), ("12,5", "12.5"), ("2,480.00", None)],
)
def test_an_amount_is_read_the_german_way_and_an_english_one_refused(ask, upload, lead, said, read):
    _, seen = _preview(
        ask, lead, upload, _csv([f"B-1;Halle;;;{said};;;"]), mapping={"0": "number", "4": "budget"}
    )
    line = seen["lines"][0]
    if read is None:
        assert line["reason"] == f"„Budget“: unklar geschrieben ({said})."
    else:
        assert line["values"]["budget"] == read
