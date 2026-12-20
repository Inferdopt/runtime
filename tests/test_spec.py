from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
import yaml
from pydantic import ValidationError

from module_platform.spec.models import Document, plain, schema

PUBLISHED = Path(__file__).parents[1] / "spec" / "v1alpha1"
EXAMPLE = PUBLISHED / "examples" / "musterfirma.yaml"


def example() -> dict[str, Any]:
    return yaml.safe_load(EXAMPLE.read_text())


def test_the_published_schema_is_the_one_the_code_reads() -> None:
    published = json.loads((PUBLISHED / "organization.schema.json").read_text())
    assert published == schema(), "write it anew: python -m module_platform.spec"


def test_the_example_holds_and_is_read_again_as_it_was_written() -> None:
    document = Document.model_validate(example())
    assert document.status is not None
    assert [app.name for app in document.spec.apps] == ["Kunden", "Angebote"]
    assert Document.model_validate(plain(document)) == document


def test_every_field_of_the_schema_is_documented() -> None:
    documented = (PUBLISHED / "README.md").read_text()
    names = {name for part in schema()["$defs"].values() for name in part["properties"]}
    assert [name for name in sorted(names) if name not in documented] == []


def changed(path: str, value: Any) -> dict[str, Any]:
    document = example()
    *parents, last = path.split(".")
    part: Any = document
    for key in parents:
        part = part[int(key) if key.isdigit() else key]
    part[last] = value
    return document


@pytest.mark.parametrize(
    ("path", "value"),
    [
        ("apiVersion", "runtime.inferdopt.com/v2"),
        ("kind", "Company"),
        ("metadata.name", "Musterfirma GmbH"),
        ("metadata.generation", 0),
        ("spec.timeZone", "Berlin"),
        ("spec.language", "deutsch"),
        ("spec.colour", "blue"),
        ("spec.apps.0.modules", ["Kunden"]),
        ("spec.people.0.id", "anna"),
        ("spec.ai.monthBudgetUsd", -1),
        ("spec.outside.limits.web", {"perHour": 10}),
        ("status.conditions.0.type", "Happy"),
        ("status.modules.offers.state", "tired"),
    ],
)
def test_a_document_that_does_not_fit_is_refused(path: str, value: Any) -> None:
    with pytest.raises(ValidationError):
        Document.model_validate(changed(path, value))
