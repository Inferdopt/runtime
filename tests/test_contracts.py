from __future__ import annotations

import pytest
from foundation_support import REMOVE, changed

from module_platform.manifest.contracts import Contracts, changes, item_parts

# customers promises the day it last called a customer; offers starts using it
PROMISED = ["name", "email", "phone", "street", "zip", "city"]
CALLED = [
    ("customers", "entities.customer.fields.called_on", {"type": "date", "label": "Angerufen am"}),
    ("customers", "promises.entities.customer", [*PROMISED, "called_on"]),
]
USES_CALLED = [("offers", "uses.customers.entities.customer", ["email", "called_on"])]


def test_the_contract_is_what_the_provider_promises(fixture_manifests):
    contracts = Contracts(fixture_manifests)
    promise = contracts.promise("customers")
    assert set(promise.entities["customer"]) == {"name", "email", "phone", "street", "zip", "city"}
    assert promise.entities["customer"]["email"].type == "email"
    assert set(promise.actions) == {"create_customer"}
    assert promise.events == {"customer.created", "customer.updated"}
    lines = contracts.promise("offers").entities["offer_line"]
    assert (lines["offer"].type, lines["offer"].to) == ("ref", "offers.offer")
    assert contracts.promise("offers").entities["offer"]["customer"].to == "customers.customer"
    assert contracts.provider("customers.v1") == "customers"


def test_a_promise_grows_beyond_the_catalog_minimum(fixture_manifests, fixture_capabilities):
    manifests = changed(fixture_manifests, CALLED)
    assert "called_on" not in fixture_capabilities["customers.v1"].entities["customer"].fields
    assert "field:customers.customer.called_on" in Contracts(manifests).promise("customers").items


def test_a_consumer_gets_what_it_uses_and_is_promised(fixture_manifests):
    contracts = Contracts(fixture_manifests)
    use = contracts.uses("offers")["customers"]
    assert use.entities == {"customer": {"email"}}
    assert use.events == {"customer.updated"}
    assert contracts.readable("offers", "customers.customer") == {"email"}
    assert contracts.readable("offers", "customers.contact") is None
    assert contracts.readable("customers", "offers.offer") is None
    assert contracts.users("customers") == {"offers": use}
    assert contracts.users("offers") == {}


def test_nothing_unpromised_is_used_even_if_a_manifest_asks(fixture_manifests):
    manifests = changed(fixture_manifests, USES_CALLED)
    assert Contracts(manifests).readable("offers", "customers.customer") == {"email"}
    widened = changed(fixture_manifests, [*CALLED, *USES_CALLED])
    assert Contracts(widened).readable("offers", "customers.customer") == {"email", "called_on"}


def test_a_sensitive_field_is_promised_only_on_purpose(fixture_manifests):
    unmarked = changed(fixture_manifests, [("customers", "promises.sensitive", {})])
    promise = Contracts(unmarked).promise("customers")
    assert set(promise.entities["customer"]) == {"name", "street", "zip", "city"}
    assert Contracts(unmarked).readable("offers", "customers.customer") == frozenset()


@pytest.mark.parametrize(
    ("item", "advice"),
    [
        ("field:customers.customer.email", "list `email` under `uses.customers.entities.customer`"),
        (
            "field:customers.customer.cared_by",
            "`customers` has the field `cared_by` on `customer` but does not promise it to other "
            "modules: the plan must widen its promise (list it under "
            "`promises.entities.customer` in modules/customers/module.yaml), then list "
            "`cared_by` under `uses.customers.entities.customer` in this module's module.yaml",
        ),
        ("field:customers.customer.fax", "`customers.customer` has no field `fax`; it has: "),
        ("entity:customers.contact", "list it under `promises.entities` in"),
        (
            "action:customers.create_customer",
            "list `create_customer` under `uses.customers.actions`",
        ),
        ("event:customers.customer.deleted", "`customers` has the event `customer.deleted` but"),
        ("action:billing.pay", "there is no module `billing` here"),
    ],
)
def test_advice_says_how_to_get_a_thing(fixture_manifests, item, advice):
    assert advice in Contracts(fixture_manifests).advice("offers", item)


def test_advice_on_a_sensitive_field_names_the_admin(fixture_manifests):
    unmarked = changed(fixture_manifests, [("customers", "promises.sensitive", {})])
    advice = Contracts(unmarked).advice("offers", "field:customers.customer.email")
    assert "under `promises.sensitive.customer` (it is marked `sensitivity: personal`" in advice


def test_items_are_named_like_graph_nodes():
    assert item_parts("field:offers.offer.valid_until") == ("field", "offers", "offer.valid_until")
    assert item_parts("action:customers.create_customer") == (
        "action",
        "customers",
        "create_customer",
    )


