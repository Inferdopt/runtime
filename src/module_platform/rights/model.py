from __future__ import annotations

from collections.abc import Sequence
from functools import cache
from typing import Any

from pydantic import BaseModel, model_validator

from module_platform.data.errors import Invalid, NotFound
from module_platform.data.schema import EntityInfo, Schema
from module_platform.data.values import label
from module_platform.rights.policies import assignable, followable, nameable

# From narrow to wide; `named:<field>`, `assigned:<entity>.<field>` and `follows:<field>` rules sit
# between `selected` and `all`.
WORDS = {
    "none": "nichts",
    "own": "nur eigene",
    "team": "eigene und die des Teams",
    "selected": "nur ausgewählte",
    "all": "alle",
}
_NARROW = ("none", "own", "team", "selected")
VERBS = {"read": "sehen", "write": "ändern", "create": "anlegen", "delete": "löschen"}
# Adding and deleting follow changing unless a rule says otherwise.
APART = ("create", "delete")


# What a position or a person gets on one entity. `create` and `delete` absent: as `write`. Other
# keys the shell sends back are ignored.
class Rule(BaseModel):
    read: str
    write: str
    create: str | None = None
    delete: str | None = None
    hidden: tuple[str, ...] = ()

    # the rule that holds for an operation: `create` and `delete` fall back to `write`
    def held(self, op: str) -> str:
        return getattr(self, op) or self.write

    # hiding fields says something only where the rule lets someone read
    @model_validator(mode="after")
    def _nothing_hidden_from_nobody(self) -> Rule:
        if self.read == "none":
            self.hidden = ()
        return self


# A schema lives as long as its runtime, so what can be followed is worked out once.
@cache
def _followed(schema: Schema) -> dict[str, dict[str, str]]:
    return followable(schema.manifests)


@cache
def _named_by(schema: Schema) -> dict[str, tuple[str, ...]]:
    return nameable(schema.manifests)


@cache
def _assigned_by(schema: Schema) -> dict[str, dict[str, tuple[str, str, str]]]:
    return assignable(schema.manifests)


# What can be granted on each entity that has rules of its own; children follow their parent.
def allowed_rules(schema: Schema) -> dict[str, tuple[str, ...]]:
    return {
        key: (
            *_NARROW,
            *(f"named:{field}" for field in _named_by(schema)[key]),
            *_assigned_by(schema)[key],
            *(f"follows:{field}" for field in fields),
            "all",
        )
        for key, fields in _followed(schema).items()
    }


# A field's label; a rule kept from an earlier version may name a field that is gone.
def _named(info: EntityInfo, field: str) -> str:
    return label(field, info.fields[field]) if field in info.fields else field


# "von Kunden", "von Projekten": after "von" a plural ends in -n unless it ends in -n or -s already.
def _after_von(many: str) -> str:
    return many if many.endswith(("n", "s")) else f"{many}n"


# A rule as a person would say it. `op` is `read` or `write`: "Angebote von Kunden, die man sehen
# darf" under seeing, "…, die man ändern darf" under changing. The field is named only when two
# references of the entity lead to the same kind of record. `named:<field>`: "nur die, bei denen
# die Person als „Monteur“ eingetragen ist" (said to an admin, of the person whose rights they set).
def words(schema: Schema, key: str, rule: str, op: str) -> str:
    if rule in WORDS:
        return WORDS[rule]
    info, (kind, _, field) = schema.entities[key], rule.partition(":")
    if kind == "named":
        return f"nur die, bei denen die Person als „{_named(info, field)}“ eingetragen ist"
    if kind == "assigned":
        found = _assigned_by(schema).get(key, {}).get(rule)
        if found is None:
            return f"je nach „{field}“"
        assignment = schema.entities[found[0]]
        return (
            f"nur die, bei denen die Person unter {assignment.spec.label.many} als "
            f"„{_named(assignment, found[2])}“ eingetragen ist"
        )
    targets = _followed(schema).get(key, {})
    if field not in targets:
        return f"je nach „{_named(info, field)}“"
    target = schema.entities[targets[field]].spec.label.many
    which = f" ({_named(info, field)})" if list(targets.values()).count(targets[field]) > 1 else ""
    seen = VERBS["read" if op == "read" else "write"]
    return f"{info.spec.label.many} von {_after_von(target)}{which}, die man {seen} darf"


