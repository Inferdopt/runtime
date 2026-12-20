from __future__ import annotations

import logging
import re
from collections.abc import Mapping, Sequence
from typing import Any

from pydantic import Field, ValidationError

from module_platform import gateway
from module_platform.data.errors import DataError
from module_platform.data.schema import Schema
from module_platform.manifest.models import Strict
from module_platform.rights.model import Rule, allowed_rules, check_rule, rule_text
from module_platform.settings import load_settings

log = logging.getLogger("rights.proposals")

SYSTEM = """\
You help the admin of a small German company decide which data a new colleague may see. The \
admin typed the colleague's job, nothing else is known about the person and you must not guess. \
Positions are named sets of data rights; a person holds one or several, and what they grant \
adds up. Propose the least access that still lets the person do that job.

Answer with one JSON object and nothing else:
{"positions": ["<name of an existing position>"], "new_position": null, "reason": "<one sentence>"}

Rules:
- Prefer existing positions and pick the fewest that cover the job, usually one. Every further \
position widens what the person sees, so add one only when the job cannot be done without it.
- A position fits when the job needs most of what it grants. When even the closest one would let \
the person see or change much more than the job needs (a trainee, an outside helper, someone who \
only looks things up), or when none fits, leave "positions" empty and propose exactly one new, \
narrower position instead:
  "new_position": {"name": "<short German name for this kind of job>", "description": "<one \
German sentence: what people in this position do>", "rules": {"<module.entity>": {"read": \
"<rule>", "write": "<rule>", "hidden": ["<field>"]}}}
  Give a rule for every kind of data listed, with "none" for data the job does not need. Use \
only the rules listed for that kind of data. Whoever may write must be able to read. Where the \
person reads, hide a sensitive field only if the job can be done without it.
- Least access: between two rules that would both do, take the narrower one. Give "all" for \
writing only when the job is to look after that data for everyone.
- "reason" is one everyday German sentence for the admin: what the person does in this job, \
which data that needs and which not. No technical words (never "Permission", "Stelle", "Position", \
"Entität", "read", "write") and no identifiers such as "offers.offer"; call data by its German \
name. Example: "Vertrieb passt: Sie schreibt Angebote und braucht dafür Kunden und Angebote, \
aber keine Rechnungen."
"""
ASKED = """\
Job: {job}

Existing positions:
{positions}

Kinds of data, each with the rules it allows. The rules, from narrow to wide: none; own (records \
the person is responsible for); team (records of the person's teams); selected (records the \
admin picks for the person); follows:<field> (only records whose linked record in that field \
the person may see or change); all.
{entities}
"""
REPAIR = """\
This answer cannot be used:
{problems}
Answer again with the whole JSON object, corrected.
"""
NOT_CONNECTED = (
    "Hier ist keine KI angeschlossen, deshalb gibt es keinen Vorschlag. "
    "Wähle die Rollen selbst aus."
)
NO_ANSWER = (
    "Gerade kam kein brauchbarer Vorschlag zustande. Wähle die Rollen selbst aus oder versuch "
    "es gleich noch einmal."
)
_SOFTWARE_WORDS = re.compile(r"\b(permissions?|entität(en)?|read|write)\b", re.IGNORECASE)


class NewPosition(Strict):
    name: str = Field(min_length=1, max_length=60)
    description: str
    rules: dict[str, Rule]


class Proposal(Strict):
    positions: tuple[str, ...]
    new_position: NewPosition | None
    reason: str = Field(min_length=1, max_length=400)


def _nothing(reason: str) -> dict[str, Any]:
    return {"positions": [], "new_position": None, "reason": reason}


