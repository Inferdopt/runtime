from __future__ import annotations

import pytest

from module_platform.manifest.models import Navigation

PACKING = {"screen": "packing", "label": "Zu packen"}


def entry(n: int, positions: list[str], *items: list[str]) -> dict:
    return {
        "group": "Bestellungen",
        "title": f"Seite {n}",
        "positions": positions,
        "items": [PACKING | {"positions": item} for item in items],
    }


# Who finds a screen: an entry's positions narrow its items, an item's own narrow them further, and
# a screen listed twice is found by both; no positions anywhere is everyone.
@pytest.mark.parametrize(
    ("more", "seen"),
    [
        ([entry(0, ["Lager"], [])], {"Lager"}),
        ([entry(0, ["Lager", "Büro"], ["Büro"])], {"Büro"}),
        ([entry(0, ["Lager"], []), entry(1, ["Fahrer"], [])], {"Lager", "Fahrer"}),
        ([entry(0, ["Lager"], []), entry(1, [], [])], None),
    ],
)
def test_who_finds_a_screen(more: list[dict], seen: set[str] | None) -> None:
    main = [{"screen": "orders", "label": "Bestellungen"}]
    navigation = Navigation.model_validate({"items": main, "more": more})
    assert navigation.seen_by() == {
        "orders": None,
        "packing": None if seen is None else frozenset(seen),
    }
