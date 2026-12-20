from __future__ import annotations

from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import StringConstraints

from module_platform.manifest.entities import AUTOMATIC_FACTS, entity_key
from module_platform.manifest.models import IDENTIFIER, Action, FieldSpec, Manifest, Surface

_PART = rf"{IDENTIFIER}\.{IDENTIFIER}"
# What a module promises or uses, named like its node in the knowledge graph:
# `entity:offers.offer`, `field:offers.offer.valid_until`, `action:customers.create_customer`,
# `event:offers.offer.accepted`.
PromiseItem = Annotated[
    str,
    StringConstraints(pattern=rf"^((entity|action):{_PART}|(field|event):{_PART}\.{IDENTIFIER})$"),
]
Kind = Literal["entity", "field", "action", "event"]
_SENSITIVITY = {"personal": "eine persönliche Angabe", "financial": "eine Angabe über Geld"}
_FACTS = {"created": "angelegt", "updated": "geändert", "deleted": "gelöscht"}


# `field:offers.offer.valid_until` -> ("field", "offers", "offer.valid_until")
def item_parts(item: str) -> tuple[Kind, str, str]:
    kind, _, path = item.partition(":")
    module, _, rest = path.partition(".")
    return kind, module, rest  # type: ignore[return-value]


# What one module promises the others in this organization: its `promises`, as far as the
# module has those things, typed from its own entities. A field marked `sensitivity` counts only
# when `promises.sensitive` names it too.
@dataclass(frozen=True)
class Promise:
    module: str
    entities: Mapping[str, Mapping[str, FieldSpec]]
    actions: Mapping[str, Action]
    events: frozenset[str]
    sensitive: frozenset[str]

    @property
    def items(self) -> frozenset[str]:
        return _items(self.module, self.entities, self.actions, self.events)


# What a consumer relies on of one provider: what it lists under `uses` and the provider promises.
@dataclass(frozen=True)
class Use:
    provider: str
    entities: Mapping[str, frozenset[str]]
    actions: frozenset[str]
    events: frozenset[str]

    @property
    def items(self) -> frozenset[str]:
        return _items(self.provider, self.entities, self.actions, self.events)


def _items(
    module: str,
    entities: Mapping[str, Iterable[str]],
    actions: Iterable[str],
    events: Iterable[str],
) -> frozenset[str]:
    return frozenset(
        {
            *(f"entity:{module}.{entity}" for entity in entities),
            *(f"field:{module}.{e}.{f}" for e, fields in entities.items() for f in fields),
            *(f"action:{module}.{name}" for name in actions),
            *(f"event:{module}.{event}" for event in events),
        }
    )


@dataclass(frozen=True)
class PromiseChange:
    item: str
    kind: Literal["widened", "withdrawn", "broken"]
    significant: bool
    sentence: str


# The one place that answers what a module promises in an organization and who uses what of it.
# Validation, the data layer, the gate, the architect and the knowledge graph ask here.
class Contracts:
    def __init__(self, manifests: Mapping[str, Manifest]) -> None:
        self.manifests = manifests
        self._promises: dict[str, Promise] = {}
        self._uses: dict[str, dict[str, Use]] = {}

    def promise(self, module: str) -> Promise:
        if module not in self._promises:
            self._promises[module] = _promise(module, self.manifests.get(module))
        return self._promises[module]

    def uses(self, consumer: str) -> dict[str, Use]:
        if consumer not in self._uses:
            manifest = self.manifests.get(consumer)
            asked = manifest.uses if manifest else {}
            self._uses[consumer] = {
                provider: self._use(provider, surface)
                for provider, surface in asked.items()
                if provider != consumer and provider in self.manifests
            }
        return self._uses[consumer]

    def users(self, provider: str) -> dict[str, Use]:
        return {
            consumer: use
            for consumer in self.manifests
            if (use := self.uses(consumer).get(provider)) and use.items
        }

    # The fields of another module's entity (`offers.offer`) that the consumer's code may read
    # besides the system fields; None when it does not use the entity at all.
    def readable(self, consumer: str, entity: str) -> frozenset[str] | None:
        module, _, name = entity.partition(".")
        if module == consumer:
            own = self.manifests[module].entities[name]
            return frozenset({*own.fields, *([own.parent] if own.parent else [])})
        use = self.uses(consumer).get(module)
        return use.entities.get(name) if use else None

    def provider(self, capability: str) -> str | None:
        carried = (m for m, manifest in self.manifests.items() if capability in manifest.provides)
        return next(carried, None)

    # How the consumer gets `item`, in English for whoever writes the module: list it under
    # `uses`, after the provider promises it (a plan widens the promise).
    def advice(self, consumer: str, item: str) -> str:
        kind, module, rest = item_parts(item)
        manifest = self.manifests.get(module)
        if manifest is None:
            return f"there is no module `{module}` here"
        entity, _, field = rest.partition(".")
        if missing := absent(manifest, item):
            return missing
        place = {
            "entity": ("entities", f"`{entity}: []`"),
            "field": (f"entities.{entity}", f"`{field}`"),
            "action": ("actions", f"`{rest}`"),
            "event": ("events", f"`{rest}`"),
        }[kind]
        use = f"list {place[1]} under `uses.{module}.{place[0]}` in this module's module.yaml"
        if item in self.promise(module).items:
            return use
        spec = manifest.entities[entity].fields.get(field) if kind == "field" else None
        sensitive = (
            f" and under `promises.sensitive.{entity}` (it is marked `sensitivity: "
            f"{spec.sensitivity}`, so an admin approves that change)"
            if spec and spec.sensitivity
            else ""
        )
        return (
            f"`{module}` has {_what(kind, rest)} but does not promise it to other modules: the "
            f"plan must widen its promise (list it under `promises.{place[0]}`{sensitive} in "
            f"modules/{module}/module.yaml), then {use}"
        )

    def _use(self, provider: str, surface: Surface) -> Use:
        promise = self.promise(provider)
        return Use(
            provider,
            {
                entity: frozenset(fields).intersection(promise.entities[entity])
                for entity, fields in surface.entities.items()
                if entity in promise.entities
            },
            frozenset(surface.actions).intersection(promise.actions),
            frozenset(surface.events).intersection(promise.events),
        )


