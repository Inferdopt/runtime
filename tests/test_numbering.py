from __future__ import annotations

from datetime import date
from types import SimpleNamespace
from typing import Any

import pytest

from module_platform.data.numbering import next_number
from module_platform.manifest.models import FieldSpec


class Counting:
    def __init__(self, value: int) -> None:
        self.value, self.asked = value, []

    def today(self) -> date:
        return date(2026, 11, 25)

    def execute(self, statement: str, values: dict[str, Any]) -> Any:
        self.asked.append(values)
        return SimpleNamespace(fetchone=lambda: {"value": self.value})


@pytest.mark.parametrize(
    ("spec", "counter", "shown"),
    [
        (
            FieldSpec(type="text", auto="AN-{year}-{seq:4}"),
            "offers.offer.number:AN-2026-",
            "AN-2026-0007",
        ),
        (
            FieldSpec(type="text", auto="{seq}", counter="vorgang", start=64945),
            "counter:vorgang:",
            "7",
        ),
    ],
)
def test_a_number_comes_from_the_fields_own_run_or_a_shared_one(spec, counter, shown):
    session = Counting(7)
    info = SimpleNamespace(key="offers.offer", fields={"number": spec})
    assert next_number(session, info, "number") == shown  # type: ignore[arg-type]
    assert session.asked == [{"name": counter, "start": spec.start or 1}]


def test_counter_and_start_belong_to_an_auto_field():
    with pytest.raises(ValueError, match="belong to an `auto` field"):
        FieldSpec(type="text", counter="vorgang")