# (changes to the live manifests, item, kind, significant, sentence)
@pytest.mark.parametrize(
    ("edits", "item", "kind", "significant", "sentence"),
    [
        (
            CALLED,
            "field:customers.customer.called_on",
            "widened",
            False,
            "„Kunden“ gibt jetzt auch „Angerufen am“ weiter.",
        ),
        (
            [
                ("customers", "promises.actions", ["create_customer"]),
                ("customers", "promises.entities.contact", []),
            ],
            "entity:customers.contact",
            "widened",
            False,
            "„Kunden“ gibt jetzt auch Ansprechpartner weiter.",
        ),
        (
            [
                (
                    "customers",
                    "promises.events",
                    ["customer.created", "customer.updated", "customer.deleted"],
                )
            ],
            "event:customers.customer.deleted",
            "widened",
            False,
            "„Kunden“ meldet jetzt auch „Kunde gelöscht“ an andere Module.",
        ),
        (
            [
                ("customers", "entities.customer.fields.city.sensitivity", "personal"),
                ("customers", "promises.sensitive.customer", ["email", "phone", "city"]),
            ],
            None,
            None,
            None,
            None,
        ),
        (
            [
                (
                    "customers",
                    "promises.entities.customer",
                    ["name", "phone", "street", "zip", "city"],
                )
            ],
            "field:customers.customer.email",
            "broken",
            True,
            "„Angebote“ braucht „E-Mail“ aus „Kunden“; „Kunden“ gibt es nicht mehr weiter.",
        ),
        (
            [
                (
                    "customers",
                    "promises.entities.customer",
                    ["name", "email", "phone", "street", "zip"],
                )
            ],
            "field:customers.customer.city",
            "withdrawn",
            False,
            "„Kunden“ gibt „Ort“ nicht mehr weiter; kein anderes Modul hat es genutzt.",
        ),
        (
            [("customers", "entities.customer.fields.email.type", "text")],
            "field:customers.customer.email",
            "broken",
            True,
            "„E-Mail“ aus „Kunden“ ändert sich, und „Angebote“ braucht es so, wie es war.",
        ),
        (
            [
                ("offers", "events.emits", ["offer.sent"]),
                ("offers", "promises.events", ["offer.created", "offer.sent"]),
            ],
            "event:offers.offer.accepted",
            "withdrawn",
            False,
            "„Angebote“ gibt „offer.accepted“ nicht mehr weiter; kein anderes Modul hat es "
            "genutzt.",
        ),
    ],
)
def test_a_change_of_a_promise_is_judged_against_real_use(
    fixture_manifests, edits, item, kind, significant, sentence
):
    found = changes(fixture_manifests, changed(fixture_manifests, edits))
    if item is None:
        assert found == []
        return
    assert [(c.item, c.kind, c.significant, c.sentence) for c in found] == [
        (item, kind, significant, sentence)
    ]


def test_a_newly_promised_sensitive_field_waits_for_an_admin(fixture_manifests):
    live = changed(
        fixture_manifests,
        [
            ("customers", "promises.entities.customer", ["name", "phone"]),
            ("customers", "promises.sensitive", {"customer": ["phone"]}),
            ("offers", "uses.customers.entities.customer", []),
        ],
    )
    new = changed(
        live,
        [
            ("customers", "promises.entities.customer", ["name", "phone", "email"]),
            ("customers", "promises.sensitive", {"customer": ["phone", "email"]}),
        ],
    )
    [change] = changes(live, new)
    assert (change.item, change.kind, change.significant) == (
        "field:customers.customer.email",
        "widened",
        True,
    )
    assert change.sentence == "„Kunden“ gibt jetzt auch „E-Mail“ weiter, eine persönliche Angabe."


@pytest.mark.parametrize(
    ("param", "breaks"),
    [
        ({"type": "text", "label": "Notiz"}, False),
        ({"type": "text", "label": "Notiz", "required": True}, True),
        ({"type": "text", "label": "Notiz", "required": True, "default": "-"}, False),
    ],
)
def test_a_used_action_breaks_when_a_call_no_longer_fits(fixture_manifests, param, breaks):
    live = changed(fixture_manifests, [("offers", "uses.customers.actions", ["create_customer"])])
    new = changed(live, [("customers", "actions.create_customer.params.note", param)])
    assert [c.kind for c in changes(live, new)] == (["broken"] if breaks else [])
    retyped = changed(live, [("customers", "actions.create_customer.params.email", REMOVE)])
    assert [c.sentence for c in changes(live, retyped)] == [
        "„Kunde anlegen“ aus „Kunden“ ändert sich, und „Angebote“ braucht es so, wie es war."
    ]


def test_a_new_module_widens_nothing(fixture_manifests):
    without = {"customers": fixture_manifests["customers"]}
    assert changes(without, fixture_manifests) == []