def _promise(module: str, manifest: Manifest | None) -> Promise:
    if manifest is None:
        return Promise(module, {}, {}, frozenset(), frozenset())
    promised = manifest.promises
    sensitive = frozenset(
        f"{entity}.{field}" for entity, fields in promised.sensitive.items() for field in fields
    )
    entities = {
        name: {
            field: spec
            for field, spec in _fields(module, manifest, name).items()
            if field in fields and (not spec.sensitivity or f"{name}.{field}" in sensitive)
        }
        for name, fields in promised.entities.items()
        if name in manifest.entities
    }
    return Promise(
        module,
        entities,
        {name: manifest.actions[name] for name in promised.actions if name in manifest.actions},
        frozenset(e for e in promised.events if not absent(manifest, f"event:{module}.{e}")),
        sensitive,
    )


# An entity's fields with its parent link as a `ref`, every target written `module.entity`.
def _fields(module: str, manifest: Manifest, entity: str) -> dict[str, FieldSpec]:
    spec = manifest.entities[entity]
    parent = {spec.parent: FieldSpec(type="ref", to=spec.parent)} if spec.parent else {}
    return {
        name: field.model_copy(update={"to": entity_key(module, field.to)}) if field.to else field
        for name, field in {**parent, **spec.fields}.items()
    }


def _what(kind: Kind, rest: str) -> str:
    entity, _, field = rest.partition(".")
    return {
        "entity": f"the entity `{entity}`",
        "field": f"the field `{field}` on `{entity}`",
        "action": f"the action `{rest}`",
        "event": f"the event `{rest}`",
    }[kind]


# Why the module of `manifest` does not have `item`, or "" when it has it.
def absent(manifest: Manifest, item: str) -> str:
    kind, module, rest = item_parts(item)
    entity, _, name = rest.partition(".")
    if kind == "action":
        return (
            ""
            if rest in manifest.actions
            else (
                f"`{module}` has no action `{rest}`; its actions are: {_listed(manifest.actions)}"
            )
        )
    if entity not in manifest.entities:
        return f"`{module}` has no entity `{entity}`; it has: {_listed(manifest.entities)}"
    if kind == "field" and name not in _fields(module, manifest, entity):
        fields = _fields(module, manifest, entity)
        return f"`{module}.{entity}` has no field `{name}`; it has: {_listed(fields)}"
    if kind == "event" and not (name in AUTOMATIC_FACTS or rest in manifest.events.emits):
        announced = [f"{entity}.{fact}" for fact in AUTOMATIC_FACTS]
        announced += [e for e in manifest.events.emits if e.startswith(f"{entity}.")]
        return f"`{module}` announces no `{rest}`; for `{entity}` it has: {_listed(announced)}"
    return ""


def _listed(names: Iterable[str]) -> str:
    return ", ".join(f"`{name}`" for name in names) or "nothing"


