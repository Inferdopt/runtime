from __future__ import annotations

import io
from datetime import datetime

import pytest
from openpyxl import Workbook, load_workbook

from module_platform.data.errors import Invalid
from module_platform.exchange import sheets


def test_a_printed_report_is_read_line_by_line_as_it_stands(tmp_path):
    book = Workbook()
    sheet = book.active
    sheet["A1"], sheet["L1"] = "Debitor - Aufträge", datetime(2026, 12, 8)
    sheet["A4"], sheet["B4"] = "000001", "Personalverkauf"
    sheet["F5"] = 50
    path = tmp_path / "report.xlsx"
    book.save(path)
    lines = sheets.grid(path, sheets.XLSX, 5)
    assert (lines[0][0], lines[0][11]) == ("Debitor - Aufträge", datetime(2026, 12, 8))
    assert not any(lines[1]) and not any(lines[2])
    assert lines[3][:2] == ["000001", "Personalverkauf"]
    assert lines[4][5] == 50
    with pytest.raises(Invalid, match="mehr als 4 Zeilen"):
        sheets.grid(path, sheets.XLSX, 4)


def _written(sheet: dict, font: dict | None = None):
    return load_workbook(io.BytesIO(sheets.workbook([sheet], font))).worksheets[0]


def test_a_workbook_cell_carries_its_font_fill_border_alignment_and_format():
    cell = {
        "value": 0.02835,
        "font": {"size": 16, "italic": True, "colour": "ff0000"},
        "fill": "C0C0C0",
        "border": {"left": "hair", "top": "medium"},
        "align": {"horizontal": "center", "vertical": "top", "wrap": True},
        "format": "0.0000",
    }
    sheet = _written({"name": "Dienstag", "cells": {"D5": cell}}, {"name": "Arial", "size": 10})
    written = sheet["D5"]
    font, fill, border, align = written.font, written.fill, written.border, written.alignment
    assert (font.name, font.sz, font.i, font.b, font.color.rgb) == (
        "Arial",
        16,
        True,
        False,
        "FFFF0000",
    )
    assert (fill.fill_type, fill.fgColor.rgb) == ("solid", "FFC0C0C0")
    sides = [getattr(border, side).style for side in ("left", "right", "top", "bottom")]
    assert sides == ["hair", None, "medium", None]
    assert (align.horizontal, align.vertical, align.wrap_text) == ("center", "top", True)
    assert written.number_format == "0.0000"


def test_a_workbook_cell_without_a_font_has_the_workbooks():
    sheet = _written(
        {"cells": {"A1": "Ofen I", "B1": {"value": "x", "border": "thin"}}},
        {"name": "Arial", "size": 10},
    )
    assert [(sheet[at].font.name, sheet[at].font.sz) for at in ("A1", "B1")] == [("Arial", 10)] * 2
    assert {
        getattr(sheet["B1"].border, side).style for side in ("left", "right", "top", "bottom")
    } == {"thin"}


def test_a_workbook_sheet_carries_heights_hidden_rows_merges_view_and_print_setup():
    sheet = _written(
        {
            "name": "Dienstag 08.12",
            "cells": {"B2": "Ofen I"},
            "widths": {"B": 12.5},
            "heights": {4: 5.25, "5": 20.25},
            "hidden": {"rows": [22, 23], "columns": ["N"]},
            "merged": ["B1:E1"],
            "freeze": "A4",
            "view": {"zoom": 70, "zeros": False},
            "print": {
                "area": "A1:M113",
                "landscape": True,
                "paper": "A4",
                "fit": (1, 1),
                "margins": {"left": 0.5, "top": 1.3},
                "header": {"left": "&A", "center": {"text": "Tagesprogramm", "font": "Arial,Fett"}},
                "footer": {"left": {"text": "Verteiler", "size": 11}, "right": "&F"},
                "gridlines": True,
                "centered": True,
            },
        }
    )
    assert sheet.title == "Dienstag 08.12"
    assert (sheet.row_dimensions[4].height, sheet.row_dimensions[5].height) == (5.25, 20.25)
    assert [sheet.row_dimensions[row].hidden for row in (21, 22, 23)] == [False, True, True]
    assert sheet.column_dimensions["N"].hidden and sheet.column_dimensions["B"].width == 12.5
    assert [str(area) for area in sheet.merged_cells.ranges] == ["B1:E1"]
    assert sheet.freeze_panes == "A4"
    assert (sheet.sheet_view.zoomScale, sheet.sheet_view.showZeros) == (70, False)
    setup, options, margins = sheet.page_setup, sheet.print_options, sheet.page_margins
    assert sheet.print_area == "'Dienstag 08.12'!$A$1:$M$113"
    assert (setup.orientation, setup.paperSize, setup.fitToWidth, setup.fitToHeight) == (
        "landscape",
        9,
        1,
        1,
    )
    assert sheet.sheet_properties.pageSetUpPr.fitToPage
    assert (round(margins.left * 2.54, 6), round(margins.top * 2.54, 6)) == (0.5, 1.3)
    assert (options.gridLines, options.horizontalCentered, options.verticalCentered) == (True,) * 3
    header, footer = sheet.oddHeader, sheet.oddFooter
    assert (header.left.text, header.center.text, header.center.font) == (
        "&A",
        "Tagesprogramm",
        "Arial,Fett",
    )
    assert (footer.left.text, footer.left.size, footer.right.text) == ("Verteiler", 11, "&F")


@pytest.mark.parametrize(
    ("sheet", "said"),
    [
        ({"cells": {"A1": {"value": 1, "colour": "FF0000"}}}, "a cell knows no colour"),
        ({"cells": {"A1": {"value": 1, "font": {"color": "FF0000"}}}}, "a font knows no color"),
        ({"cells": {"A1": {"value": 1, "fill": "red"}}}, "six hex digits"),
        ({"cells": {"A1": {"value": 1, "border": {"middle": "thin"}}}}, "a border knows no middle"),
        ({"cells": {"A1": {"value": 1, "border": "fat"}}}, "must be one of"),
        ({"print": {"paper": "A6"}}, "the paper is one of"),
        ({"print": {"orientation": "landscape"}}, "the print setup knows no orientation"),
        ({"rows": {4: 5.25}}, "a sheet knows no rows"),
    ],
)
def test_a_workbook_refuses_what_it_cannot_express(sheet, said):
    with pytest.raises(ValueError, match=said):
        sheets.workbook([sheet])
