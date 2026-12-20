from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta, timezone
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from module_platform.data.errors import Invalid
from module_platform.data.values import display, figure_text, json_bytes, parse, to_json
from module_platform.manifest.models import FieldSpec, Option

ID = "0197a000-0000-7000-8000-000000000000"
CHOICE = FieldSpec(type="choice", label="Status", options=(Option(value="open", label="Offen"),))


def spec(kind: str) -> FieldSpec:
    return (
        CHOICE
        if kind == "choice"
        else FieldSpec(type=kind, label="Feld", to="a.b" if kind == "ref" else None)
    )


@pytest.mark.parametrize(
    ("kind", "given", "stored"),
    [
        ("text", "  Müller  ", "Müller"),
        ("text", 80331, "80331"),
        ("text", "", None),
        ("text", None, None),
        ("longtext", "  Zeile 1\n\nZeile 2\n", "  Zeile 1\n\nZeile 2\n"),
        ("longtext", " \n ", None),
        ("int", 7, 7),
        ("int", "7", 7),
        ("int", 7.0, 7),
        ("decimal", "12,5", Decimal("12.5")),
        ("money", "1.250,50", Decimal("1250.50")),
        ("money", 1250.5, Decimal("1250.5")),
        ("money", "1250.50", Decimal("1250.50")),
        ("percent", 19, Decimal(19)),
        ("bool", False, False),
        ("date", "2026-11-20", date(2026, 11, 20)),
        ("date", date(2026, 11, 20), date(2026, 11, 20)),
        ("datetime", "2026-11-20T21:04:11Z", datetime(2026, 11, 20, 21, 4, 11, tzinfo=UTC)),
        ("datetime", "2026-11-20T21:04:11", datetime(2026, 11, 20, 21, 4, 11, tzinfo=UTC)),
        ("datetime", "2026-11-20T22:04:11+01:00",
         datetime(2026, 11, 20, 22, 4, 11, tzinfo=timezone(timedelta(hours=1)))),
        ("choice", "open", "open"),
        ("choice", " offen ", "open"),
        ("decimal", " 7,5 ", Decimal("7.5")),
        ("decimal", "7.5", Decimal("7.5")),
        ("money", "12,50\u00a0€", Decimal("12.50")),
        ("percent", "19 %", Decimal(19)),
        ("date", " 2.12.2026 ", date(2026, 12, 2)),
        ("email", " Info@Mueller.example ", "Info@Mueller.example"),
        ("phone", "+49 (221) 12 34-56", "+49 (221) 12 34-56"),
        ("url", "www.mueller.example/kontakt", "https://www.mueller.example/kontakt"),
        ("url", "http://mueller.example", "http://mueller.example"),
        ("color", "#1F5FBF", "#1f5fbf"),
        ("color", " #15b ", "#1155bb"),
        ("ref", ID.upper(), ID),
        ("person", UUID(ID), ID),
        ("file", ID, ID),
    ],
)  # fmt: skip
def test_values_are_read_leniently(kind, given, stored):
    assert parse("field", spec(kind), given) == stored


@pytest.mark.parametrize(
    ("kind", "given", "message"),
    [
        ("text", True, "„Feld“ muss ein Text sein."),
        ("text", {"a": 1}, "„Feld“ muss ein Text sein."),
        ("longtext", 5, "„Feld“ muss ein Text sein."),
        ("int", "sieben", "„Feld“ muss eine ganze Zahl sein."),
        ("int", 7.5, "„Feld“ muss eine ganze Zahl sein."),
        ("int", True, "„Feld“ muss eine ganze Zahl sein."),
        ("decimal", "1.2.3", "„Feld“ muss eine Zahl sein."),
        ("decimal", "NaN", "„Feld“ muss eine Zahl sein."),
        ("decimal", float("inf"), "„Feld“ muss eine Zahl sein."),
        ("money", "zwölf", "„Feld“ muss ein Betrag sein, zum Beispiel 12,50."),
        ("bool", "ja", "„Feld“ kann nur Ja oder Nein sein."),
        ("bool", 1, "„Feld“ kann nur Ja oder Nein sein."),
        ("date", "31.02.2026", "„Feld“ ist kein Datum."),
        ("date", datetime(2026, 11, 20, tzinfo=UTC), "„Feld“ ist kein Datum."),
        ("date", 20261120, "„Feld“ ist kein Datum."),
        ("datetime", "gestern", "„Feld“ ist kein Zeitpunkt."),
        ("choice", "closed", "„Status“ kann nur „Offen“ sein."),
        ("choice", ["open"], "„Status“ kann nur „Offen“ sein."),
        ("email", "info@mueller", "„Feld“ sieht nicht wie eine E-Mail-Adresse aus."),
        ("email", "a b@c.example", "„Feld“ sieht nicht wie eine E-Mail-Adresse aus."),
        ("phone", "12", "„Feld“ sieht nicht wie eine Telefonnummer aus."),
        ("phone", "+++---", "„Feld“ sieht nicht wie eine Telefonnummer aus."),
        ("url", "ftp://mueller.example", "„Feld“ sieht nicht wie eine Internetadresse aus."),
        ("url", "keine adresse", "„Feld“ sieht nicht wie eine Internetadresse aus."),
        ("color", "blau", "„Feld“ ist keine Farbe. Schreib sie wie #1F5FBF."),
        ("color", "#12345", "„Feld“ ist keine Farbe. Schreib sie wie #1F5FBF."),
        ("ref", "42", "Der Eintrag in „Feld“ passt nicht."),
        ("person", 42, "Die Person in „Feld“ passt nicht."),
        ("file", "x", "Die Datei in „Feld“ passt nicht."),
    ],
)
def test_wrong_values_get_a_message_for_a_person(kind, given, message):
    with pytest.raises(Invalid) as refused:
        parse("field", spec(kind), given)
    assert (refused.value.message, refused.value.field) == (message, "field")


