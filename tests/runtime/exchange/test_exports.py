from __future__ import annotations

import io
import json
from datetime import date, datetime
from decimal import Decimal

import pytest
from openpyxl import load_workbook

from module_platform.graph.structure import build
from module_platform.manifest.loading import load_capabilities, load_modules


@pytest.fixture
def sites(ask, grant, lead):
    grant("Bauleitung", "customers.customer", read="all", write="all")
    customer = ask(lead, "POST", "/api/data/customers/customer", json={"name": "Müller GmbH"})
    made = []
    for number, name, budget, status in (
        ("B-2", "Halle", "800", "running"),
        ("B-1", "Ringstraße", "1234.5", "planned"),
        ("B-3", "Schule", None, "done"),
    ):
        made.append(
            ask(lead, "POST", "/api/data/sites/site", json={
                "number": number, "name": name, "budget": budget, "status": status,
                "customer": customer["id"], "margin": "12.5", "start": "2026-12-01",
            })
        )  # fmt: skip
    return made


def _sheet(content: bytes):
    return load_workbook(io.BytesIO(content)).active


def test_a_list_as_excel_holds_what_the_person_sees_with_numbers_and_days_as_such(api, lead, sites):
    where = json.dumps({"status": {"in": ["planned", "running"]}})
    got = api(lead, "GET", f"/api/data/sites/site/export?format=xlsx&screen=sites&sort=number"
              f"&where={where}")  # fmt: skip
    assert got.status_code == 200, got.text
    assert got.headers["content-type"].startswith("application/vnd.openxmlformats")
    assert "Baustellen%20" in got.headers["content-disposition"]
    sheet = _sheet(got.content)
    rows = list(sheet.iter_rows(values_only=True))
    assert rows[0][:6] == ("Titelbild", "Nummer", "Name", "Kunde", "Stand", "Budget")
    assert rows[0][6:] == ("Beginn", "Marge", "Dringend", "Gezählt", "Meter")
    assert rows[1][1:6] == ("B-1", "Ringstraße", "Müller GmbH", "Geplant", Decimal("1234.50"))
    assert rows[1][6:9] == (datetime(2026, 12, 1), 0.125, "Nein")
    assert [row[1] for row in rows[1:]] == ["B-1", "B-2"]
    assert (sheet["F2"].number_format, sheet["H2"].number_format) == ('#,##0.00 "€"', "0.0%")
    assert sheet.freeze_panes == "A2"


def test_a_list_as_csv_is_written_the_german_way(api, lead, sites):
    got = api(lead, "GET", "/api/data/sites/site/export?format=csv&sort=number")
    text = got.content.decode("utf-8-sig")
    lines = text.splitlines()
    assert lines[0].startswith("Nummer;Name;Kunde;Beginn;Budget;Marge;Stand")
    assert lines[1].startswith("B-1;Ringstraße;Müller GmbH;01.12.2026;1234,5;12,5;Geplant")


def test_hidden_fields_and_records_beyond_the_persons_rights_never_reach_a_file(
    api, passes, grant, lead, fitter, sites
):
    headers = _sheet(api(fitter, "GET", "/api/data/sites/site/export").content)[1]
    assert "Marge" not in [cell.value for cell in headers]
    grant("Gast", "sites.site", read="own", write="own")
    guest = passes.person("Gesa", positions=("Gast",))
    api(guest, "POST", "/api/data/sites/site", json={"name": "Eigene"})
    rows = list(_sheet(api(guest, "GET", "/api/data/sites/site/export").content).values)
    assert [row[1] for row in rows] == ["Name", "Eigene"]


def test_a_declared_layout_fills_exactly_the_cells_the_form_wants(ask, api, lead, sites):
    site = sites[1]
    for label, length, dug in (("R2", "4.5", "2026-11-12"), ("R1", "12", "2026-11-10")):
        ask(lead, "POST", "/api/data/sites/trench", json={
            "site": site["id"], "label": label, "length": length, "width": "0.6", "dug_on": dug,
        })  # fmt: skip
    meta = ask(lead, "GET", "/api/meta")["modules"]["sites"]["exports"]
    assert meta["rohrbuch"] == {"label": "Rohrbuch", "entity": "trench", "for": "site",
                                "format": "xlsx"}  # fmt: skip
    got = api(lead, "GET", f"/api/exports/sites/rohrbuch?record={site['id']}")
    assert got.status_code == 200, got.text
    assert "Rohrbuch%20Ringstra%C3%9Fe.xlsx" in got.headers["content-disposition"]
    sheet = _sheet(got.content)
    assert sheet.title == "Rohrbuch"
    assert (sheet["A1"].value, sheet["A2"].value) == ("Rohrbuch", "Baustelle: Ringstraße (B-1)")
    assert sheet["D1"].value == f"Stand {date.today():%d.%m.%Y}"
    assert [cell.value for cell in sheet[4]] == ["Pos.", "Länge (m)", "Breite (m)", "Datum", "Art"]
    assert [cell.value for cell in sheet[5]] == [
        "R1", 12, 0.6, datetime(2026, 11, 10), "Graben"
    ]  # fmt: skip
    assert sheet["A6"].value == "R2"
    assert (sheet["B5"].number_format, sheet["D5"].number_format) == ("0.00", "DD.MM.YY")


def test_a_declared_csv_takes_its_separator_decimal_point_and_encoding_and_hides_what_is_hidden(
    api, lead, fitter, sites
):
    got = api(fitter, "GET", "/api/exports/sites/liste?screen=sites")
    assert got.status_code == 200, got.text
    lines = got.content.decode("cp1252").splitlines()
    assert lines[0] == "NR|BEZ|BUDGET|MARGE"
    assert "B-1|Ringstraße|1234.50|" in lines


def test_a_layout_for_a_record_the_person_may_not_see_is_not_made(api, passes, sites):
    stranger = passes.person("Fremd")
    answer = api(stranger, "GET", f"/api/exports/sites/rohrbuch?record={sites[0]['id']}")
    assert answer.status_code in (403, 404)


# Everyone opens the module; what they are offered follows what they may do with its records.
@pytest.mark.parametrize(
    ("who", "reads", "imports", "files"),
    [
        ("lead", True, True, ["liste", "rohrbuch"]),
        ("fitter", True, False, ["liste", "rohrbuch"]),
        ("stranger", False, False, []),
    ],
)
def test_import_and_files_are_offered_only_to_whom_may_use_them(
    ask, passes, lead, fitter, who, reads, imports, files
):
    signed = {"lead": lead, "fitter": fitter, "stranger": passes.person("Fremd")}[who]
    module = ask(signed, "GET", "/api/meta")["modules"]["sites"]
    site = module["entities"]["site"]
    assert (site["can"]["read"], site.get("import", False)) == (reads, imports)
    assert sorted(module["exports"]) == files


# The graph's structure layer knows what the module declares of files and long work.
def test_the_structure_names_layouts_imports_photo_fields_and_long_work(package):
    declared = build(load_modules(package), load_capabilities(package))
    export = declared.nodes["export:sites.rohrbuch"]
    assert (export.kind, export.label, export.props["format"]) == ("export", "Rohrbuch", "xlsx")
    assert "module:sites owns export:sites.rohrbuch" in declared.edges
    assert "export:sites.rohrbuch depends_on entity:sites.trench" in declared.edges
    assert declared.nodes["entity:sites.site"].props["imported"] is True
    assert declared.nodes["field:sites.site.cover"].props["images"] is True
    assert declared.nodes["action:sites.recount"].props["long"] is True
    assert declared.nodes["action:sites.recount"].props["mails"] == ["position:Bauleitung"]
