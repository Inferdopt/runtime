from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

# An invoice as module code states it for an e-invoice (`ctx.documents.e_invoice`, docs/SDK.md):
# what it must hold before core writes the XML (EN 16931 and § 14 UStG), and its sums. Shared by
# the runtime, which tells the person what is missing, and core, which trusts no caller.
CENT = Decimal("0.01")
# Units as module code names them, and their code in UN/ECE Recommendation 20.
UNITS = {
    "piece": "H87", "hour": "HUR", "day": "DAY", "week": "WEE", "month": "MON", "minute": "MIN",
    "kg": "KGM", "g": "GRM", "t": "TNE", "m": "MTR", "km": "KMT", "m2": "MTK", "m3": "MTQ",
    "l": "LTR", "flat_rate": "LS", "set": "SET",
}  # fmt: skip


# How a line is taxed, the invoice's `tax` for every line that names none of its own: its VAT
# category, whether it carries a rate, the reason a line without VAT must state (its code list is
# VATEX), and what the standard then asks of the invoice.
@dataclass(frozen=True)
class Treatment:
    category: str
    rated: bool = False
    reason: str | None = None
    reason_code: str | None = None
    buyer_vat_id: bool = False
    seller_vat_id: bool = False
    # the invoice says why itself (`exemption_reason`)
    own_reason: bool = False
    # goods that leave the country: the XML names the country they go to (BR-IC-12)
    shipped: bool = False
    # no line of the invoice is taxed another way
    alone: bool = False
    # outside VAT altogether: the XML names neither a VAT id nor a rate (BR-O-02, BR-O-05)
    outside: bool = False


SMALL_BUSINESS = "Kein Ausweis von Umsatzsteuer, da Kleinunternehmer gemäß § 19 UStG"
REVERSE_CHARGE = "Steuerschuldnerschaft des Leistungsempfängers"
INTRA_COMMUNITY = "Steuerfreie innergemeinschaftliche Lieferung"
EXPORT = "Steuerfreie Ausfuhrlieferung"
NOT_TAXABLE = "Nicht steuerbare Leistung, der Leistungsort liegt im Ausland"
TREATMENTS = {
    "standard": Treatment("S", rated=True),
    "zero": Treatment("Z"),
    "exempt": Treatment("E", own_reason=True),
    "small_business": Treatment("E", reason=SMALL_BUSINESS, alone=True),
    "reverse_charge": Treatment(
        "AE", reason=REVERSE_CHARGE, reason_code="VATEX-EU-AE", buyer_vat_id=True
    ),
    "intra_community": Treatment(
        "K", reason=INTRA_COMMUNITY, reason_code="VATEX-EU-IC", buyer_vat_id=True,
        seller_vat_id=True, shipped=True,
    ),
    "export": Treatment("G", reason=EXPORT, reason_code="VATEX-EU-G", seller_vat_id=True),
    "not_taxable": Treatment(
        "O", reason=NOT_TAXABLE, reason_code="VATEX-EU-O", alone=True, outside=True
    ),
}  # fmt: skip
# What the invoice is, and its code in UNTDID 1001. A credit note states positive amounts.
KINDS = {"invoice": "380", "credit_note": "381"}
CURRENCY = re.compile(r"[A-Z]{3}")
IBAN_START = re.compile(r"\b([A-Z]{2})\d{2}")
# How long an IBAN is, by country (ISO 13616), for the countries that pay by SEPA.
IBAN_LENGTHS = {
    "AD": 24, "AT": 20, "BE": 16, "BG": 22, "CH": 21, "CY": 28, "CZ": 24, "DE": 22, "DK": 18,
    "EE": 20, "ES": 24, "FI": 18, "FR": 27, "GB": 22, "GI": 23, "GR": 27, "HR": 21, "HU": 28,
    "IE": 22, "IS": 26, "IT": 27, "LI": 21, "LT": 20, "LU": 20, "LV": 21, "MC": 27, "MT": 31,
    "NL": 18, "NO": 15, "PL": 28, "PT": 25, "RO": 24, "SE": 24, "SI": 19, "SK": 24, "SM": 27,
}  # fmt: skip
VAT_ID = re.compile(r"[A-Z]{2}[A-Z0-9+*]{2,12}")
GERMAN_VAT_ID = re.compile(r"DE\d{9}")
COUNTRY = re.compile(r"[A-Z]{2}")
# What an e-invoice needs, as `(path, what the person reads)`; a tuple of paths: one of them.
REQUIRED: tuple[tuple[str | tuple[str, ...], str], ...] = (
    ("number", "die Rechnungsnummer"),
    ("date", "das Rechnungsdatum"),
    ("delivered", "das Datum der Lieferung oder Leistung"),
    ("seller.name", "der Name des Absenders"),
    ("seller.street", "die Straße des Absenders"),
    ("seller.zip", "die Postleitzahl des Absenders"),
    ("seller.city", "der Ort des Absenders"),
    (("seller.vat_id", "seller.tax_number"), "die USt-IdNr. oder Steuernummer des Absenders"),
    ("buyer.name", "der Name des Empfängers"),
    ("buyer.zip", "die Postleitzahl des Empfängers"),
    ("buyer.city", "der Ort des Empfängers"),
    (("due", "payment_terms"), "das Zahlungsziel"),
)
LINE_REQUIRED = (("name", "die Bezeichnung"), ("quantity", "die Menge"), ("price", "der Preis"))
# EN 16931 takes a return as a negative quantity, never as a negative price or allowance
NEVER_NEGATIVE = ("price", "discount")
DATES = (
    ("date", "Rechnungsdatum"),
    ("delivered", "Leistungsdatum"),
    ("delivered_until", "Ende des Leistungszeitraums"),
    ("due", "Zahlungsziel"),
)
PARTIES = (("seller", "des Absenders"), ("buyer", "des Empfängers"))
NEGATIVE = (
    "Die Rechnung kommt auf einen negativen Betrag. Eine Gutschrift nennt ihre Beträge positiv "
    "und heißt Gutschrift."
)
NO_REASON = (
    "Es fehlt der Grund der Steuerbefreiung, zum Beispiel »steuerfrei nach § 4 Nr. 12 UStG«."
)
NOT_ALONE = "Bei dieser Besteuerung sind alle Positionen der Rechnung gleich besteuert."


