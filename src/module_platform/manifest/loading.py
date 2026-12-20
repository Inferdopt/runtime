from __future__ import annotations

import json
import re
import threading
from collections import OrderedDict, defaultdict
from pathlib import Path
from types import UnionType
from typing import Annotated, Any, Literal, Union, cast, get_args, get_origin

import yaml
from pydantic import BaseModel, ValidationError

from module_platform.manifest import models
from module_platform.manifest.models import Capability, Manifest

_FORMS = {
    models.Identifier: "a lower-case identifier such as `offer_line` (letters, digits and `_`, "
    "starting with a letter, at most 48 characters)",
    models.EntityRef: "an entity, written `entity` or `module.entity`",
    models.CapabilityName: "a capability name such as `customers.v1`",
    models.Version: "a version such as `1.0.0`",
    models.LocalEvent: "an event of this module, written `entity.fact`, such as `offer.sent`",
    models.FullEvent: "an event written `module.entity.fact`, such as `customers.customer.updated`",
    models.HandlerPath: "a function in the module's code, written `actions.<function>` or "
    "`handlers.<function>`",
    models.SavePath: "a function in the module's `rules.py`, written `rules.<function>`",
    models.RoutePath: "a path of one of the module's routes, such as `/cashflow`",
    models.GroupKey: "a field, or `week(<date field>)` (also `day`, `month`, `year`)",
    models.RowRule: "one of `none`, `own`, `team`, `selected`, `all`, `follows:<ref field>` or "
    "`named:<person field>`",
    models.SortKey: "a field name, with `-` in front for descending order",
    models.ClockTime: 'a time of day in quotes, such as `"06:00"`',
    models.Icon: "a lucide icon name in kebab-case, such as `clipboard-list` or `truck`",
}
_FORM_OF_PATTERN = {alias.__metadata__[0].pattern: form for alias, form in _FORMS.items()}

_SENTENCES = {
    "missing": "`{key}` is missing; add it.",
    "extra_forbidden": "`{key}` is not a known key here; the known keys are: {known}.",
    # a field's name beside its YAML key: `importing` where `import` is written already
    "written_otherwise": (
        "`{key}` is written `{written}` here, and only once; put both into `{written}`."
    ),
    "literal_error": "`{key}` is `{input}` but must be one of {expected}.",
    "string_pattern_mismatch": "`{key}` is `{input}` but must be {form}.",
    "string_too_long": "`{key}` is longer than {max_length} characters; shorten it.",
    "string_too_short": "`{key}` is empty; write it.",
    "too_short": "`{key}` needs at least {min_length} entry.",
    "string_type": "`{key}` is `{input}` but must be a text; put it in quotes.",
    "union_tag_invalid": "`{tag_key}` is `{tag}` but must be one of {expected_tags}.",
    "union_tag_not_found": "`{tag_key}` is missing; add it.",
    "value_error": "{error}.",
}
_PLAIN_VALUE_ERRORS = ("_type", "_parsing", "_from_float")


class ManifestError(ValueError):
    def __init__(self, problems: list[str]) -> None:
        super().__init__("\n".join(problems))
        self.problems = problems


class _Loader(yaml.SafeLoader):
    def construct_mapping(self, node: yaml.MappingNode, deep: bool = False) -> dict[Any, Any]:
        seen: set[str] = set()
        for key_node, _ in node.value:
            if not isinstance(key_node, yaml.ScalarNode):
                continue
            if key_node.value in seen:
                raise yaml.constructor.ConstructorError(
                    None, None, f"the key `{key_node.value}` appears twice", key_node.start_mark
                )
            seen.add(key_node.value)
        return super().construct_mapping(node, deep)


