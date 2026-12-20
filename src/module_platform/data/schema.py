from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from functools import cached_property

from psycopg import sql

from module_platform.data.errors import NotFound
from module_platform.database.rules import rule_name
from module_platform.manifest.contracts import Contracts
from module_platform.manifest.entities import SYSTEM_FIELD_TYPES, entity_key
from module_platform.manifest.models import Action, Entity, FieldSpec, Manifest, Rule

# what person and file fields point at: platform tables with an `id` and a `name`
PLATFORM_TARGETS = {"person": "platform.person", "file": "platform.file"}
_SYSTEM_LABELS = {
    "created_at": "Angelegt am",
    "created_by": "Angelegt von",
    "updated_at": "Geändert am",
    "updated_by": "Geändert von",
    "owner": "Zuständig",
}
SYSTEM_FIELDS: dict[str, FieldSpec] = {
    name: FieldSpec(type=kind, label=_SYSTEM_LABELS[name], required=name == "owner")
    for name, kind in SYSTEM_FIELD_TYPES.items()
}
_PLACEHOLDER = re.compile(r"\{([a-z][a-z0-9_]*)\}")


@dataclass(frozen=True)
class EntityInfo:
    module: str
    name: str
    spec: Entity
    fields: Mapping[str, FieldSpec]

    @property
    def key(self) -> str:
        return f"{self.module}.{self.name}"

    @property
    def table(self) -> sql.Identifier:
        return sql.Identifier(f"m_{self.module}", self.name)

    @cached_property
    def columns(self) -> dict[str, FieldSpec]:
        me = FieldSpec(type="ref", to=self.key, label="ID")
        return {"id": me, **SYSTEM_FIELDS, **self.fields}

    # The entity's declared rules by the name of what keeps them in the database.
    @cached_property
    def rules(self) -> dict[str, Rule]:
        return {rule_name(self.name, rule): rule for rule in self.spec.rules}

    @cached_property
    def title_fields(self) -> tuple[str, ...]:
        return tuple(f for f in _PLACEHOLDER.findall(self.spec.title) if f in self.fields)

    def title(self, shown: Mapping[str, str]) -> str:
        text = _PLACEHOLDER.sub(lambda found: shown.get(found[1], ""), self.spec.title)
        return " ".join(text.split()) or f"{self.spec.label.one} ohne Namen"


class Schema:
    def __init__(self, manifests: Mapping[str, Manifest]) -> None:
        self.manifests = manifests
        self.contracts = Contracts(manifests)
        self.entities = {
            f"{module}.{name}": _info(manifest, name)
            for module, manifest in manifests.items()
            for name in manifest.entities
        }

    def entity(self, key: str) -> EntityInfo:
        if key not in self.entities:
            raise NotFound("Diesen Bereich gibt es nicht.")
        return self.entities[key]

    def root(self, info: EntityInfo) -> EntityInfo:
        while info.spec.parent:
            info = self.entities[f"{info.module}.{info.spec.parent}"]
        return info

    @cached_property
    def referencing(self) -> dict[str, tuple[tuple[EntityInfo, str], ...]]:
        found: dict[str, list[tuple[EntityInfo, str]]] = {}
        for info in self.entities.values():
            for name, spec in info.fields.items():
                if spec.type == "ref" and name != info.spec.parent:
                    found.setdefault(spec.to, []).append((info, name))
        return {key: tuple(users) for key, users in found.items()}

    # The entities the references of this entity point at.
    def linked(self, info: EntityInfo) -> list[EntityInfo]:
        targets = {spec.to for spec in info.fields.values() if spec.type == "ref"}
        return [self.entities[key] for key in targets if key in self.entities]

    # The actions people are offered on a record of this entity.
    def record_actions(self, info: EntityInfo) -> dict[str, Action]:
        return {
            name: action
            for name, action in self.manifests[info.module].actions.items()
            if action.entity == info.name and not action.internal
        }

    def search_fields(self, info: EntityInfo) -> tuple[str, ...]:
        screens = self.manifests[info.module].screens.values()
        listed = next((s.search for s in screens if s.kind == "list" and s.entity == info.name), ())
        return tuple(dict.fromkeys((*listed, *info.title_fields)))

    # The fields of another module's entity that `consumer` may read besides the system fields:
    # what it uses and the other module promises. Empty when it uses none (an event it hears).
    def guaranteed(self, consumer: str, info: EntityInfo) -> frozenset[str]:
        return self.contracts.readable(consumer, info.key) or frozenset()

    def callable_actions(self, consumer: str, module: str) -> frozenset[str]:
        use = self.contracts.uses(consumer).get(module)
        return use.actions if use else frozenset()


def _info(manifest: Manifest, name: str) -> EntityInfo:
    entity = manifest.entities[name]
    fields = {
        field: spec.model_copy(update={"to": entity_key(manifest.module, spec.to)})
        if spec.to
        else spec
        for field, spec in entity.fields.items()
    }
    if entity.parent:
        parent = FieldSpec(
            type="ref",
            to=f"{manifest.module}.{entity.parent}",
            label=manifest.entities[entity.parent].label.one,
            required=True,
        )
        fields = {entity.parent: parent, **fields}
    return EntityInfo(manifest.module, name, entity, fields)