@dataclass(frozen=True)
class Gap:
    field: str
    text: str


@dataclass(frozen=True)
class Line:
    net: Decimal
    rate: Decimal
    treatment: Treatment


# One row of the VAT breakdown: the lines of one category and rate, less their share of the
# invoice's discount.
@dataclass(frozen=True)
class Group:
    treatment: Treatment
    rate: Decimal
    discount: Decimal
    net: Decimal
    tax: Decimal


@dataclass(frozen=True)
class Sums:
    lines: tuple[Line, ...]
    groups: tuple[Group, ...]
    lines_net: Decimal
    discount: Decimal
    net: Decimal
    tax: Decimal
    total: Decimal
    # what the PDF's total differs by because it rounded line by line
    rounding: Decimal
    prepaid: Decimal
    due: Decimal


def cents(amount: Decimal) -> Decimal:
    return amount.quantize(CENT, rounding=ROUND_HALF_UP)


def number(value: Any) -> Decimal | None:
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        found = Decimal(str(value))
    except InvalidOperation:
        return None
    return found if found.is_finite() else None


def day(value: Any) -> date | None:
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value or ""))
    except ValueError:
        return None


def _at(invoice: Mapping[str, Any], path: str) -> Any:
    found: Any = invoice
    for part in path.split("."):
        found = found.get(part) if isinstance(found, Mapping) else None
    return found.strip() if isinstance(found, str) else found


def iban_holds(iban: str) -> bool:
    plain = re.sub(r"\s", "", iban).upper()
    if not re.fullmatch(r"[A-Z]{2}\d{2}[A-Z0-9]{10,30}", plain):
        return False
    digits = "".join(str(int(sign, 36)) for sign in plain[4:] + plain[:4])
    return int(digits) % 97 == 1


# The IBANs a text prints, however it groups their digits: read off the page they are exact,
# where a reading of the picture drops a zero.
def ibans(text: str) -> list[str]:
    starts = ((found.start(), IBAN_LENGTHS.get(found[1])) for found in IBAN_START.finditer(text))
    printed = (
        re.sub(r"\s", "", text[at : at + 2 * length])[:length] for at, length in starts if length
    )
    return list(dict.fromkeys(iban for iban in printed if iban_holds(iban)))


def said(amount: Decimal, currency: str) -> str:
    whole = f"{cents(amount):,.2f}".translate(str.maketrans(",.", ".,"))
    return f"{whole} {'€' if currency == 'EUR' else currency}"


def currency(invoice: Mapping[str, Any]) -> str:
    return str(invoice.get("currency") or "EUR").strip().upper()


def _taxed(invoice: Mapping[str, Any], line: Mapping[str, Any]) -> Treatment | None:
    return TREATMENTS.get(line.get("tax") or invoice.get("tax") or "standard")