# YAML 1.2 core schema: PyYAML's own resolvers read `on`, `no`, `010` and dates the YAML 1.1 way.
_Loader.yaml_implicit_resolvers = {}
for _tag, _pattern, _first in (
    ("bool", r"^(?:true|false)$", "tf"),
    ("int", r"^[-+]?[0-9]+$", "-+0123456789"),
    ("float", r"^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$", "-+.0123456789"),
    ("null", r"^(?:~|null|)$", ["~", "n", ""]),
):
    _Loader.add_implicit_resolver(f"tag:yaml.org,2002:{_tag}", re.compile(_pattern), _first)
_Loader.add_constructor("tag:yaml.org,2002:int", lambda loader, node: int(node.value))
_Loader.add_constructor("tag:yaml.org,2002:float", lambda loader, node: float(node.value))


# A manifest's text as the platform reads it: YAML 1.2, a key written twice refused.
def read_text(text: str) -> Any:
    loader = _Loader(text)
    try:
        node = loader.get_single_node()
        return loader.construct_document(node) if node else None
    finally:
        loader.dispose()


def load_manifest(path: Path | str) -> Manifest:
    return load_yaml(Path(path), Manifest)


def load_modules(root: Path | str) -> dict[str, Manifest]:
    return _load_named(Path(root).glob("modules/*/module.yaml"), Manifest, "module")


# A file that comes with a module (`templates/rechnung.docx`), never one outside its folder.
def module_file(folder: Path | None, path: str) -> Path | None:
    if folder is None:
        return None
    found = (folder / path).resolve()
    return found if found.is_relative_to(folder.resolve()) and found.is_file() else None


def load_capabilities(catalog_root: Path | str) -> dict[str, Capability]:
    return _load_named(Path(catalog_root).glob("capabilities/*.yaml"), Capability, "capability")


# `over` are files merged over `path` in turn before it is checked: mappings key by key, everything
# else (lists too) replaced whole. A problem is told where the merged value was written. With
# `known_only` they are files for more readers than this model: only its own top keys are taken.
def load_yaml[M: BaseModel](path: Path, model: type[M], *over: Path, known_only: bool = False) -> M:
    written = _written(path, *over) if model.model_config.get("frozen") else None
    with _KEPT_LOCK:
        if written is not None and (model, written) in _KEPT:
            _KEPT.move_to_end((model, written))
            return cast(M, _KEPT[model, written])
    data, lines = _read(path)
    for file in over:
        more, more_lines = _read(file)
        if known_only:
            more = {key: value for key, value in more.items() if key in model.model_fields}
        data, lines = _merged(data, more), lines | more_lines
    try:
        loaded = model.model_validate(data)
    except ValidationError as error:
        raise ManifestError(_problems(error, lines, model)) from error
    with _KEPT_LOCK:
        if written is not None:
            _KEPT[model, written] = loaded
            while len(_KEPT) > _KEPT_MOST:
                _KEPT.popitem(last=False)
    return loaded


# Core reads the catalog and an organization's manifests at every request, and reading one costs
# far more than serving it: a file that lies there as before (name, time written, size) hands out
# the model checked last time. Only models nobody can change afterwards are kept.
_KEPT: OrderedDict[tuple[type[BaseModel], tuple[Any, ...]], BaseModel] = OrderedDict()
_KEPT_LOCK = threading.Lock()
_KEPT_MOST = 1024


def _written(*files: Path) -> tuple[Any, ...] | None:
    try:
        stats = [(str(file), file.stat()) for file in files]
    except OSError:
        return None
    return tuple((name, stat.st_mtime_ns, stat.st_size) for name, stat in stats)


def _read(path: Path) -> tuple[dict[str, Any], dict[tuple[Any, ...], tuple[Path, int]]]:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as error:
        raise ManifestError([f"{path}: the file cannot be read ({error.strerror})."]) from error
    loader = _Loader(text)
    try:
        node = loader.get_single_node()
        data = loader.construct_document(node) if node else None
    except yaml.MarkedYAMLError as error:
        mark = error.problem_mark
        line = f", line {mark.line + 1}" if mark else ""
        raise ManifestError(
            [f"{path}{line}: this is not valid YAML: {error.problem}.{_quoting(text, error)}"]
        ) from error
    finally:
        loader.dispose()
    if not isinstance(data, dict):
        raise ManifestError([f"{path}, line 1: the file must be a mapping of keys and values."])
    return data, {place: (path, line) for place, line in _lines(node).items()}