# Which positions fit a person with this job. `positions` is what the admin sees
# (rights/admin.py `positions`). Without a usable answer: no proposal and the reason.
def propose(job: str, positions: Sequence[Mapping[str, Any]], schema: Schema) -> dict[str, Any]:
    settings = load_settings().rights.proposals
    asked = ASKED.format(
        job=job[: settings.job_characters],
        positions="\n".join(map(_position, positions)) or "(none yet)",
        entities="\n".join(
            _entity(schema, key, rules) for key, rules in allowed_rules(schema).items()
        )
        or "(none yet)",
    )
    turns = [{"role": "user", "content": asked}]
    try:
        for attempt in range(1, settings.attempts + 1):
            reply = gateway.ask(SYSTEM, turns, settings, component="rights")
            log.info(
                "proposal answer %d: %d tokens in, %d out",
                attempt,
                reply.input_tokens,
                reply.output_tokens,
            )
            proposal, problems = _read(reply.text, positions, schema)
            if proposal:
                return proposal
            log.info("proposal answer %d cannot be used: %s", attempt, "; ".join(problems))
            listed = "\n".join(f"- {problem}" for problem in problems)
            turns += [
                {"role": "assistant", "content": reply.text},
                {"role": "user", "content": REPAIR.format(problems=listed)},
            ]
    except gateway.NotConnected:
        return _nothing(NOT_CONNECTED)
    except gateway.GatewayError as error:
        log.warning("no proposal: %s", error)
    return _nothing(NO_ANSWER)


def _position(position: Mapping[str, Any]) -> str:
    rules = "; ".join(
        f"{key} read={rule['read']} write={rule['write']}"
        + (f" hidden={','.join(rule['hidden'])}" if rule["hidden"] else "")
        for key, rule in position["rules"].items()
        if rule["read"] != "none"
    )
    described = f" ({position['description']})" if position["description"] else ""
    return f"- {position['name']}{described}: {rules or 'no data at all'}; everything else none"


def _entity(schema: Schema, key: str, rules: Sequence[str]) -> str:
    info = schema.entities[key]
    children = [
        child.spec.label.many
        for child in schema.entities.values()
        if child.module == info.module and child.spec.parent == info.name
    ]
    sensitive = [
        f"{name} ({spec.label or name}, {spec.sensitivity})"
        for name, spec in info.spec.fields.items()
        if spec.sensitivity
    ]
    return (
        f'- {key}: "{info.spec.label.many}"'
        + (f" with their {', '.join(children)}" if children else "")
        + (f". {info.spec.description}" if info.spec.description else ".")
        + f" Rules: {', '.join(rules)}."
        + (f" Sensitive fields: {', '.join(sensitive)}." if sensitive else "")
    )


# The proposal as the admin gets it, or what the model has to correct.
def _read(
    text: str, positions: Sequence[Mapping[str, Any]], schema: Schema
) -> tuple[dict[str, Any] | None, list[str]]:
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end < start:
        return None, ["The answer contains no JSON object."]
    try:
        proposal = Proposal.model_validate_json(text[start : end + 1])
    except ValidationError as error:
        places = (f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in error.errors())
        return None, list(places)
    known = [position["name"] for position in positions]
    new = proposal.new_position
    problems = [
        *(
            f"`{name}` is not an existing position. There are: {', '.join(known) or 'none'}."
            for name in proposal.positions
            if name not in known
        ),
        *(
            ["Give either existing `positions` or one `new_position`, not both and not neither."]
            if bool(proposal.positions) == bool(new)
            else []
        ),
        *(
            ["`reason` uses technical words or identifiers. Say it in everyday German."]
            if _SOFTWARE_WORDS.search(proposal.reason)
            or any(key in proposal.reason for key in schema.entities)
            else []
        ),
        *(_new_position_problems(new, known, schema) if new else []),
    ]
    if problems:
        return None, problems
    return {
        "positions": list(proposal.positions),
        "new_position": new and _shown(new, schema),
        "reason": proposal.reason.strip(),
    }, []


def _new_position_problems(new: NewPosition, known: Sequence[str], schema: Schema) -> list[str]:
    problems = []
    if new.name.strip().lower() in {name.lower() for name in known}:
        problems.append(f"The position `{new.name}` exists already; put it in `positions`.")
    for key, rule in new.rules.items():
        try:
            check_rule(schema, key, rule)
        except DataError as error:
            problems.append(f"rules.{key}: {error.message}")
    return problems


def _shown(new: NewPosition, schema: Schema) -> dict[str, Any]:
    nothing = Rule(read="none", write="none")
    rules = {key: new.rules.get(key, nothing) for key in allowed_rules(schema)}
    return {
        "name": new.name.strip(),
        "description": new.description.strip(),
        "rules": {
            key: rule.model_dump()
            | {"text": rule_text(schema, key, [rule.read], [rule.write], rule.hidden)}
            for key, rule in rules.items()
        },
    }
