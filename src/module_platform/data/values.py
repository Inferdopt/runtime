from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID
from zoneinfo import ZoneInfo

from module_platform.data.errors import Invalid
from module_platform.manifest.models import FieldSpec

TEXT_TYPES = frozenset({"text", "longtext", "email", "phone", "url", "color", "choice"})
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s.]+$")
_PHONE = re.compile(r"^\+?[0-9 ()/.-]{4,30}$")
# How a figure reads, as the shell writes it (shell/src/lib/format.ts): the fewest and most
# decimals, whether four digits stand together (2026; 12.500 is grouped) and what follows.
_FIGURES: dict[str, tuple[int, int, bool, str]] = {
    "int": (0, 0, True, ""),
    "decimal": (0, 4, False, ""),
    "money": (2, 2, False, "\u00a0€"),
    "percent": (0, 4, False, " %"),
}
_MONTHS = ("Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September",
           "Oktober", "November", "Dezember")  # fmt: skip
# what people write besides the figure: grouping spaces, the currency, the percent sign
_NOT_A_FIGURE = re.compile(r"[\s\u00a0€%]")
_GERMAN_DAY = re.compile(r"^(\d{1,2})\.(\d{1,2})\.(\d{4})$")


# The periods a date field may be snapped to (`snap`): the first day of the period any day is
# in, the first day of the next one, and how people read it.
@dataclass(frozen=True)
class Period:
    first: Callable[[date], date]
    after: Callable[[date], date]
    text: Callable[[date], str]


PERIODS: dict[str, Period] = {
    "week": Period(
        lambda day: day - timedelta(days=day.weekday()),
        lambda first: first + timedelta(weeks=1),
        lambda first: (
            f"KW {first.isocalendar().week} · "
            f"{first:%d.%m.}\u2013{first + timedelta(days=6):%d.%m.}"
        ),
    ),
    "month": Period(
        lambda day: day.replace(day=1),
        lambda first: (first + timedelta(days=32)).replace(day=1),
        lambda first: f"{_MONTHS[first.month - 1]} {first.year}",
    ),
}


# The first days of every period from the one `first` is in up to the one `last` is in.
def periods(snap: str, first: date, last: date) -> Iterator[date]:
    period = PERIODS[snap]
    day = period.first(first)
    while day <= last:
        yield day
        day = period.after(day)


def label(name: str, spec: FieldSpec) -> str:
    return spec.label or name.replace("_", " ").capitalize()


def _text(spec: FieldSpec, value: Any) -> str | None:
    if isinstance(value, bool) or not isinstance(value, str | int | float | Decimal):
        raise ValueError
    return str(value).strip() or None


def _longtext(spec: FieldSpec, value: Any) -> str | None:
    if not isinstance(value, str):
        raise ValueError
    return value if value.strip() else None


def _int(spec: FieldSpec, value: Any) -> int:
    if isinstance(value, bool) or not isinstance(value, int | float | Decimal | str):
        raise ValueError
    number = _decimal(spec, value)
    if number != number.to_integral_value():
        raise ValueError
    return int(number)


def _decimal(spec: FieldSpec, value: Any) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, int | float | Decimal | str):
        raise ValueError
    text = _NOT_A_FIGURE.sub("", str(value))
    if "," in text:
        text = text.replace(".", "").replace(",", ".")
    try:
        number = Decimal(text)
    except InvalidOperation:
        raise ValueError from None
    if not number.is_finite():
        raise ValueError
    return number


def _bool(spec: FieldSpec, value: Any) -> bool:
    if not isinstance(value, bool):
        raise ValueError
    return value


# ISO or as Germans write it (30.11.2026); a snapped field keeps the first day of the period.
def _date(spec: FieldSpec, value: Any) -> date:
    if isinstance(value, datetime):
        raise ValueError
    day = value if isinstance(value, date) else _day(_string(value))
    return PERIODS[spec.snap].first(day) if spec.snap else day


def _day(text: str) -> date:
    german = _GERMAN_DAY.match(text)
    if german:
        return date(int(german[3]), int(german[2]), int(german[1]))
    return date.fromisoformat(text)


def _datetime(spec: FieldSpec, value: Any) -> datetime:
    moment = value if isinstance(value, datetime) else datetime.fromisoformat(_string(value))
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


# An option by its value or by its label as people read it (" geplant " is `planned`).
def _choice(spec: FieldSpec, value: Any) -> str:
    said = _string(value)
    found = next((o for o in spec.options if said == o.value), None) or next(
        (o for o in spec.options if said.casefold() == o.label.casefold()), None
    )
    if found is None:
        raise ValueError
    return found.value


def _email(spec: FieldSpec, value: Any) -> str:
    return _matching(_EMAIL, value)


def _phone(spec: FieldSpec, value: Any) -> str:
    text = _matching(_PHONE, value)
    if sum(character.isdigit() for character in text) < 4:
        raise ValueError
    return text