# What a change does to the promises, judged against what the modules of the organization use
# as it is live: widening is additive (significant for a sensitive field), taking away or
# changing something a module uses is significant.
def changes(live: Mapping[str, Manifest], new: Mapping[str, Manifest]) -> list[PromiseChange]:
    before, after = Contracts(live), Contracts(new)
    users: dict[str, list[str]] = {}
    for consumer, manifest in live.items():
        for use in before.uses(consumer).values():
            for item in use.items:
                users.setdefault(item, []).append(manifest.title)
    return [
        change
        for module in sorted(live.keys() | new.keys())
        for change in _changed(module, live, new, (before, after), users)
    ]


def _changed(
    module: str,
    live: Mapping[str, Manifest],
    new: Mapping[str, Manifest],
    contracts: tuple[Contracts, Contracts],
    users: Mapping[str, list[str]],
) -> Iterator[PromiseChange]:
    was, now = (side.promise(module) for side in contracts)
    title = (new.get(module) or live[module]).title
    for item in sorted(now.items - was.items) if module in live else ():
        spec = _spec(now, item)
        level = _SENSITIVITY.get(spec.sensitivity) if spec and spec.sensitivity else None
        said = f"„{title}“ {_widened(new[module], item)}" + (f", {level}." if level else ".")
        yield PromiseChange(item, "widened", bool(level), said)
    for item in sorted(was.items - now.items):
        label = _label(live[module], item)
        yield (
            PromiseChange(
                item,
                "broken",
                True,
                f"{_needs(users[item])} „{label}“ aus „{title}“; „{title}“ gibt es nicht mehr "
                "weiter.",
            )
            if item in users
            else PromiseChange(
                item,
                "withdrawn",
                False,
                f"„{title}“ gibt „{label}“ nicht mehr weiter; kein anderes Modul hat es genutzt.",
            )
        )
    for item in sorted((was.items & now.items).intersection(users)):
        if _altered(was, now, item):
            yield PromiseChange(
                item,
                "broken",
                True,
                f"„{_label(live[module], item)}“ aus „{title}“ ändert sich, und "
                f"{_needs(users[item])} es so, wie es war.",
            )


def _spec(promise: Promise, item: str) -> FieldSpec | None:
    kind, _, rest = item_parts(item)
    entity, _, field = rest.partition(".")
    return promise.entities[entity][field] if kind == "field" else None


def _altered(was: Promise, now: Promise, item: str) -> bool:
    kind, _, rest = item_parts(item)
    if kind == "field":
        old, new = _spec(was, item), _spec(now, item)
        return (old.type, old.to) != (new.type, new.to)
    if kind != "action":
        return False
    old, new = was.actions[rest], now.actions[rest]
    kept = all(
        name in new.params and new.params[name].type == spec.type
        for name, spec in old.params.items()
    )
    added = [
        spec
        for name, spec in new.params.items()
        if name not in old.params and spec.required and spec.default is None
    ]
    return old.entity != new.entity or not kept or bool(added)


def _widened(manifest: Manifest, item: str) -> str:
    kind = item_parts(item)[0]
    label = _label(manifest, item)
    return {
        "entity": f"gibt jetzt auch {label} weiter",
        "field": f"gibt jetzt auch „{label}“ weiter",
        "action": f"lässt jetzt auch andere Module „{label}“ ausführen",
        "event": f"meldet jetzt auch „{label}“ an andere Module",
    }[kind]


# How a person calls the item: a field's label, an entity's plural, an action's or event's label.
def _label(manifest: Manifest, item: str) -> str:
    kind, _, rest = item_parts(item)
    entity, _, name = rest.partition(".")
    if kind == "action":
        return manifest.actions[rest].label
    spec = manifest.entities[entity]
    if kind == "entity":
        return spec.label.many
    if kind == "field":
        field = spec.fields.get(name)
        return (field.label if field else None) or (
            manifest.entities[name].label.one if name == spec.parent else name
        )
    if name in _FACTS:
        return f"{spec.label.one} {_FACTS[name]}"
    return manifest.events.labels.get(rest, rest)


# „Angebote“ braucht, „Angebote“ und „Rechnungen“ brauchen: module titles as names, with the verb
# that fits how many there are.
def _needs(titles: list[str]) -> str:
    unique = [f"„{title}“" for title in sorted(set(titles))]
    named = " und ".join([", ".join(unique[:-1]), unique[-1]] if len(unique) > 1 else unique)
    return f"{named} {'brauchen' if len(unique) > 1 else 'braucht'}"