@pytest.mark.parametrize(
    ("snap", "given", "stored", "shown"),
    [
        ("week", "2026-12-02", date(2026, 11, 30), "KW 49 · 30.11.\u201306.12."),
        ("week", date(2026, 11, 30), date(2026, 11, 30), "KW 49 · 30.11.\u201306.12."),
        ("week", "03.01.2027", date(2026, 12, 28), "KW 53 · 28.12.\u201303.01."),
        ("month", "2026-12-24", date(2026, 12, 1), "Dezember 2026"),
        ("month", "31.03.2027", date(2027, 3, 1), "März 2027"),
    ],
)
def test_a_snapped_day_is_kept_as_the_first_day_of_its_period(snap, given, stored, shown):
    field = FieldSpec(type="date", label="Woche", snap=snap)
    assert parse("week", field, given) == stored
    assert display(field, stored, ZoneInfo("Europe/Berlin")) == shown


def test_only_a_date_field_snaps():
    with pytest.raises(ValidationError, match="`snap` is only for date fields"):
        FieldSpec(type="datetime", snap="week")


def test_json_and_display():
    moment = datetime(2026, 11, 20, 22, 4, 11, 987654, tzinfo=timezone(timedelta(hours=1)))
    record = {"total": Decimal("1250.00"), "tiny": Decimal("0.000001"), "day": date(2026, 11, 20),
              "at": moment, "id": UUID(ID), "nested": [{"n": Decimal("1.5")}], "flag": True,
              "none": None}  # fmt: skip
    assert to_json(record) == {
        "total": "1250.00",
        "tiny": "0.000001",
        "day": "2026-11-20",
        "at": "2026-11-20T21:04:11Z",
        "id": ID,
        "nested": [{"n": "1.5"}],
        "flag": True,
        "none": None,
    }
    # a reply writes the same in one pass of json's encoder, a tuple and any mapping included
    assert json.loads(json_bytes(record | {"pair": (1, "ü")})) == to_json(record) | {
        "pair": [1, "ü"]
    }
    with pytest.raises(TypeError):
        json_bytes({"kinds": {"a"}})
    berlin = ZoneInfo("Europe/Berlin")
    shown = [
        display(spec(kind), value, berlin)
        for kind, value in (
            ("choice", "open"), ("date", date(2026, 11, 20)), ("datetime", moment), ("bool", True),
            ("money", Decimal("1250.50")), ("text", None), ("int", 3),
        )
    ]  # fmt: skip
    assert shown == ["Offen", "20.11.2026", "20.11.2026 22:04", "Ja", "1250,50", "", "3"]


# As the shell's dashboard tiles write them (shell/src/lib/format.ts).
@pytest.mark.parametrize(
    ("kind", "value", "text"),
    [
        ("int", 3, "3"),
        ("int", 2026, "2026"),
        ("int", 12500, "12.500"),
        ("int", Decimal("2.5"), "3"),
        ("decimal", Decimal("1234.56789"), "1.234,5679"),
        ("decimal", Decimal("2.000"), "2"),
        ("money", Decimal("1234.5"), "1.234,50\u00a0€"),
        ("money", 0, "0,00\u00a0€"),
        ("money", Decimal("-12500.456"), "-12.500,46\u00a0€"),
        ("percent", Decimal("19.50"), "19,5 %"),
        ("int", None, "\u2013"),
    ],
)
def test_a_figure_reads_like_a_dashboard_tile(kind, value, text):
    assert figure_text(kind, value) == text