# The line a reader stopped at, and the usual cause: a value with , [ ] { } : or # unquoted.
def _quoting(text: str, error: yaml.MarkedYAMLError) -> str:
    lines, mark = text.splitlines(), error.problem_mark
    if isinstance(error, yaml.constructor.ConstructorError) or not mark or mark.line >= len(lines):
        return ""
    return (
        f" The line reads: {lines[mark.line].strip()} — a value holding , [ ] {{ }} : or # "
        'goes in double quotes ("Wichtig, nicht dringend").'
    )


# In a flow mapping `{label: Wichtig, nicht dringend}` YAML reads `nicht dringend` as a key
# without a value: the tail of the plain value before it. The text with each such value quoted
# whole, or None when there is none.
def tails_joined(text: str) -> str | None:
    loader = _Loader(text)
    try:
        node = loader.get_single_node()
    except yaml.YAMLError:
        return None
    finally:
        loader.dispose()
    spans = sorted(_tails(node), reverse=True)
    for start, end in spans:
        text = text[:start] + json.dumps(text[start:end], ensure_ascii=False) + text[end:]
    return text if spans else None


def _tails(node: yaml.Node | None) -> list[tuple[int, int]]:
    if isinstance(node, yaml.SequenceNode):
        return [span for item in node.value for span in _tails(item)]
    if not isinstance(node, yaml.MappingNode):
        return []
    found = [span for pair in node.value for span in _tails(pair[1])]
    if not node.flow_style:
        return found
    start = end = None
    for key, value in node.value:
        empty = isinstance(value, yaml.ScalarNode) and value.tag.endswith(":null")
        empty = empty and not value.value
        plain = isinstance(key, yaml.ScalarNode) and key.style is None
        if empty and plain and start is not None:
            end = key.end_mark.index
            continue
        if end is not None:
            found.append((start, end))
        start = end = None
        if isinstance(value, yaml.ScalarNode) and value.style is None and value.value:
            start = value.start_mark.index
    if end is not None:
        found.append((start, end))
    return found


def _merged(base: Any, over: Any) -> Any:
    if not (isinstance(base, dict) and isinstance(over, dict)):
        return over
    return base | {key: _merged(base.get(key), value) for key, value in over.items()}


def _load_named[M: BaseModel](paths: Any, model: type[M], name_key: str) -> dict[str, M]:
    loaded: dict[str, M] = {}
    problems: list[str] = []
    for path in sorted(paths):
        expected = path.parent.name if path.name == "module.yaml" else path.stem
        try:
            document = load_yaml(path, model)
        except ManifestError as error:
            problems += error.problems
            continue
        name = getattr(document, name_key)
        if name != expected:
            problems.append(
                f"{path}, line 1, at {name_key}: `{name_key}` is `{name}` but the "
                f"{'folder' if path.name == 'module.yaml' else 'file'} is named `{expected}`; "
                "both must be the same."
            )
        loaded[name] = document
    if problems:
        raise ManifestError(problems)
    return loaded


def _lines(node: yaml.Node, path: tuple[Any, ...] = ()) -> dict[tuple[Any, ...], int]:
    lines = {path: node.start_mark.line + 1}
    if isinstance(node, yaml.MappingNode):
        for key, value in node.value:
            lines |= _lines(value, (*path, key.value))
            lines[(*path, key.value)] = key.start_mark.line + 1
    elif isinstance(node, yaml.SequenceNode):
        for index, value in enumerate(node.value):
            lines |= _lines(value, (*path, index))
    return lines


