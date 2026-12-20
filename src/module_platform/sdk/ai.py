from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from functools import cached_property
from typing import Any, ClassVar

from module_platform.data.errors import Invalid, ModuleMistake
from module_platform.data.values import parse, to_json
from module_platform.manifest.models import FieldSpec, Manifest
from module_platform.sdk.outside import answered, declared
from module_platform.settings import load_settings

# What an answer may hold: a kind of value per key (`texts`: a list of texts), a list of the
# allowed texts (any texts: names, addresses), or rows: a list with one dict of kinds.
VALUE_TYPES = ("text", "longtext", "int", "decimal", "money", "percent", "bool", "date")
ANSWER_TYPES = (*VALUE_TYPES, "texts")
Shape = Mapping[str, Any]


# Rows in an answer: a list of objects, each with these keys and kinds (no rows in rows).
@dataclass(frozen=True)
class Rows:
    columns: tuple[tuple[str, str | tuple[str, ...]], ...]


Kind = str | tuple[str, ...] | Rows


def plain(kind: Kind) -> Any:
    return (
        {"rows": [[key, plain(each)] for key, each in kind.columns]}
        if isinstance(kind, Rows)
        else kind
    )


@dataclass(frozen=True)
class Question:
    kind: ClassVar[str] = "ai"
    module: str
    task: str
    data: str
    answer: tuple[tuple[str, Kind], ...]
    # the longest answer in tokens, when the question needs another than `ai.max_output_tokens`
    max_tokens: int | None = None

    @cached_property
    def key(self) -> str:
        longest = [self.max_tokens] if self.max_tokens else []
        shape = [[key, plain(kind)] for key, kind in self.answer]
        said = json.dumps([self.module, self.task, self.data, shape, *longest], ensure_ascii=False)
        return hashlib.sha256(said.encode()).hexdigest()


# A question the model answers after searching the web on its own (`ctx.ai.research`): at most
# `searches` searches and `reads` pages, both within `ai.research` of platform.yaml.
@dataclass(frozen=True)
class Research(Question):
    kind: ClassVar[str] = "research"
    searches: int = 0
    reads: int = 0

    @cached_property
    def key(self) -> str:
        said = json.dumps(
            [self.module, self.task, self.data, [[k, plain(v)] for k, v in self.answer],
             self.max_tokens, self.searches, self.reads, "research"],
            ensure_ascii=False,
        )  # fmt: skip
        return hashlib.sha256(said.encode()).hexdigest()


def question(
    module: str, task: str, about: Any, answer: Shape, max_tokens: int | None = None
) -> Question:
    most = load_settings().ai.max_tokens_most
    if max_tokens is not None and (
        not isinstance(max_tokens, int)
        or isinstance(max_tokens, bool)
        or not 1 <= max_tokens <= most
    ):
        raise ModuleMistake(f"ctx.ai.ask: `max_tokens` is a whole number from 1 to {most}.")
    if not isinstance(task, str) or not task.strip():
        raise ModuleMistake("ctx.ai.ask needs a task: what the model should do, in words.")
    if not isinstance(answer, Mapping) or not answer:
        raise ModuleMistake(
            "ctx.ai.ask needs `answer`: the keys of the answer with their kind, such as "
            '{"category": ["defect", "delivery"], "summary": "text", "price": "money"}.'
        )
    shape = tuple((key, _kind(key, kind, rows=True)) for key, kind in answer.items())
    data = about if isinstance(about, str) else json.dumps(to_json(about), ensure_ascii=False)
    return Question(module, task.strip(), data, shape, max_tokens)


