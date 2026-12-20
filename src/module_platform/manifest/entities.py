from __future__ import annotations

from collections.abc import Mapping

from module_platform.manifest.expressions import RESERVED_WORDS
from module_platform.manifest.models import Entity, FieldType, Manifest

# the events every entity announces by itself: `offer.created`
AUTOMATIC_FACTS = ("created", "updated", "deleted")
SYSTEM_FIELD_TYPES: dict[str, FieldType] = {
    "created_at": "datetime",
    "created_by": "person",
    "updated_at": "datetime",
    "updated_by": "person",
    "owner": "person",
}
# names a field cannot have: system columns, words of the expression language, PostgreSQL's columns
RESERVED_FIELD_NAMES = frozenset(
    {"id", *SYSTEM_FIELD_TYPES, *RESERVED_WORDS, "tableoid", "xmin", "cmin", "xmax", "cmax", "ctid"}
)


def entity_key(module: str, target: str) -> str:
    return target if "." in target else f"{module}.{target}"


def all_entities(manifests: Mapping[str, Manifest]) -> dict[str, Entity]:
    return {
        f"{module}.{name}": entity
        for module, manifest in manifests.items()
        for name, entity in manifest.entities.items()
    }


def references(key: str, entity: Entity) -> dict[str, str]:
    module = key.partition(".")[0]
    return {
        name: entity_key(module, spec.to)
        for name, spec in entity.fields.items()
        if spec.type == "ref"
    }
