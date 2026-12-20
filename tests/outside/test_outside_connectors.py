from __future__ import annotations

from decimal import Decimal

import pytest

from module_platform.data.errors import ModuleMistake, NotAvailable
from module_platform.sdk.testing import Org

VOUCHERS = [
    {"id": "a1", "voucherNumber": "AG-0001", "totalAmount": 1250.5},
    {"id": "a2", "voucherNumber": "AG-0002", "totalAmount": 99},
]


def test_quotes_are_mirrored_from_lexware(radar: Org, sales) -> None:
    calls = radar.connector("lexware", {"LEXWARE_LIST_VOUCHERS": VOUCHERS})
    assert sales.action("sync_quotes")["message"] == "2 Angebote"
    assert sales.action("sync_quotes")["message"] == "2 Angebote"
    quotes = sales.records("quote").list(sort="number")
    assert [(q["number"], q["total"]) for q in quotes] == [
        ("AG-0001", Decimal("1250.50")),
        ("AG-0002", Decimal("99.00")),
    ]
    assert calls[0] == {
        "kind": "connector", "module": "radar", "person": sales.id, "connector": "lexware",
        "action": "LEXWARE_LIST_VOUCHERS", "mode": "read",
        "arguments": {"voucherType": "quotation", "voucherStatus": "any"},
    }  # fmt: skip


@pytest.mark.parametrize(
    ("action", "said"),
    [
        ("other_action", "does not list under `connectors.lexware.operations`"),
        ("push_quote", "declares with `access: read`"),
    ],
)
def test_a_module_calls_only_what_it_declared(radar: Org, sales, action, said) -> None:
    radar.connector("lexware", {"LEXWARE_LIST_CONTACTS": []})
    with pytest.raises(ModuleMistake, match=said):
        sales.action(action)


def test_a_refusal_reaches_the_person_as_a_sentence(radar: Org, sales) -> None:
    def refuse(action, arguments):
        raise NotAvailable("Lexware Office ist nicht verbunden. Verbinde es unter „Verbindungen“.")

    radar.connector("lexware", refuse)
    with pytest.raises(NotAvailable, match="Verbinde es unter „Verbindungen“"):
        sales.action("sync_quotes")
    assert sales.records("quote").count() == 0