def _kind(key: str, kind: Any, *, rows: bool) -> Kind:
    listed = not isinstance(kind, str) and isinstance(kind, Sequence)
    if listed and len(kind) == 1 and isinstance(kind[0], Mapping) and kind[0] and rows:
        return Rows(tuple((name, _kind(name, each, rows=False)) for name, each in kind[0].items()))
    if listed and kind and all(isinstance(option, str) and option.strip() for option in kind):
        return tuple(kind)
    if kind in ANSWER_TYPES:
        return kind
    raise ModuleMistake(
        f"ctx.ai.ask: the kind of `{key}` must be one of {', '.join(ANSWER_TYPES)}, a list of the "
        'texts that may be answered, or rows as a list with one dict of kinds ([{"name": "text"}]).'
    )


# The model's value of one key as the code gets it, or None and what is wrong with it.
def typed(key: str, kind: Kind, value: Any) -> tuple[Any, str | None]:
    if value is None:
        return [] if isinstance(kind, Rows) or kind == "texts" else None, None
    if isinstance(kind, Rows):
        if not isinstance(value, list) or not all(isinstance(row, Mapping) for row in value):
            return None, f"`{key}` must be a list of objects"
        rows = []
        for row in value:
            kept = {}
            for name, each in kind.columns:
                kept[name], wrong = typed(name, each, row.get(name))
                if wrong:
                    return None, f"{wrong} in `{key}`"
            rows.append(kept)
        return rows, None
    if kind == "texts":
        if not isinstance(value, list) or not all(isinstance(text, str) for text in value):
            return None, f"`{key}` must be a list of texts"
        return [text.strip() for text in value if text.strip()], None
    if isinstance(kind, tuple):
        # the allowed texts as given, also when the model wrote them in another case
        found = next(
            (option for option in kind if option.casefold() == str(value).casefold()), None
        )
        return (found, None) if found else (None, f"`{key}` must be one of {list(kind)}")
    try:
        return parse(key, FieldSpec(type=kind), value), None
    except Invalid:
        return None, f"`{key}` must be {kind}"


class AI:
    def __init__(self, module: str, manifest: Manifest | None = None) -> None:
        self._module, self._manifest = module, manifest

    # One question with one structured answer: `answer` names each key and its kind, the result
    # holds every key, typed like field values, `None` where the model could not tell. A model
    # that is not there, a used-up budget or an answer that does not fit raise NotAvailable with
    # a German sentence. `max_tokens` lets a question that needs a long answer (a profile with
    # its whole history) have more than `ai.max_output_tokens`, up to `ai.max_tokens_most`.
    def ask(
        self, task: str, about: Any, answer: Shape, *, max_tokens: int | None = None
    ) -> dict[str, Any]:
        asked = question(self._module, task, about, answer, max_tokens)
        return answered(asked, "ctx.ai.ask")

    # A question the model answers after it has searched the public web and read pages on its
    # own: a bounded loop run by the runtime with no transaction open, every search and page
    # through core's door like `ctx.web` (the module declares `web`), every turn in the activity
    # log. `searches` and `reads` limit it below `ai.research`'s ceilings.
    def research(
        self,
        task: str,
        about: Any,
        answer: Shape,
        *,
        searches: int | None = None,
        reads: int | None = None,
        max_tokens: int | None = None,
    ) -> dict[str, Any]:
        declared(
            self._manifest and self._manifest.web, self._module, "ctx.ai.research",
            "`web: {purpose: <why, in German>}`",
        )  # fmt: skip
        ceiling = load_settings().ai.research
        bounds = {"searches": (searches, ceiling.searches), "reads": (reads, ceiling.reads)}
        for name, (given, most) in bounds.items():
            if given is not None and (not isinstance(given, int) or not 0 <= given <= most):
                raise ModuleMistake(
                    f"ctx.ai.research: `{name}` is a whole number from 0 to {most}."
                )
        base = question(self._module, task, about, answer, max_tokens)
        asked = Research(
            base.module, base.task, base.data, base.answer, base.max_tokens,
            ceiling.searches if searches is None else searches,
            ceiling.reads if reads is None else reads,
        )  # fmt: skip
        return answered(asked, "ctx.ai.research")