# The sums of an invoice with a gap in its taxing count the line as taxed the standard way.
def _line(invoice: Mapping[str, Any], line: Mapping[str, Any]) -> Line:
    treatment = _taxed(invoice, line) or TREATMENTS["standard"]
    quantity, price = (number(line.get(key)) or Decimal(0) for key in ("quantity", "price"))
    gross = cents(quantity * price)
    return Line(
        gross - cents(number(line.get("discount")) or Decimal(0)),
        (number(line.get("rate")) or Decimal(0)) if treatment.rated else Decimal(0),
        treatment,
    )


# A discount on the whole invoice lowers each group by its share; the last takes what rounding left.
def _shares(amount: Decimal, nets: Sequence[Decimal]) -> list[Decimal]:
    whole = sum(nets, Decimal(0))
    if not (amount and whole):
        return [Decimal(0)] * len(nets)
    parts = [cents(amount * net / whole) for net in nets[:-1]]
    return [*parts, amount - sum(parts, Decimal(0))]


# A PDF that rounds tax line by line differs from the sum by at most half a cent per line.
def _slack(lines: Sequence[Any]) -> Decimal:
    return max(CENT, cents(len(lines) * CENT / 2))


# Tax is worked out per category and rate on the sum of its lines, as EN 16931 asks (BR-CO-17),
# never per line. `total` is what the PDF prints: a difference from rounding becomes `rounding`.
def sums(invoice: Mapping[str, Any]) -> Sums:
    lines = tuple(_line(invoice, line) for line in invoice.get("lines") or ())
    grouped: dict[tuple[Decimal, str], list[Line]] = {}
    for line in lines:
        grouped.setdefault((line.rate, line.treatment.category), []).append(line)
    keys = sorted(grouped)
    nets = [sum((line.net for line in grouped[key]), Decimal(0)) for key in keys]
    cut = _shares(cents(number(invoice.get("discount")) or Decimal(0)), nets)
    groups = tuple(
        Group(
            grouped[key][0].treatment, key[0], less, net - less, cents((net - less) * key[0] / 100)
        )
        for key, net, less in zip(keys, nets, cut, strict=True)
    )
    lines_net, discount = sum(nets, Decimal(0)), sum(cut, Decimal(0))
    tax = sum((group.tax for group in groups), Decimal(0))
    total, printed = lines_net - discount + tax, number(invoice.get("total"))
    near = printed is not None and abs(printed - total) <= _slack(lines)
    rounding = cents(printed) - total if near else Decimal(0)
    prepaid = cents(number(invoice.get("prepaid")) or Decimal(0))
    return Sums(
        lines, groups, lines_net, discount, lines_net - discount, tax, total, rounding, prepaid,
        total + rounding - prepaid,
    )  # fmt: skip


# Everything that keeps this invoice from becoming an e-invoice, each as a sentence for the person
# with the path of the value it is about; empty when core can write it.
def gaps(invoice: Mapping[str, Any]) -> list[Gap]:
    if (invoice.get("tax") or "standard") not in TREATMENTS:
        return [Gap("tax", "So eine Besteuerung kann die E-Rechnung nicht.")]
    found = [*_missing(invoice), *_wrong(invoice), *_taxing(invoice), *_lines(invoice)]
    return found or _amounts(invoice)


def _missing(invoice: Mapping[str, Any]) -> list[Gap]:
    return [
        Gap(paths[0], f"Es fehlt {said}.")
        for wanted, said in REQUIRED
        for paths in [(wanted,) if isinstance(wanted, str) else wanted]
        if not any(_at(invoice, path) for path in paths)
    ]


def _wrong(invoice: Mapping[str, Any]) -> list[Gap]:
    found = [
        Gap(path, f"Das {said} ist kein Datum.")
        for path, said in DATES
        if _at(invoice, path) and day(_at(invoice, path)) is None
    ]
    issued, due = day(_at(invoice, "date")), day(_at(invoice, "due"))
    if issued and due and due < issued:
        found.append(Gap("due", "Das Zahlungsziel liegt vor dem Rechnungsdatum."))
    for party, said in PARTIES:
        vat_id = re.sub(r"\s", "", str(_at(invoice, f"{party}.vat_id") or "")).upper()
        shape = GERMAN_VAT_ID if vat_id.startswith("DE") else VAT_ID
        if vat_id and not shape.fullmatch(vat_id):
            found.append(Gap(f"{party}.vat_id", f"Die USt-IdNr. {said} stimmt so nicht: {vat_id}."))
        if not COUNTRY.fullmatch(str(_at(invoice, f"{party}.country") or "DE")):
            found.append(Gap(f"{party}.country", f"Das Land {said} ist kein Kürzel wie DE."))
    iban = _at(invoice, "iban")
    if iban and not iban_holds(str(iban)):
        found.append(Gap("iban", f"Die IBAN stimmt so nicht: {iban}."))
    if (invoice.get("kind") or "invoice") not in KINDS:
        found.append(Gap("kind", "So eine Art von Rechnung kann die E-Rechnung nicht."))
    if not CURRENCY.fullmatch(currency(invoice)):
        found.append(Gap("currency", "Die Währung ist kein Kürzel wie EUR oder USD."))
    return found