# #1f5fbf or the short #15b, kept as six small hex digits
def _color(spec: FieldSpec, value: Any) -> str:
    text = _string(value).lower()
    if not re.fullmatch(r"#([0-9a-f]{3}|[0-9a-f]{6})", text):
        raise ValueError
    return text if len(text) == 7 else "#" + "".join(digit * 2 for digit in text[1:])


def _url(spec: FieldSpec, value: Any) -> str:
    text = _string(value)
    address = text if "://" in text else f"https://{text}"
    parts = urlsplit(address)
    if parts.scheme not in ("http", "https") or "." not in parts.netloc or " " in address:
        raise ValueError
    return address


def _id(spec: FieldSpec, value: Any) -> str:
    return str(value if isinstance(value, UUID) else UUID(_string(value)))


def _string(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError
    return value.strip()


def _matching(pattern: re.Pattern[str], value: Any) -> str:
    text = _string(value)
    if not pattern.match(text):
        raise ValueError
    return text


PARSERS: dict[str, tuple[Callable[[FieldSpec, Any], Any], str]] = {
    "text": (_text, "„{label}“ muss ein Text sein."),
    "longtext": (_longtext, "„{label}“ muss ein Text sein."),
    "int": (_int, "„{label}“ muss eine ganze Zahl sein."),
    "decimal": (_decimal, "„{label}“ muss eine Zahl sein."),
    "money": (_decimal, "„{label}“ muss ein Betrag sein, zum Beispiel 12,50."),
    "percent": (_decimal, "„{label}“ muss eine Zahl sein."),
    "bool": (_bool, "„{label}“ kann nur Ja oder Nein sein."),
    "date": (_date, "„{label}“ ist kein Datum."),
    "datetime": (_datetime, "„{label}“ ist kein Zeitpunkt."),
    "choice": (_choice, "„{label}“ kann nur {options} sein."),
    "email": (_email, "„{label}“ sieht nicht wie eine E-Mail-Adresse aus."),
    "phone": (_phone, "„{label}“ sieht nicht wie eine Telefonnummer aus."),
    "url": (_url, "„{label}“ sieht nicht wie eine Internetadresse aus."),
    "color": (_color, "„{label}“ ist keine Farbe. Schreib sie wie #1F5FBF."),
    "ref": (_id, "Der Eintrag in „{label}“ passt nicht."),
    "person": (_id, "Die Person in „{label}“ passt nicht."),
    "file": (_id, "Die Datei in „{label}“ passt nicht."),
}


def parse(name: str, spec: FieldSpec, value: Any) -> Any:
    if value is None or value == "":
        return None
    parser, message = PARSERS[spec.type]
    try:
        return parser(spec, value)
    except ValueError:
        options = " oder ".join(f"„{option.label}“" for option in spec.options)
        raise Invalid(
            message.format(label=label(name, spec), options=options), field=name
        ) from None


def required(name: str, spec: FieldSpec) -> Invalid:
    return Invalid(f"Füll „{label(name, spec)}“ aus.", field=name)


def to_json(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {key: to_json(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [to_json(item) for item in value]
    return _scalar(value)


def _scalar(value: Any) -> Any:
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, datetime):
        return value.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
    if isinstance(value, date | UUID):
        return str(value)
    return value


# What `to_json` makes of a value, written in one pass of json's own encoder: only the values it
# cannot write itself come back here, not each of the thousands in a large answer (meta).
def json_bytes(value: Any) -> bytes:
    text = json.dumps(
        value, ensure_ascii=False, allow_nan=False, separators=(",", ":"), default=_unknown
    )
    return text.encode()


def _unknown(value: Any) -> Any:
    if isinstance(value, Mapping):
        return dict(value)
    written = _scalar(value)
    if written is value:
        raise TypeError(f"{type(value).__name__} is not JSON")
    return written


# A dashboard tile's figure, of a field of this type (a count is an `int`); none is a dash.
def figure_text(kind: str, value: Decimal | float | None) -> str:
    if value is None:
        return "\u2013"
    fewest, most, together, unit = _FIGURES[kind]
    number = Decimal(str(value)).quantize(Decimal(1).scaleb(-most), ROUND_HALF_UP)
    grouped = "" if together and abs(number) < 10_000 else ","
    whole, _, decimals = f"{number:{grouped}.{most}f}".partition(".")
    decimals = decimals.rstrip("0").ljust(fewest, "0")
    text = whole.replace(",", ".") + (f",{decimals}" if decimals else "")
    return text + unit


def display(spec: FieldSpec, value: Any, zone: ZoneInfo) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "Ja" if value else "Nein"
    if isinstance(value, datetime):
        return value.astimezone(zone).strftime("%d.%m.%Y %H:%M")
    if isinstance(value, date) and spec.snap:
        period = PERIODS[spec.snap]
        return period.text(period.first(value))
    if isinstance(value, date):
        return value.strftime("%d.%m.%Y")
    if isinstance(value, Decimal):
        return format(value, "f").replace(".", ",")
    return next((option.label for option in spec.options if option.value == value), str(value))
