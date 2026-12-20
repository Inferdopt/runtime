from __future__ import annotations

from contextlib import contextmanager
from dataclasses import replace

import pytest
from foundation_support import changed

from module_platform.data.errors import ModuleMistake
from module_platform.data.records import Records
from module_platform.data.schema import Schema
from module_platform.data.session import Session, Wire
from module_platform.database.pool import transaction

PROMISED = ["name", "email", "phone", "street", "zip", "city"]


# The database stays as the fixture modules built it; only what the modules promise and use
# changes, the way a published widening changes the manifests and nothing in the tables.
@pytest.fixture
def reading(synced_org, setup, runtime_pool, fixture_manifests, fixture_capabilities, sales):
    @contextmanager
    def read_as_offers(edits):
        schema = Schema(changed(fixture_manifests, edits))
        with transaction(runtime_pool, sales.token) as conn:
            session = Session(replace(setup, schema=schema), Wire(conn, sales.token), sales.token)
            yield Records(session, schema.entity("customers.customer"), reader="offers")

    return read_as_offers


@pytest.fixture
def cared(as_, sales, records):
    with as_(sales) as session:
        return records(session, "customers.customer").create(
            {"name": "Müller GmbH", "email": "info@mueller.example", "phone": "+49 221 1"}
        )


def test_a_newly_promised_field_is_read_once_the_consumer_uses_it(reading, cared, sales):
    with reading([]) as customers, pytest.raises(ModuleMistake) as refused:
        customers.get(cared["id"])["cared_by"]
    assert str(refused.value) == (
        "Module `offers` reads `customers.customer.cared_by` without using it; `customers` has "
        "the field `cared_by` on `customer` but does not promise it to other modules: the plan "
        "must widen its promise (list it under `promises.entities.customer` in "
        "modules/customers/module.yaml), then list `cared_by` under "
        "`uses.customers.entities.customer` in this module's module.yaml."
    )
    widened = [
        ("customers", "promises.entities.customer", [*PROMISED, "cared_by"]),
        ("offers", "uses.customers.entities.customer", ["email", "cared_by"]),
    ]
    with reading(widened) as customers:
        assert customers.get(cared["id"])["cared_by"] == sales.id
        assert [c["id"] for c in customers.list({"cared_by": "me"})] == [cared["id"]]


def test_a_promise_without_use_reads_nothing_more(reading, cared):
    promised = [("customers", "promises.entities.customer", [*PROMISED, "cared_by"])]
    with reading(promised) as customers, pytest.raises(ModuleMistake, match="list `cared_by`"):
        customers.list({"cared_by": "me"})


def test_a_sensitive_field_is_read_only_when_promised_on_purpose(reading, cared):
    uses_phone = [("offers", "uses.customers.entities.customer", ["email", "phone"])]
    with reading(uses_phone) as customers:
        assert customers.get(cared["id"])["phone"] == "+49 221 1"
    unmarked = [*uses_phone, ("customers", "promises.sensitive", {"customer": ["email"]})]
    with reading(unmarked) as customers, pytest.raises(ModuleMistake) as refused:
        customers.get(cared["id"])["phone"]
    assert "under `promises.sensitive.customer` (it is marked `sensitivity: personal`" in str(
        refused.value
    )
