from __future__ import annotations

import pytest
from foundation_support import changed

from module_platform.data.schema import Schema
from module_platform.rights.model import rule_text, words

SECOND = {"type": "ref", "to": "customers.customer", "label": "Rechnung an"}


@pytest.mark.parametrize(
    ("changes", "rule", "op", "said"),
    [
        ([], "follows:customer", "read", "Angebote von Kunden, die man sehen darf"),
        ([], "follows:customer", "write", "Angebote von Kunden, die man ändern darf"),
        (
            [("customers", "entities.customer.label.many", "Projekte")],
            "follows:customer",
            "read",
            "Angebote von Projekten, die man sehen darf",
        ),
        (
            [("customers", "entities.customer.label.many", "Autos")],
            "follows:customer",
            "write",
            "Angebote von Autos, die man ändern darf",
        ),
        # two references to the same kind of record are told apart by the field
        (
            [("offers", "entities.offer.fields.billed_to", SECOND)],
            "follows:billed_to",
            "read",
            "Angebote von Kunden (Rechnung an), die man sehen darf",
        ),
        # a rule kept from an earlier version, whose reference is gone
        ([], "follows:project", "read", "je nach „project“"),
        ([], "team", "write", "eigene und die des Teams"),
    ],
)
def test_a_rule_reads_as_a_person_would_say_it(fixture_manifests, changes, rule, op, said):
    schema = Schema(changed(fixture_manifests, changes))
    assert words(schema, "offers.offer", rule, op) == said


def test_several_rules_add_up_in_one_sentence(fixture_manifests):
    schema = Schema(fixture_manifests)
    text = rule_text(schema, "offers.offer", ["own", "follows:customer"], [], ["margin"])
    assert text == (
        "sehen: nur eigene und Angebote von Kunden, die man sehen darf · ändern: nichts · "
        "verborgen: Marge"
    )