def _problems(
    error: ValidationError, lines: dict[tuple[Any, ...], tuple[Path, int]], model: type[BaseModel]
) -> list[str]:
    by_place: dict[tuple[Any, ...], list[dict[str, Any]]] = defaultdict(list)
    for item in error.errors():
        by_place[_place(item["loc"], lines)].append(item)
    problems = []
    for place, items in sorted(by_place.items(), key=lambda entry: lines[entry[0]]):
        where = _dotted(place)
        path, line = lines[place]
        prefix = f"{path}, line {line}" + (f", at {where}: " if where else ": ")
        key = place[-1] if place else "the file"
        if len(items) > 1 and all(item["type"].endswith(_PLAIN_VALUE_ERRORS) for item in items):
            problems.append(f"{prefix}`{key}` must be a text, a number, `true` or `false`.")
            continue
        problems += [prefix + _sentence(item, model) for item in items]
    return problems


def _place(loc: tuple[Any, ...], lines: dict[tuple[Any, ...], Any]) -> tuple[Any, ...]:
    place: tuple[Any, ...] = ()
    for step in loc:
        if (*place, step) in lines:
            place = (*place, step)
    return place


def _dotted(place: tuple[Any, ...]) -> str:
    return "".join(
        f"[{step}]" if isinstance(step, int) else f".{step}" for step in place
    ).removeprefix(".")


def _sentence(item: dict[str, Any], model: type[BaseModel]) -> str:
    loc, context = item["loc"], item.get("ctx", {})
    known = _model_at(model, loc[:-1])
    keys = _yaml_keys(known) if known else {}
    written = keys.get(loc[-1]) if loc and item["type"] == "extra_forbidden" else None
    kind = "written_otherwise" if written not in (None, loc[-1]) else item["type"]
    template = _SENTENCES.get(kind)
    if template is None:
        return f"`{loc[-1]}`: {item['msg'].removeprefix('Input ')}."
    sentence = template.format(
        key=loc[-1] if loc else "the file",
        input=item["input"],
        known=", ".join(keys.values()) if known else "listed in ARCHITECTURE.md",
        written=written,
        form=_FORM_OF_PATTERN.get(
            context.get("pattern"), f"of the form `{context.get('pattern')}`"
        ),
        tag_key=context.get("discriminator", "").strip("'"),
        **context,
    )
    return sentence[0].upper() + sentence[1:]


# Each field's name and the key a file writes it with: its alias where it has one (`import`).
def _yaml_keys(model: type[BaseModel]) -> dict[str, str]:
    return {name: field.alias or name for name, field in model.model_fields.items()}


def _model_at(annotation: Any, loc: tuple[Any, ...]) -> type[BaseModel] | None:
    for step in loc:
        annotation = _step(annotation, step)
    found = [option for option in _options(annotation) if _is_model(option)]
    return found[0] if len(found) == 1 else None


def _step(annotation: Any, key: Any) -> Any:
    for option in _options(annotation):
        if _is_model(option):
            name = {written: name for name, written in _yaml_keys(option).items()}.get(key, key)
            if name in option.model_fields:
                return option.model_fields[name].annotation
            if any(_is_tag(field.annotation, key) for field in option.model_fields.values()):
                return option
        elif get_origin(option) is dict:
            return get_args(option)[1]
        elif get_origin(option) in (tuple, list):
            return get_args(option)[0]
    return None


def _options(annotation: Any) -> list[Any]:
    if get_origin(annotation) is Annotated:
        return _options(get_args(annotation)[0])
    if get_origin(annotation) in (Union, UnionType):
        return [option for member in get_args(annotation) for option in _options(member)]
    return [annotation]


def _is_model(option: Any) -> bool:
    return isinstance(option, type) and issubclass(option, BaseModel)


def _is_tag(annotation: Any, key: Any) -> bool:
    return get_origin(annotation) is Literal and get_args(annotation) == (key,)
