from __future__ import annotations

import json
from typing import Any

import pytest

# Names and values from a request that reach SQL: each comes back as an answer in words, never
# as a statement of its own, a crash or an answer that blames the database.


def nested(depth: int) -> dict[str, Any]:
    where: dict[str, Any] = {}
    for _ in range(depth):
        where = {"id": {"in": {"entity": "customers.customer", "field": "id", "where": where}}}
    return where


CUSTOMERS = "/api/data/customers/customer"
COUNT = [{"op": "count"}]


@pytest.mark.parametrize(
    ("method", "path", "options", "status"),
    [
        ("POST", f"{CUSTOMERS}/aggregate", {"json": {"metrics": COUNT, "where": nested(4)}}, 200),
        ("POST", f"{CUSTOMERS}/aggregate", {"json": {"metrics": COUNT, "where": nested(5)}}, 422),
        ("POST", f"{CUSTOMERS}/aggregate", {"json": {"metrics": COUNT, "where": nested(900)}}, 422),
        ("GET", CUSTOMERS, {"params": {"where": json.dumps(nested(5))}}, 422),
        ("GET", CUSTOMERS, {"params": {"offset": str(2**63)}}, 422),
        ("GET", CUSTOMERS, {"params": {"limit": str(2**64)}}, 422),
        ("GET", CUSTOMERS, {"params": {"sort": "name;drop table x"}}, 422),
        ("GET", CUSTOMERS, {"params": {"sort": 'name" desc'}}, 422),
        ("GET", CUSTOMERS, {"params": {"where": json.dumps({"name; select 1": "x"})}}, 422),
        ("GET", CUSTOMERS, {"params": {"where": json.dumps({"name": {"ilike": "%"}})}}, 422),
        ("GET", CUSTOMERS, {"params": {"q": "' or 1=1 --"}}, 200),
        ("GET", CUSTOMERS, {"params": {"q": "%_\\"}}, 200),
        ("POST", f"{CUSTOMERS}/aggregate",
         {"json": {"metrics": [{"op": "sum(1); --", "field": "name"}]}}, 422),
        ("POST", f"{CUSTOMERS}/aggregate",
         {"json": {"metrics": COUNT, "group_by": "created_at", "period": "'; drop"}}, 422),
        ("GET", "/api/data/pg_catalog/pg_class", {}, 404),
        ("GET", "/api/data/customers/customer; select 1", {}, 404),
        ("GET", "/api/graph/search", {"params": {"q": "!:*&|()'"}}, 200),
        ("GET", "/api/graph/neighbours", {"params": {"id": "' or 1=1", "depth": "1"}}, 200),
        ("GET", "/api/graph/neighbours", {"params": {"id": "x", "depth": "99"}}, 422),
    ],
)  # fmt: skip
def test_hostile_names_and_values_are_answered_in_words(
    api, sales, customer, method, path, options, status
):
    answer = api(sales, method, path, **options)
    assert answer.status_code == status, answer.text