# What the ways the lines are taxed ask of the invoice.
def _taxing(invoice: Mapping[str, Any]) -> list[Gap]:
    used = {_taxed(invoice, line) for line in invoice.get("lines") or ()} - {None}
    asked = (
        ("buyer_vat_id", "buyer.vat_id", "Es fehlt die USt-IdNr. des Empfängers."),
        ("seller_vat_id", "seller.vat_id", "Es fehlt die USt-IdNr. des Absenders."),
        ("own_reason", "exemption_reason", NO_REASON),
    )
    found = [
        Gap(path, text)
        for flag, path, text in asked
        if any(getattr(treatment, flag) for treatment in used) and not _at(invoice, path)
    ]
    if len(used) > 1 and any(treatment.alone for treatment in used):
        found.append(Gap("tax", NOT_ALONE))
    return found


# What is wrong with the amounts of an invoice whose lines are complete.
def _amounts(invoice: Mapping[str, Any]) -> list[Gap]:
    figured, money = sums(invoice), currency(invoice)
    stated = {key: number(invoice.get(key)) or Decimal(0) for key in ("discount", "prepaid")}
    found = [
        Gap(key, f"{said_} ist nie negativ.")
        for key, said_ in (("discount", "Der Rabatt"), ("prepaid", "Der schon gezahlte Betrag"))
        if stated[key] < 0
    ]
    if stated["discount"] > max(figured.lines_net, Decimal(0)):
        found.append(Gap("discount", "Der Rabatt ist höher als die Summe der Positionen."))
    if found:
        return found
    if figured.total < 0:
        return [Gap("kind", NEGATIVE)]
    printed = number(invoice.get("total"))
    if printed is not None and cents(printed) != figured.total + figured.rounding:
        figured_said, on_pdf = said(figured.total, money), said(printed, money)
        text = f"Die Positionen ergeben {figured_said}, auf der Rechnung stehen {on_pdf}."
        return [Gap("total", text)]
    return []


def _line_gaps(index: int, line: Mapping[str, Any], treatment: Treatment | None) -> list[Gap]:
    at, rate = f"lines.{index}", number(line.get("rate"))
    held = {"name": str(line.get("name") or "").strip(), "quantity": number(line.get("quantity")),
            "price": number(line.get("price"))}  # fmt: skip
    found = [
        Gap(f"{at}.{key}", f"Bei Position {index} fehlt {said}.")
        for key, said in LINE_REQUIRED
        if held[key] in (None, "")
    ]
    if any((number(line.get(key)) or 0) < 0 for key in NEVER_NEGATIVE):
        said = f"Bei Position {index} sind Preis und Rabatt nie negativ, nur die Menge."
        found.append(Gap(f"{at}.price", said))
    if (line.get("unit") or "piece") not in UNITS:
        found.append(Gap(f"{at}.unit", f"Bei Position {index} fehlt die Einheit."))
    if treatment is None:
        said = f"So wie Position {index} besteuert ist, kann die E-Rechnung es nicht."
        return [*found, Gap(f"{at}.tax", said)]
    if treatment.rated and not (rate and rate > 0):
        found.append(Gap(f"{at}.rate", f"Bei Position {index} fehlt der Steuersatz."))
    if not treatment.rated and rate:
        said = f"Position {index} hat einen Steuersatz, wird aber ohne USt berechnet."
        found.append(Gap(f"{at}.rate", said))
    return found


def _lines(invoice: Mapping[str, Any]) -> list[Gap]:
    lines: Sequence[Mapping[str, Any]] = invoice.get("lines") or ()
    if not lines:
        return [Gap("lines", "Es fehlen die Positionen.")]
    return [
        gap
        for index, line in enumerate(lines, 1)
        for gap in _line_gaps(index, line, _taxed(invoice, line))
    ]