# Several rules add up: a person sees what any of them lets them see. Adding and deleting are said
# only where they differ from changing (`creates`, `deletes`: None, as changing).
def rule_text(
    schema: Schema,
    key: str,
    reads: Sequence[str],
    writes: Sequence[str],
    hidden: Sequence[str],
    creates: Sequence[str] | None = None,
    deletes: Sequence[str] | None = None,
) -> str:
    given = {"read": reads, "write": writes, "create": creates, "delete": deletes}
    rules = {
        op: list(held)
        for op, held in given.items()
        if held is not None and (op not in APART or set(held) != set(writes))
    }
    said = {
        op: " und ".join(words(schema, key, rule, op) for rule in held) or WORDS["none"]
        for op, held in rules.items()
    }
    parts = [f"{VERBS[op]}: {text}" for op, text in said.items()]
    if hidden:
        info = schema.entities[key]
        parts.append(f"verborgen: {', '.join(_named(info, field) for field in hidden)}")
    return " · ".join(parts)


# The entity a rule may be set for, or a sentence saying why not.
def ruled_entity(schema: Schema, key: str) -> EntityInfo:
    info = schema.entities.get(key)
    if info is None:
        raise NotFound("Diese Daten gibt es nicht.")
    if info.spec.parent:
        parent = schema.entities[f"{info.module}.{info.spec.parent}"].spec.label
        raise Invalid(
            f"{info.spec.label.many} haben keine eigenen Rechte: Wer {parent.many} sehen oder "
            "ändern darf, darf das auch bei ihnen."
        )
    return info


def check_rule(schema: Schema, key: str, rule: Rule) -> EntityInfo:
    info = ruled_entity(schema, key)
    allowed = allowed_rules(schema)[key]
    many = info.spec.label.many
    for field, value in ((op, getattr(rule, op)) for op in VERBS):
        if value is None or value in allowed:
            continue
        if value.startswith("assigned:"):
            assignments = [words(schema, key, o, field) for o in allowed if "assigned:" in o]
            possible = f"Möglich ist: {', '.join(assignments)}." if assignments else ""
            raise Invalid(
                f"Bei {many} gibt es keine Zuordnung „{value.partition(':')[2]}“. "
                f"{possible}".strip(),
                field=field,
            )
        if value.startswith("named:"):
            people = [words(schema, key, option, field) for option in allowed if "named:" in option]
            possible = f"Möglich ist: {', '.join(people)}." if people else "Hier gibt es keins."
            raise Invalid(
                f"„{value.partition(':')[2]}“ ist bei {many} kein Feld, in dem eine Person "
                f"eingetragen wird. {possible}",
                field=field,
            )
        if not value.startswith("follows:"):
            raise Invalid(f"„{value}“ ist kein Recht, das es gibt.", field=field)
        follows = [
            words(schema, key, option, field) for option in allowed if option.startswith("follows:")
        ]
        possible = f"Möglich ist: {', '.join(follows)}." if follows else "Hier gibt es keinen."
        raise Invalid(
            f"„{value.partition(':')[2]}“ ist bei {_after_von(many)} kein Verweis, nach dem sich "
            f"Rechte richten können. {possible}",
            field=field,
        )
    for op in ("write", *APART):
        if rule.held(op) != "none" and rule.read == "none":
            raise Invalid(f"Wer {many} {VERBS[op]} darf, muss sie auch sehen dürfen.", field="read")
    unknown = [field for field in rule.hidden if field not in info.spec.fields]
    if unknown:
        raise Invalid(
            f"{many} haben kein Feld „{unknown[0]}“, das sich verbergen ließe.", field="hidden"
        )
    return info


def rights_model(schema: Schema) -> list[dict[str, Any]]:
    allowed = allowed_rules(schema)
    return [
        {
            "module": module,
            "title": manifest.title,
            "entities": [
                {
                    "entity": info.name,
                    "label": info.spec.label.model_dump(),
                    "parent": info.spec.parent,
                    "rules": list(allowed.get(info.key, ())),
                    **{
                        name: {
                            rule: words(schema, info.key, rule, op)
                            for rule in allowed.get(info.key, ())
                        }
                        for name, op in (
                            ("labels", "read"),
                            ("write_labels", "write"),
                            ("create_labels", "create"),
                            ("delete_labels", "delete"),
                        )
                    },
                    "sensitive": [
                        {"field": name, "label": label(name, spec), "sensitivity": spec.sensitivity}
                        for name, spec in info.spec.fields.items()
                        if spec.sensitivity
                    ],
                }
                for info in schema.entities.values()
                if info.module == module
            ],
        }
        for module, manifest in schema.manifests.items()
        if manifest.entities
    ]
