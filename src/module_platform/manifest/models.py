from __future__ import annotations

import datetime as clock
import re
from collections.abc import Callable
from datetime import date, timedelta
from typing import Annotated, Any, Literal, NamedTuple

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    PositiveFloat,
    PositiveInt,
    StringConstraints,
    field_validator,
    model_validator,
)

from module_platform.manifest.expressions import fields_used, parse, walk

IDENTIFIER = r"[a-z][a-z0-9_]*"

Identifier = Annotated[str, StringConstraints(pattern=rf"^{IDENTIFIER}$", max_length=48)]
EntityRef = Annotated[str, StringConstraints(pattern=rf"^({IDENTIFIER}\.)?{IDENTIFIER}$")]
CapabilityName = Annotated[str, StringConstraints(pattern=rf"^{IDENTIFIER}\.v[0-9]+$")]
Version = Annotated[str, StringConstraints(pattern=r"^\d+\.\d+\.\d+$")]
LocalEvent = Annotated[str, StringConstraints(pattern=rf"^{IDENTIFIER}\.{IDENTIFIER}$")]
FullEvent = Annotated[
    str, StringConstraints(pattern=rf"^{IDENTIFIER}\.{IDENTIFIER}\.{IDENTIFIER}$")
]
HandlerPath = Annotated[str, StringConstraints(pattern=rf"^(actions|handlers)\.{IDENTIFIER}$")]
SavePath = Annotated[str, StringConstraints(pattern=rf"^rules\.{IDENTIFIER}$")]
RoutePath = Annotated[str, StringConstraints(pattern=r"^(/[A-Za-z0-9_.~-]+)+$")]
# a field, or the week, month or year a date field falls in: `day`, `week(day)`
GroupKey = Annotated[
    str, StringConstraints(pattern=rf"^({IDENTIFIER}|(day|week|month|year)\({IDENTIFIER}\))$")
]
Period = Literal["day", "week", "month", "year"]
RowRule = Annotated[
    str,
    StringConstraints(
        pattern=rf"^(none|own|team|selected|all|(follows|named):{IDENTIFIER}"
        rf"|assigned:{IDENTIFIER}\.{IDENTIFIER})$"
    ),
]
# a field, `-` in front for descending; with several (by comma) the next decides where the first
# are equal
SortKey = Annotated[str, StringConstraints(pattern=rf"^-?{IDENTIFIER}(,-?{IDENTIFIER})*$")]


def sort_fields(sort: str) -> list[str]:
    return [key.lstrip("-") for key in sort.split(",")]


ClockTime = Annotated[str, StringConstraints(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")]
# a React component of the module's own screens: `ui/<name>.tsx`, its default export
Component = Annotated[str, StringConstraints(pattern=r"^[A-Z][A-Za-z0-9]*$", max_length=48)]
# a lucide icon's name; the platform draws its own when it does not know the name
Icon = Annotated[str, StringConstraints(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$", max_length=48)]
# a cell of a sheet: `A1`, `C12`
CellRef = Annotated[str, StringConstraints(pattern=r"^[A-Z]{1,3}[1-9][0-9]{0,5}$")]
# Why a module reaches outside (the web, a connector, mail to outside addresses), in German: the
# platform shows it to the organization's admins.
Purpose = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
# Who gets a button or a navigation entry besides admins and the app's managers: who holds one of
# these positions, or a position such a name stands for (an alias); empty for everyone.
Positions = tuple[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)], ...]

FieldType = Literal[
    "text", "longtext", "int", "decimal", "money", "percent", "bool", "date", "datetime",
    "choice", "email", "phone", "url", "color", "ref", "person", "file",
]  # fmt: skip
NUMERIC_TYPES = frozenset({"int", "decimal", "money", "percent"})
DAYS = frozenset({"date", "datetime"})
# a formula counts with numbers, and the days between two dates (`days`, `workdays`)
FORMULA_TYPES = NUMERIC_TYPES | {"date"}
# rollups that also work out over days: the earliest and the latest
DATE_ROLLUPS = ("min", "max")
Scalar = str | int | float | bool

# Words a manifest writes where a value belongs; the data layer puts the value in when it runs.
# They are words only for fields of these types; elsewhere `today` is the text "today".
VALUE_KEYWORDS: dict[str, tuple[str, ...]] = {
    "date": ("today",),
    "datetime": ("now",),
    "person": ("me",),
}
_DAY_KEYWORDS = ("today", "week_start", "month_start", "year_start")
# a day some days from the organization's today, wherever `today` stands for a date: `today+7`
DAY_AHEAD = re.compile(r"^today([+-][0-9]{1,4})$")
# what the person filled in for an action's parameter, in its `set`: `params.reason`
PARAM = re.compile(rf"^params\.({IDENTIFIER})$")


def days_ahead(value: Any) -> int | None:
    found = DAY_AHEAD.match(value) if isinstance(value, str) else None
    return int(found[1]) if found else None


def param_named(value: Any) -> str | None:
    found = PARAM.match(value) if isinstance(value, str) else None
    return found[1] if found else None


# Whether a value a manifest writes for a field of this type is a word the data layer puts in
# when it runs (`today`, `today+7`, `now`, `me`), not a constant.
def is_word(kind: str, value: Any) -> bool:
    return value in VALUE_KEYWORDS.get(kind, ()) or (
        kind == "date" and days_ahead(value) is not None
    )


TEXT_TYPES = frozenset({"text", "longtext", "email", "phone", "url", "color"})
_WRITTEN_AS = {"date": clock.date.fromisoformat, "datetime": clock.datetime.fromisoformat}


# A text in an action's `set` that the field cannot hold as it is, an expression over the record
# (`week + 1`, `suggested_quadrant`): what it answers when the button is pressed. A text field
# takes every text as it is written.
def set_expression(spec: FieldSpec, value: Any) -> str | None:
    if (
        not isinstance(value, str)
        or spec.type in TEXT_TYPES
        or param_named(value)
        or is_word(spec.type, value)
        or value in [option.value for option in spec.options]
    ):
        return None
    written = _WRITTEN_AS.get(spec.type)
    try:
        return None if written and written(value) else value
    except ValueError:
        return value


WHERE_KEYWORDS: dict[str, tuple[str, ...]] = {
    "date": _DAY_KEYWORDS,
    "datetime": (*_DAY_KEYWORDS, "now"),
    "person": ("me",),
}


def _is_value(operand: Any) -> bool:
    return isinstance(operand, str | int | float | bool)


def _is_values(operand: Any) -> bool:
    if isinstance(operand, dict):
        return set(operand) <= {"entity", "field", "where"} and {"entity", "field"} <= set(operand)
    return isinstance(operand, list) and bool(operand) and all(map(_is_value, operand))


WHERE_OPERATORS: dict[str, tuple[Callable[[Any], bool], str]] = {
    **dict.fromkeys(("eq", "ne"), (lambda v: v is None or _is_value(v), "one value or `null`")),
    **dict.fromkeys(("lt", "lte", "gt", "gte"), (_is_value, "one value")),
    # a list, or the values of one field of other records: `{entity: contract, field: customer}`
    **dict.fromkeys(
        ("in", "not_in"), (_is_values, "a list of values, or `{entity: …, field: …, where: {…}}`")
    ),
    "contains": (lambda v: isinstance(v, str), "a text"),
    "null": (lambda v: isinstance(v, bool), "`true` or `false`"),
}


def _where(conditions: dict[str, Any]) -> dict[str, Any]:
    checked: dict[str, Any] = {}
    for field, condition in conditions.items():
        if not isinstance(condition, dict):
            if isinstance(condition, list):
                raise ValueError(
                    f"`{field}` is given a list; write `{{in: [...]}}` for one of several values"
                )
            checked[field] = condition
            continue
        # YAML reads the key `null` as no value
        tests = {"null" if operator is None else operator: v for operator, v in condition.items()}
        for operator, operand in tests.items():
            if operator not in WHERE_OPERATORS:
                raise ValueError(
                    f"`{operator}` on `{field}` is not a comparison; the comparisons are: "
                    f"{', '.join(WHERE_OPERATORS)}"
                )
            fits, expected = WHERE_OPERATORS[operator]
            if not fits(operand):
                raise ValueError(f"`{operator}` on `{field}` needs {expected}")
        if not tests:
            raise ValueError(
                f"`{field}` has no comparison; write a value or one such as `{{gte: 100}}`"
            )
        checked[field] = tests
    return checked


# A filter in the form the data API takes: field -> value, or field -> {comparison: value}.
Where = Annotated[dict[Identifier, Any], AfterValidator(_where)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


# How an option is coloured wherever it is shown (a badge in lists and on the record, a board's
# column, a calendar's entry): a tone of the platform's palette, never a colour code.
Tone = Literal["gray", "blue", "green", "yellow", "orange", "red", "purple"]
# The module's own colour (buttons, links, selected tabs, focus rings, the first series of its
# charts); none is the platform's blue. Tones never change with it.
Accent = Literal[
    "blue", "navy", "teal", "green", "yellow", "orange", "red", "pink", "violet", "gray"
]


class Option(Strict):
    value: Identifier
    label: str
    tone: Tone | None = None


def _choice_problems(spec: Any) -> list[tuple[Any, str]]:
    return [
        (spec.type == "choice" and not spec.options, "a choice field needs `options`"),
        (spec.type != "choice" and spec.options, "`options` is only for choice fields"),
    ]


class Rollup(Strict):
    entity: Identifier
    field: Identifier | None = None
    op: Literal["sum", "count", "min", "max"]
    # for an entity that is no child: its ref field that points here (the absences of an allowance)
    via: Identifier | None = None
    # only the records for which this holds count (`status == 'approved'`)
    where: str | None = None

    # What sync notes on the column; the keys added later are left out while unused, so a rollup
    # that was there before them reads as unchanged.
    def noted(self) -> dict[str, Any]:
        unused = {name for name in ("via", "where") if not getattr(self, name)}
        return self.model_dump(exclude=unused)


class FieldSpec(Strict):
    type: FieldType
    label: str | None = None
    help: str | None = None
    required: bool = False
    unique: bool = False
    default: Scalar | None = None
    auto: str | None = None
    # the numbers of several `auto` fields from one run (an offer and the order it becomes share
    # the number of their business), starting at `start` (where an earlier system stopped)
    counter: Identifier | None = None
    start: int | None = Field(default=None, ge=1)
    formula: str | None = None
    rollup: Rollup | None = None
    sensitivity: Literal["personal", "financial"] | None = None
    to: EntityRef | None = None
    # a reference picks among the records whose field (the key) holds what this record's field
    # (the value) holds: a contact of the customer chosen (`match: {customer: customer}`)
    match: dict[Identifier, Identifier] = {}
    # what the picker offers of the target's records: only the active articles (`{active: true}`)
    where: Where = {}
    options: tuple[Option, ...] = ()
    readonly: bool = False
    # a file field that holds a photo: taken with the phone's camera, shown as a picture
    images: bool = False
    # how many places a decimal or percent field shows in lists, cards and records (0 to 6)
    decimals: int | None = Field(default=None, ge=0, le=6)
    # a date field that holds a period: whatever day is given is stored as its week's Monday or
    # its month's first day, and people read the period („KW 49 · 30.11.-06.12.“, „Dezember 2026“)
    snap: Literal["week", "month"] | None = None
    # a number that runs both ways, money in and out: its positive values read green, its negative
    # ones red (a negative number reads red anyway)
    signed: bool = False
    # how a number is drawn: an int from 1 to 5 as stars (a rating), a percent as a bar of how
    # far it got (progress, a filling level)
    look: Literal["stars", "bar"] | None = None
    # a text the module writes that shows two date fields of the record as one span („15.-18.12.,
    # 4 Tage“): where the record can be changed, the span is picked in a calendar and fills both
    dates: tuple[Identifier, Identifier] | None = None

    @model_validator(mode="after")
    def _consistent(self) -> FieldSpec:
        problems = [
            message
            for wrong, message in (
                (self.images and self.type != "file", "`images` is only for file fields"),
                (self.snap and self.type != "date", "`snap` is only for date fields"),
                (
                    self.dates and (self.type != "text" or not (self.readonly or self.auto)),
                    "`dates` is only for a readonly text field: the module writes the span",
                ),
                (
                    self.dates and self.dates[0] == self.dates[1],
                    "`dates` names two different date fields, the first day and the last",
                ),
                (self.signed and self.type not in NUMERIC_TYPES, "`signed` is only for numbers"),
                (self.look == "stars" and self.type != "int", "`look: stars` is only for ints"),
                (self.look == "bar" and self.type != "percent", "`look: bar` is only for percents"),
                (
                    self.decimals is not None and self.type not in ("decimal", "percent"),
                    "`decimals` is only for decimal and percent fields",
                ),
                (self.type == "ref" and not self.to, "a ref field needs `to`"),
                (self.type != "ref" and self.to, "`to` is only for ref fields"),
                (self.type != "ref" and self.match, "`match` is only for ref fields"),
                (self.type != "ref" and self.where, "`where` is only for ref fields"),
                *_choice_problems(self),
                (self.formula and self.rollup, "a field is either a formula or a rollup"),
                (
                    (self.formula or self.rollup)
                    and self.type not in NUMERIC_TYPES
                    and not (self.rollup and self.rollup.op in DATE_ROLLUPS and self.type in DAYS),
                    "formula and rollup fields must be numeric; a rollup may also be the earliest "
                    "or latest day (`op: min` or `max` on a date or datetime field)",
                ),
                (self.auto and self.type != "text", "`auto` is only for text fields"),
                (
                    (self.counter or self.start) and not self.auto,
                    "`counter` and `start` belong to an `auto` field",
                ),
                (
                    self.computed and (self.required or self.default is not None or self.unique),
                    "a computed field takes no required, default or unique",
                ),
                (
                    self.readonly and self.required and self.default is None and not self.auto,
                    "a readonly field that is required needs a `default` or `auto`: "
                    "no person may fill it",
                ),
            )
            if wrong
        ]
        if problems:
            raise ValueError("; ".join(problems))
        return self

    @property
    def computed(self) -> bool:
        return bool(self.formula or self.rollup)


class Label(Strict):
    one: str
    many: str


class Overlap(Strict):
    start: Identifier
    end: Identifier | None = None
    per: tuple[Identifier, ...] = ()


Limit = Annotated[
    str, StringConstraints(pattern=rf"^(settings\.{IDENTIFIER}|{IDENTIFIER}\.{IDENTIFIER})$")
]


class Capacity(Strict):
    per: tuple[GroupKey, ...] = Field(min_length=1)
    # the field whose values add up; without it the records are counted
    sum: Identifier | None = None
    # a number, `settings.<name>`, or `<ref field>.<field>` of the record the ref points to
    max: Limit | int | float


RULE_KINDS = ("unique", "no_overlap", "check", "capacity")
_PERIOD = re.compile(rf"^(day|week|month|year)\(({IDENTIFIER})\)$")


# `week(day)` -> ("week", "day"); `machine` -> (None, "machine")
def group_parts(key: str) -> tuple[str | None, str]:
    found = _PERIOD.match(key)
    return (found[1], found[2]) if found else (None, key)


# A rule that must hold for every record of an entity, kept by the database itself: the same for
# people, module code and the system, and under writes at the same moment.
class Rule(Strict):
    unique: tuple[Identifier, ...] = ()
    no_overlap: Overlap | None = None
    check: str | None = None
    capacity: Capacity | None = None
    # only records for which this holds take part (`status != 'declined'`)
    where: str | None = None
    # the German sentence a person reads when a write breaks the rule, and the field it is shown at
    message: str | None = None
    field: Identifier | None = None

    @model_validator(mode="after")
    def _one_kind(self) -> Rule:
        kinds = [kind for kind in RULE_KINDS if getattr(self, kind)]
        if len(kinds) != 1:
            raise ValueError(f"a rule is exactly one of: {', '.join(RULE_KINDS)}")
        if self.unique and len(self.unique) < 2:
            raise ValueError("`unique` over one field is `unique: true` on that field")
        if self.check and self.where:
            raise ValueError("a `check` says its whole condition itself; it takes no `where`")
        return self

    @property
    def kind(self) -> str:
        return next(kind for kind in RULE_KINDS if getattr(self, kind))

    # Every field the rule names.
    @property
    def fields(self) -> list[str]:
        match self.kind:
            case "unique":
                return list(self.unique)
            case "no_overlap":
                span = self.no_overlap
                return [*span.per, span.start, *([span.end] if span.end else [])]
            case "check":
                used = fields_used(expression := parse(self.check))
                return list(
                    dict.fromkeys(
                        n.name for n in walk(expression) if getattr(n, "name", None) in used
                    )
                )
        capacity = self.capacity
        head = capacity.max.partition(".")[0] if isinstance(capacity.max, str) else "settings"
        return [
            *(group_parts(key)[1] for key in capacity.per),
            *([capacity.sum] if capacity.sum else []),
            *([head] if head != "settings" else []),
        ]

    # The field a refusal is shown at.
    @property
    def shown_at(self) -> str:
        if self.field:
            return self.field
        match self.kind:
            case "unique":
                return self.unique[-1]
            case "no_overlap":
                return self.no_overlap.start
            case "check":
                return self.fields[0]
        return self.capacity.sum or group_parts(self.capacity.per[0])[1]


# People bring records of an entity in from a CSV or Excel file (`import:` on the entity; the
# platform's import, exchange/imports.py). `key` finds a record that exists: a row with the same
# values there changes it instead of adding one. `fields`: what a file may fill; when empty,
# every field a person may write.
class ImportSpec(Strict):
    key: tuple[Identifier, ...] = ()
    fields: tuple[Identifier, ...] = ()

    @model_validator(mode="before")
    @classmethod
    def _plain_yes(cls, data: Any) -> Any:
        return {} if data is True else data


# A record that meets `when` stands out in lists with `label` in `tone`: stock below its minimum,
# overdue, over budget. The first mark that holds is shown.
class Mark(Strict):
    when: str
    label: str = Field(min_length=1, max_length=40)
    tone: Tone


class Entity(Strict):
    model_config = ConfigDict(extra="forbid", frozen=True, populate_by_name=True)

    label: Label
    description: str = ""
    title: str
    parent: Identifier | None = None
    mentionable: bool = False
    locked_when: str | None = None
    marks: tuple[Mark, ...] = Field(default=(), max_length=3)
    fields: dict[Identifier, FieldSpec] = Field(min_length=1)
    rules: tuple[Rule, ...] = ()
    # code that checks and completes a record whenever it is written: `rules.<function>`
    on_save: SavePath | None = None
    importing: ImportSpec | None = Field(default=None, alias="import")


# What a search hit holds (ctx.web.search).
WebHit = Literal["title", "url", "snippet", "published"]


# A declared effect of an action: search the public web and keep each hit that is new as a
# record of `entity` (the module declares `web`). The searches are `search`, or the lines of the
# module's text setting `setting`; a hit whose `match` is stored already is left out.
class Watch(Strict):
    search: tuple[str, ...] = ()
    setting: Identifier | None = None
    news: bool = False
    recency: Literal["day", "week", "month", "year"] | None = None
    entity: Identifier
    fields: dict[WebHit, Identifier] = Field(min_length=1)
    match: WebHit = "url"

    @model_validator(mode="after")
    def _searches(self) -> Watch:
        if bool(self.search) == bool(self.setting):
            raise ValueError("a watch searches either `search` (texts) or `setting` (a setting)")
        if self.match not in self.fields:
            raise ValueError(f"`match: {self.match}` must be one of the hits kept under `fields`")
        return self


# Building blocks (ARCHITECTURE.md, "Building blocks"): behaviour a manifest declares with
# parameters instead of code.


# A mail about a record (an action's record, or the record of an event a listener hears). `to`
# names, each as text: a `person` or `email` field of the record, `<reference>.<field>` (a person
# or e-mail field of the record a reference points at), `owner`, `me` (who pressed the button, or
# whose step caused the event), `settings.<name>` (an e-mail setting of the module),
# `position:<name>` (everyone holding the position) or `everyone`. `{field}` in subject and text
# stands for the field's value as people read it; `files` attaches the record's files. An address
# outside the organization needs `mail: {outside: …}` on the module (docs/OUTSIDE.md).
class MailBlock(Strict):
    to: tuple[str, ...] = Field(min_length=1)
    subject: str = Field(min_length=1)
    text: str = Field(min_length=1)
    files: bool = False

    @field_validator("to", mode="before")
    @classmethod
    def _one_or_more(cls, value: Any) -> Any:
        return (value,) if isinstance(value, str) else value


# The lines of the source (`of`, a child entity of the source's entity) copied into a child
# entity of the new record (`into`): field of the new line -> field of the source line.
class Lines(Strict):
    of: EntityRef
    into: Identifier
    values: dict[Identifier, Identifier] = Field(min_length=1)


# A record of an own entity made from a record: field of the new record -> field of the source
# (`id` for the source itself). `once`: a unique reference of the new record to the source.
class CreateBlock(Strict):
    entity: Identifier
    values: dict[Identifier, Identifier] = Field(min_length=1)
    once: Identifier | None = None
    lines: tuple[Lines, ...] = ()


# A record action of the module, run on every record that matches `where` and is offered it now.
class Each(Strict):
    action: Identifier
    where: Where = {}


class Action(Strict):
    label: str
    entity: Identifier | None = None
    when: str | None = None
    params: dict[Identifier, FieldSpec] = {}
    confirm: str | None = None
    set: dict[Identifier, Scalar | None] = {}
    handler: HandlerPath | None = None
    emits: LocalEvent | None = None
    # only other modules and code call it (`ctx.call`, schedules): people get no button for it
    internal: bool = False
    each: Each | None = None
    create: CreateBlock | None = None
    mail: MailBlock | None = None
    # search the web and keep what is new as records (the module declares `web`)
    watch: Watch | None = None
    # work that takes minutes: the handler runs in the job process step by step, with progress
    # (`ctx.job`), and the person may close the page meanwhile; the blocks follow its end
    long: bool = False
    # „Genehmigen“ for Geschäftsführung; the others still see the record
    positions: Positions = ()
    # an internal action of the same record whose answer the dialog shows before this one runs:
    # its params filled in (`{"email": …, "subject": …}`) and the file it made (`"file"`, a PDF)
    preview: Identifier | None = None

    @model_validator(mode="after")
    def _does_something(self) -> Action:
        if not (self.set or self.handler or self.each or self.create or self.mail or self.watch):
            raise ValueError(
                "an action needs at least one of `set`, `each`, `create`, `mail`, `watch` or a "
                "`handler`"
            )
        if self.long and not self.handler:
            raise ValueError("`long: true` is for an action with a `handler`: the work it does")
        if (self.set or self.when or self.create or self.mail) and not self.entity:
            raise ValueError(
                "`set`, `when`, `create` and `mail` need `entity`: the record the action works on"
            )
        if self.each and self.entity:
            raise ValueError(
                "`each` belongs to an action without `entity`: it runs a record action on many "
                "records"
            )
        return self


# A reaction to an event: code (`handler`), or the building blocks `create` and `mail` on the
# event's record.
class Listener(Strict):
    event: FullEvent
    handler: HandlerPath | None = None
    create: CreateBlock | None = None
    mail: MailBlock | None = None

    @model_validator(mode="after")
    def _does_one_thing(self) -> Listener:
        if bool(self.handler) == bool(self.create or self.mail):
            raise ValueError("a listener has a `handler`, or `create` and `mail` without one")
        return self

    # what names it in the job process: the handler, or for blocks the event they react to
    @property
    def key(self) -> str:
        return self.handler or f"declared.{self.event}"


# `emits` lists what the module announces: an event's name, or `{name: offer.accepted, label:
# Angebot angenommen}` when the timeline should call the fact by a German name. `emits` always
# holds the names; the labels are kept beside them.
class Events(Strict):
    emits: tuple[LocalEvent, ...] = ()
    listens: tuple[Listener, ...] = ()
    labels: dict[LocalEvent, str] = {}

    @model_validator(mode="before")
    @classmethod
    def _labelled(cls, data: Any) -> Any:
        entries = data.get("emits") if isinstance(data, dict) else None
        if not isinstance(entries, list | tuple):
            return data
        named = [entry for entry in entries if isinstance(entry, dict)]
        if any(set(entry) != {"name", "label"} or not entry["label"] for entry in named):
            raise ValueError(
                "an entry of `emits` is an event's name or "
                "`{name: offer.accepted, label: Angebot angenommen}`"
            )
        labels = {entry["name"]: entry["label"] for entry in named}
        names = [entry["name"] if isinstance(entry, dict) else entry for entry in entries]
        return {**data, "emits": names, "labels": {**data.get("labels", {}), **labels}}


# The sentence a list shows when it has no records yet ("Noch keine Baustellen angelegt.").
Empty = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class Card(Strict):
    title: Identifier
    subtitle: Identifier | None = None
    value: Identifier | None = None
    # a photo field (`images: true`) shown on the card
    image: Identifier | None = None


class ListScreen(Strict):
    kind: Literal["list"]
    entity: Identifier
    title: str | None = None
    columns: tuple[Identifier, ...] = Field(min_length=1)
    search: tuple[Identifier, ...] = ()
    filters: tuple[Identifier, ...] = ()
    where: Where = {}
    sort: SortKey = "-created_at"
    empty: Empty | None = None
    # number fields summed under the list, over every record the filters hold (not only one page)
    totals: tuple[Identifier, ...] = ()
    # the records as cards in a grid instead of rows (a gallery: products, vehicles, people, rooms),
    # each with its photo when `card.image` names one; search, filters and sort as in a list
    card: Card | None = None
    # the rows under a heading per value of a choice, yes/no, reference or person, with its count
    group_by: Identifier | None = None
    # on a wide screen a record opens beside the list instead of in its place
    side: bool = False

    @model_validator(mode="after")
    def _rows_or_cards(self) -> ListScreen:
        if self.group_by and self.card:
            raise ValueError("`group_by` puts rows under headings; a list with `card` has no rows")
        return self


# A record screen's part: fields of the record, its children, one of the module's own components
# drawn with the record's id (a custom panel), or the photos attached to the record (a gallery
# with the camera).
class Section(Strict):
    title: str
    fields: tuple[Identifier, ...] = ()
    children: Identifier | None = None
    columns: tuple[Identifier, ...] = ()
    component: Component | None = None
    photos: bool = False
    # a yes/no field of the children: the children as a checklist, ticked where it holds
    check: Identifier | None = None

    @model_validator(mode="after")
    def _one_kind(self) -> Section:
        kinds = [bool(self.fields), bool(self.children), bool(self.component), self.photos]
        if kinds.count(True) != 1:
            raise ValueError(
                "a section shows either `fields`, `children`, a `component` or `photos: true`"
            )
        if self.children and not self.columns:
            raise ValueError("a `children` section needs `columns`")
        if self.check and not self.children:
            raise ValueError("`check` ticks children off: it belongs to a `children` section")
        return self


# The band at the top of a record: its title, a choice field as a coloured badge beside it, the
# key facts under it and, with `stages`, a choice's options as the steps the record goes through.
class Header(Strict):
    badge: Identifier | None = None
    fields: tuple[Identifier, ...] = Field(default=(), max_length=6)
    stages: Identifier | None = None

    @model_validator(mode="after")
    def _stages_beside_the_badge(self) -> Header:
        if self.stages and self.stages == self.badge:
            raise ValueError("`stages` shows the steps of another choice than the `badge`")
        return self


# The records of another entity that point at this one, as the record shows them: which columns
# (and under which title; without columns those of the entity's own list). `entity` is an own
# entity or `module.entity` of any module; `via` names the reference when it has several pointing
# here. `create` puts a button on the record that starts a new one of them for this record (a
# customer's next offer); `header` names them in the band over the record as links too (the order
# made from an offer, the invoices of an order). `when`, a condition on the record shown, offers a
# new one only while it holds (the return of an order that rented something), and leaves the tab out
# while it does not hold and nothing is there.
class Related(Strict):
    entity: EntityRef
    via: Identifier | None = None
    title: str | None = None
    columns: tuple[Identifier, ...] = ()
    create: bool = False
    header: bool = False
    when: str | None = None


# `others: false` shows only the `related` declared, no tab for the other entities pointing here
# (a record whose own component already draws them).
class RecordScreen(Strict):
    kind: Literal["record"]
    entity: Identifier
    sections: tuple[Section, ...] = Field(min_length=1)
    header: Header | None = None
    related: tuple[Related, ...] = ()
    others: bool = True


class BoardScreen(Strict):
    kind: Literal["board"]
    entity: Identifier
    title: str | None = None
    group_by: Identifier
    card: Card


Metric = Literal["count", "sum", "avg", "min", "max"]


def _field_when_needed(metric: Metric, field: str | None) -> None:
    if (metric == "count") == bool(field):
        raise ValueError("`count` takes no field; every other metric needs one")


class Tile(Strict):
    label: str
    entity: Identifier
    metric: Metric
    field: Identifier | None = None
    where: Where = {}
    # a target the figure is measured against (a turnover goal, a capacity): drawn as how far it got
    goal: PositiveFloat | None = None
    # how far it got: a bar under the figure (the default), or a ring with the share in its middle
    look: Literal["bar", "ring"] | None = None

    @model_validator(mode="after")
    def _consistent(self) -> Tile:
        _field_when_needed(self.metric, self.field)
        if self.look and self.goal is None:
            raise ValueError("`look` draws how far a tile got towards its `goal`: give it `goal`")
        return self


# A tile that says somebody has to act (`attention`) when its value is above zero.
class Hint(Tile):
    attention: bool = False


class DashboardList(Strict):
    title: str
    entity: Identifier
    where: Where = {}
    sort: SortKey = "-created_at"
    limit: int = Field(default=5, ge=1, le=20)
    columns: tuple[Identifier, ...] = Field(min_length=1)
    empty: Empty | None = None


# A combo's line: a second figure of the chart's records (those its `where` also keeps), on a
# scale of its own.
class ChartLine(Strict):
    label: str
    metric: Metric
    field: Identifier | None = None
    where: Where = {}

    @model_validator(mode="after")
    def _consistent(self) -> ChartLine:
        _field_when_needed(self.metric, self.field)
        return self


# kinds that show their `by` alone, never over a period or split
_GROUPED = ("donut", "funnel", "ranking", "histogram", "treemap")


# Bars or a line over an aggregate: one bar per value of `by` (a choice, a reference, a person)
# or per day, week, month or year of a date field. A `cashflow` sums money in and out per period
# with the balance they leave: in and out by the amount's sign, or by `income` and `expense`, the
# records each counts (a kind of entry: `{kind: income}`), whose amounts are then all positive.
# `split` breaks a chart over time down by a choice, reference or person: expenses per category
# and month, drawn as the largest groups in rows, each with its periods; with `stack` as columns
# of their parts (`true`) or side by side (`false`).
# `donut`: the parts of a whole by a choice, reference or person, as a ring with its largest
# parts; `funnel`: the stages of a choice in their order, how many reached each; `heatmap`: one
# cell per day of the last months by a date field, darker the more there was (when it is busy).
# `area`: a line over a filled area per period, its `split` groups stacked; `ranking`: lying bars
# from the largest down, `limit` of them; `combo`: columns per period with the `line` of a second
# figure on its own scale; `histogram`: how many records fall into each range of a number;
# `treemap`: the parts of a whole as rectangles.
class Chart(Strict):
    title: str
    entity: Identifier
    kind: Literal[
        "bar", "line", "cashflow", "donut", "funnel", "heatmap",
        "area", "ranking", "combo", "histogram", "treemap",
    ] = "bar"  # fmt: skip
    metric: Metric
    field: Identifier | None = None
    by: Identifier
    period: Period | None = None
    where: Where = {}
    income: Where = {}
    expense: Where = {}
    split: Identifier | None = None
    stack: bool | None = None
    limit: int | None = Field(default=None, ge=3, le=20)
    line: ChartLine | None = None

    @model_validator(mode="after")
    def _consistent(self) -> Chart:
        _field_when_needed(self.metric, self.field)
        kind = self.kind
        problems = [
            message
            for wrong, message in (
                (
                    kind != "cashflow" and (self.income or self.expense),
                    "`income` and `expense` belong to a cashflow",
                ),
                (
                    kind == "cashflow" and (self.metric != "sum" or not self.period),
                    "a cashflow sums an amount (`metric: sum`) per `period` of a date",
                ),
                (
                    bool(self.income) != bool(self.expense),
                    "a cashflow names both `income` and `expense`, or neither",
                ),
                (
                    self.split and (not self.period or kind not in ("bar", "line", "area")),
                    "`split` breaks down a bar, line or area chart over a `period`",
                ),
                (
                    kind in _GROUPED and (self.period or self.split),
                    f"a {kind} counts by a group, without `period` or `split`",
                ),
                (
                    kind == "heatmap" and (self.split or self.period not in (None, "day")),
                    "a heatmap counts per day: no `split`, `period` is `day` or left out",
                ),
                (
                    kind in ("area", "combo") and not self.period,
                    f"{'an' if kind == 'area' else 'a'} {kind} runs over the `period` of a date",
                ),
                (
                    self.stack is not None and not (self.split and kind in ("bar", "area")),
                    "`stack` stacks the groups of a bar or area chart's `split`",
                ),
                (
                    kind == "area" and self.stack is False,
                    "an area stacks its groups: leave `stack` out or set it `true`",
                ),
                (self.limit is not None and kind != "ranking", "`limit` is for a ranking"),
                (
                    (kind == "combo") != bool(self.line),
                    "a combo draws a `line` over its columns, and only a combo has one",
                ),
                (
                    kind == "histogram" and self.metric != "count",
                    "a histogram counts the records per range: `metric: count`",
                ),
                (
                    kind == "treemap" and self.metric not in ("count", "sum"),
                    "a treemap shows the parts of a whole: `metric: count` or `sum`",
                ),
            )
            if wrong
        ]
        if problems:
            raise ValueError("; ".join(problems))
        return self


# A part of a dashboard, drawn in the order the manifest lists them: its tiles in a row, then its
# charts, then its lists, under an optional title.
class DashboardSection(Strict):
    title: str | None = None
    tiles: tuple[Tile, ...] = ()
    charts: tuple[Chart, ...] = ()
    lists: tuple[DashboardList, ...] = ()

    @model_validator(mode="after")
    def _shows_something(self) -> DashboardSection:
        if not (self.tiles or self.charts or self.lists):
            raise ValueError("a section of a dashboard shows `tiles`, `charts` or `lists`")
        return self


# Tiles, charts and lists, or the same in `sections` when their order matters (a list above the
# charts, tiles between them). `create`: entities of the module whose „… anlegen“ stands at the top
# right, before `actions`: module-level actions drawn as buttons there („Jetzt suchen“), each for
# whoever may create or run it.
class DashboardScreen(Strict):
    kind: Literal["dashboard"]
    title: str | None = None
    tiles: tuple[Tile, ...] = ()
    charts: tuple[Chart, ...] = ()
    lists: tuple[DashboardList, ...] = ()
    sections: tuple[DashboardSection, ...] = ()
    create: tuple[Identifier, ...] = ()
    actions: tuple[Identifier, ...] = ()

    @model_validator(mode="after")
    def _one_way(self) -> DashboardScreen:
        if self.sections and (self.tiles or self.charts or self.lists):
            raise ValueError(
                "a dashboard lists its parts either in `sections` or as `tiles`, `charts` and "
                "`lists`, not both"
            )
        return self

    # every section in order; without `sections` the tiles, charts and lists as one
    @property
    def parts(self) -> tuple[DashboardSection, ...]:
        return self.sections or (
            DashboardSection.model_construct(
                title=None, tiles=self.tiles, charts=self.charts, lists=self.lists
            ),
        )


# Dated records on a calendar: a month of days, or with `group_by` one row per machine, person or
# choice and the days side by side (a plan). `view: week` draws the hours of a week, each record
# from its `start` (a datetime) to its `end`; `view: year` the twelve months of a year as rows, each
# record a bar over its days (fairs, holidays, seasons).
class CalendarScreen(Strict):
    kind: Literal["calendar"]
    entity: Identifier
    title: str | None = None
    start: Identifier
    end: Identifier | None = None
    group_by: Identifier | None = None
    color_by: Identifier | None = None
    where: Where = {}
    # people may subscribe to it in their calendar app, each by a link of their own
    feed: bool = False
    # each record a bar over the coming weeks and months (a project plan, a construction schedule),
    # in rows per `group_by` or one row per record
    timeline: bool = False
    view: Literal["month", "week", "year"] = "month"

    @model_validator(mode="after")
    def _view_alone(self) -> CalendarScreen:
        if self.view != "month" and (self.timeline or self.group_by):
            raise ValueError(
                f"a calendar with `view: {self.view}` has no `timeline` and no `group_by`"
            )
        return self


# Records that hang under each other through `parent`, a reference of the entity to itself (a
# bill of materials, cost centres, folders): those without one on top, each folding open to its own.
class TreeScreen(Strict):
    kind: Literal["tree"]
    entity: Identifier
    title: str | None = None
    parent: Identifier
    columns: tuple[Identifier, ...] = Field(min_length=1)
    where: Where = {}


# Records with a position (`lat`, `lng`: decimal fields) as pins on a street map, coloured by a
# choice's tones; a pin's card shows `label` (else the record's title) and up to three `fields`.
class MapScreen(Strict):
    kind: Literal["map"]
    entity: Identifier
    title: str | None = None
    lat: Identifier
    lng: Identifier
    label: Identifier | None = None
    color_by: Identifier | None = None
    fields: tuple[Identifier, ...] = Field(default=(), max_length=3)
    where: Where = {}


ColumnType = Literal["text", "int", "decimal", "money", "percent", "date", "bool"]


class TableColumn(Strict):
    key: Identifier
    label: str
    type: ColumnType = "text"


# A list widget's column: a table screen's column types and `color`, a swatch of a `#rrggbb`
# value (other text shows as written).
class WidgetColumn(TableColumn):
    type: ColumnType | Literal["color"] = "text"


# A part of the platform's Home, beside its map, that the module's own code fills: the signed-in
# route `GET /api/m/{module}{route}`, asked as the person who looks, so their rights apply.
# `list` answers `{"rows": [{<column key>: value, "path"?: place, "tones"?: {<column key>: tone}}],
# "more"?: n}`, `matrix` a table of short texts, `{"columns": [{"key", "label"}], "rows": [{"label",
# "path"?, "cells": [{"text", "tone"?, "hint"?, "path"?}]}], "more"?: n}`. At most `limit` rows
# show, the rest count to `more`; the title leads to `screen` (else the module), a row or cell to
# its `path`.
class Widget(Strict):
    key: Identifier
    title: str
    kind: Literal["list", "matrix"]
    route: RoutePath
    screen: Identifier | None = None
    columns: tuple[WidgetColumn, ...] = ()
    limit: int = Field(default=5, ge=1, le=10)

    @model_validator(mode="after")
    def _columns_of_a_list(self) -> Widget:
        if (self.kind == "list") != bool(self.columns):
            raise ValueError(
                "a `list` widget names its `columns`; a `matrix` takes them from its route"
            )
        return self


# What the platform's start page shows of the module: one figure and, optionally, one hint, both
# dashboard tiles computed alike, and widgets on Home beside the map.
class Start(Strict):
    figure: Tile | None = None
    hint: Hint | None = None
    widgets: tuple[Widget, ...] = Field(default=(), max_length=3)

    @model_validator(mode="after")
    def _something_shown(self) -> Start:
        if self.figure is None and (self.hint or not self.widgets):
            raise ValueError("`start` shows a `figure` (a `hint` only beside it) or `widgets`")
        return self


# `ranking`: lying bars from the largest down, each with its figure, for rows named by long words
# (customers, articles); one `y`.
class TableChart(Strict):
    kind: Literal["bar", "line", "ranking"] = "bar"
    x: Identifier
    y: tuple[Identifier, ...] = Field(min_length=1)

    @model_validator(mode="after")
    def _one_ranked(self) -> TableChart:
        if self.kind == "ranking" and len(self.y) > 1:
            raise ValueError("a ranking draws one figure per row: give `y` one column")
        return self


# Rows that module code works out: a signed-in route of the module answers `{"rows": [...]}`
# (each row a dict with the columns' keys), the shell draws them as a table and, with `chart`,
# as bars or a line above it.
class TableScreen(Strict):
    kind: Literal["table"]
    title: str
    route: RoutePath
    columns: tuple[TableColumn, ...] = Field(min_length=1)
    chart: TableChart | None = None


class GridValue(Strict):
    metric: Literal["count", "sum"]
    field: Identifier | None = None

    @model_validator(mode="after")
    def _field_when_needed(self) -> GridValue:
        if (self.metric == "count") == bool(self.field):
            raise ValueError("`count` takes no field; `sum` needs one")
        return self


# Records added up in a grid: one row per value of `rows` (a ref's records also while they have
# none, a choice's every option), one column per week or month of `date`, in each cell the
# `value` of the records there and, with `limit` (per week; a month counts the weeks that begin
# in it), how full it is in colour. `edit: true` lets people type a cell's value: it makes the
# record there, changes the only one, or deletes it when emptied.
class GridScreen(Strict):
    kind: Literal["grid"]
    entity: Identifier
    title: str | None = None
    rows: Identifier
    date: Identifier
    period: Literal["week", "month"] = "week"
    value: GridValue
    # a number, `settings.<name>`, or `<rows>.<field>` of the record a row stands for
    limit: Limit | PositiveInt | PositiveFloat | None = None
    edit: bool = False
    where: Where = {}


# A screen the module draws itself: `ui/<component>.tsx` (docs/SCREENS.md), built by the platform
# into the module's bundle of the package set.
class CustomScreen(Strict):
    kind: Literal["custom"]
    title: str
    component: Component


# `running`: each period's count or sum added to all before it (a balance), over a date group.
class PlaceMetric(Strict):
    op: Literal["count", "sum", "avg", "min", "max"] = "count"
    field: Identifier | None = None
    running: bool = False

    @model_validator(mode="after")
    def _field_when_needed(self) -> PlaceMetric:
        if (self.op == "count") == bool(self.field):
            raise ValueError("`count` takes no field; `sum`, `avg`, `min` and `max` need one")
        if self.running and self.op not in ("count", "sum"):
            raise ValueError("`running` adds up a `count` or a `sum`")
        return self


# The records a place shows: of `source`, these `fields` (a table's columns, a form's inputs),
# with a fixed `filter` in the data API's form and `sort`; with `metric` (and `group_by`) added up.
# Over the periods of a date a chart may also have a `line` (a second figure of the same records,
# a balance when `running`) and its columns `split` in two: by the amount's sign (`sign`: what came
# in, what went out) or by a choice of two options.
class PlaceData(Strict):
    source: Identifier
    fields: tuple[Identifier, ...] = ()
    filter: Where = {}
    sort: SortKey | None = None
    metric: PlaceMetric | None = None
    group_by: Identifier | None = None
    line: PlaceMetric | None = None
    split: Identifier | None = None

    @model_validator(mode="after")
    def _over_groups(self) -> PlaceData:
        running = any(metric and metric.running for metric in (self.metric, self.line))
        if running and not self.group_by:
            raise ValueError("a `running` metric runs over the periods of a date: give `group_by`")
        if (self.line or self.split) and not (self.metric and self.group_by):
            raise ValueError("`line` and `split` go with a `metric` and a `group_by` date")
        return self


# One part of a canvas page: a component of @inferdopt/ui (its id in shell/src/sdk/ui/catalog.json)
# with the props a person reads, wired to its records by the shell.
class Place(Strict):
    id: Identifier
    component: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9-]*$", max_length=48)]
    size: Literal["small", "large", "wide"]
    props: dict[str, Any] = {}
    data: PlaceData | None = None


# A page the workshop's agent puts together from the library's components (docs/SCREENS.md,
# "Canvas"): no page scrolls; a small place takes a third of the width, a large two thirds, a
# wide one all of it.
class CanvasScreen(Strict):
    kind: Literal["canvas"]
    title: str
    places: tuple[Place, ...] = ()


Screen = Annotated[
    ListScreen
    | RecordScreen
    | BoardScreen
    | DashboardScreen
    | CalendarScreen
    | TableScreen
    | GridScreen
    | TreeScreen
    | MapScreen
    | CustomScreen
    | CanvasScreen,
    Field(discriminator="kind"),
]


# `positions`: only they see the item in their navigation; the screen still opens for everyone,
# what it shows is the data rights' to say.
class NavItem(Strict):
    screen: Identifier
    label: str
    icon: Icon | None = None
    positions: Positions = ()


# A further entry of the same module in the sidebar, in a group of its own (the module's
# administration under „Verwaltung“), named `title` there, with its own screens; `positions`
# narrow the whole entry, an item's own narrow it further.
class NavEntry(Strict):
    group: str
    title: str
    items: tuple[NavItem, ...] = Field(min_length=1)
    positions: Positions = ()


class Navigation(Strict):
    # the area of the company the platform's sidebar lists the module under; none: „Weitere“
    group: str | None = None
    items: tuple[NavItem, ...] = Field(min_length=1)
    more: tuple[NavEntry, ...] = ()

    # every item of every entry, the main one first
    @property
    def entries(self) -> tuple[NavItem, ...]:
        return (*self.items, *(item for entry in self.more for item in entry.items))

    # Who finds each screen here: the positions, or None for everyone. An entry's positions narrow
    # its items, an item's own narrow them further; a screen listed twice is found by both.
    def seen_by(self) -> dict[str, frozenset[str] | None]:
        seen: dict[str, frozenset[str] | None] = {}
        listed = [((), self.items), *((entry.positions, entry.items) for entry in self.more)]
        for narrowing, items in listed:
            for item in items:
                who = held_by(narrowing, item.positions)
                if item.screen in seen:
                    before = seen[item.screen]
                    who = None if before is None or who is None else before | who
                seen[item.screen] = who
        return seen


# The positions that hold a button or an entry, None for everyone; both lists narrow.
def held_by(*narrowing: Positions) -> frozenset[str] | None:
    given = [frozenset(positions) for positions in narrowing if positions]
    return frozenset.intersection(*given) if given else None


# Seeing and changing records; adding (`create`) and deleting (`delete`) them follow `write` unless
# they are said: "only this position adds", "only who added it deletes" (`delete: own`).
class EntityRights(Strict):
    read: RowRule = "own"
    write: RowRule = "own"
    create: RowRule | None = None
    delete: RowRule | None = None
    hidden: tuple[Identifier, ...] = ()


class Rights(Strict):
    default: EntityRights = EntityRights()
    positions: dict[str, dict[Identifier, EntityRights]] = {}


# `operations` are the connector service's actions the module calls (`LEXWARE_LIST_VOUCHERS`);
# `write` lets `.write(...)` run the ones that change something in the outside system.
class ConnectorUse(Strict):
    operations: tuple[str, ...] = Field(min_length=1)
    access: Literal["read", "write"] = "read"
    purpose: Purpose
    # The module's entities that hold what the connector brings: only the people the organization
    # lets use the connector see them (and their children), docs/OUTSIDE.md "Who sees what".
    fills: tuple[Identifier, ...] = ()


# The public web through the research service (ctx.web): search, pages, public data, pictures.
class WebUse(Strict):
    purpose: Purpose


class OutsideMail(Strict):
    purpose: Purpose
    # `person`: mail to outside addresses leaves from the mailbox of the person who acts, which
    # they link once under „Verbindungen“; `platform`: from the platform's own address
    sender: Literal["platform", "person"] = "platform"


# Where photos were taken (the camera's GPS data): the platform keeps it beside the file and out
# of what anyone downloads; a module that shows photos on a plan or a map declares why it needs
# it, and gets it for the files of its records (`ctx.files.list`, the files of a record).
class PhotoUse(Strict):
    position: Purpose


# Mail to the organization's people needs no declaration; to addresses outside it, `outside`.
class MailUse(Strict):
    outside: OutsideMail | None = None


# How a column of a declared file writes dates: the name says the form, the value is how Python
# and Excel write it.
DATE_FORMATS: dict[str, tuple[str, str]] = {
    "DD.MM.YYYY": ("%d.%m.%Y", "DD.MM.YYYY"),
    "DD.MM.YY": ("%d.%m.%y", "DD.MM.YY"),
    "YYYY-MM-DD": ("%Y-%m-%d", "YYYY-MM-DD"),
    "DD/MM/YYYY": ("%d/%m/%Y", "DD/MM/YYYY"),
}


# One column of a declared file: a field of the row (a reference by its title, a choice by its
# label) or a fixed text, with its heading and how numbers and dates are written.
class LayoutColumn(Strict):
    header: str = ""
    field: Identifier | None = None
    value: str | None = None
    decimals: int | None = Field(default=None, ge=0, le=6)
    date: Literal["DD.MM.YYYY", "DD.MM.YY", "YYYY-MM-DD", "DD/MM/YYYY"] | None = None
    # in an Excel file: the column's width in characters
    width: int | None = Field(default=None, gt=0, le=200)

    @model_validator(mode="after")
    def _one_source(self) -> LayoutColumn:
        if (self.field is None) == (self.value is None):
            raise ValueError("a column shows either a `field` or a fixed `value`")
        return self


class CsvFormat(Strict):
    separator: Literal[";", ",", "\t", "|"] = ";"
    decimal: Literal[",", "."] = ","
    encoding: Literal["utf-8", "utf-8-sig", "cp1252"] = "utf-8-sig"


# A file in the exact layout another system or a customer's form wants (`exports:`): the rows of
# `entity` with these columns. With `by` (a reference or the parent link of `entity`) the file is
# made on the record it points at, for that record's rows: a sheet per site. `file` names the
# file, `cells` fill fixed cells of an Excel sheet above the table (which starts at row
# `start`); both may name `{field}` of that record and `{today}`.
class Layout(Strict):
    label: str
    entity: Identifier
    by: Identifier | None = None
    format: Literal["xlsx", "csv"] = "xlsx"
    file: str
    sheet: str | None = None
    start: int = Field(default=1, ge=1, le=1000)
    header: bool = True
    cells: dict[CellRef, str] = {}
    columns: tuple[LayoutColumn, ...] = Field(min_length=1)
    where: Where = {}
    sort: SortKey = "created_at"
    csv: CsvFormat = CsvFormat()

    @model_validator(mode="after")
    def _fits_the_format(self) -> Layout:
        if self.format == "csv" and (self.cells or self.sheet or self.start != 1):
            raise ValueError("`cells`, `sheet` and `start` are for Excel files (`format: xlsx`)")
        return self


# A weekly schedule's day, Monday first.
WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
Weekday = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
# A monthly schedule's day: a day of the month, or the first or last Monday to Friday in it.
MONTH_DAYS = ("first_workday", "last_workday")


# `every: hour` at the full hour; `day`, `weekdays` (Monday to Friday), `week` (on one weekday or a
# list of them) and `month` (on a day 1 to 28, `first_workday` or `last_workday`) at a time.
class Schedule(Strict):
    action: Identifier
    every: Literal["hour", "day", "weekdays", "week", "month"]
    at: ClockTime | None = None
    on: Weekday | tuple[Weekday, ...] | Literal["first_workday", "last_workday"] | int | None = None

    @model_validator(mode="after")
    def _fits(self) -> Schedule:
        hourly = self.every == "hour"
        problems = (
            (
                hourly and (self.at or self.on),
                "`every: hour` runs at the full hour and takes no `at` or `on`",
            ),
            (
                not hourly and not self.at,
                f'`every: {self.every}` needs `at`, the time of day, such as "06:00"',
            ),
            (
                self.on is not None and self.every in ("day", "weekdays"),
                f"`every: {self.every}` takes no `on`; `on` names the days of `every: week` or "
                "`every: month`",
            ),
            (
                self.every == "week" and not set(self.weekdays) <= set(WEEKDAYS),
                "`on` of `every: week` is a weekday (`mon` … `sun`) or a list of them",
            ),
            (
                self.every == "month"
                and self.on not in MONTH_DAYS
                and not (isinstance(self.on, int) and 1 <= self.on <= 28),
                "`every: month` needs `on`: a day from 1 to 28, `first_workday` or `last_workday` "
                "(Monday to Friday)",
            ),
        )
        for wrong, message in problems:
            if wrong:
                raise ValueError(message)
        return self

    # the weekdays of `every: week`, Monday when none is named
    @property
    def weekdays(self) -> tuple[str, ...]:
        if self.on is None:
            return (WEEKDAYS[0],)
        return self.on if isinstance(self.on, tuple) else (str(self.on),)

    def runs_on(self, day: date) -> bool:
        return EVERY[self.every].runs_on(self, day)

    # how a model is told when it runs: "Monday to Friday at 06:00"
    @property
    def told(self) -> str:
        on = ", ".join(self.weekdays) if self.every == "week" else self.on
        named = f"day {on}" if isinstance(on, int) else str(on).replace("_", " ")
        return EVERY[self.every].told.format(at=self.at, on=named)


# Monday to Friday of the month a day falls in.
def _workdays(day: date) -> list[date]:
    first = day.replace(day=1)
    following = (first + timedelta(days=32)).replace(day=1)
    days = (first + timedelta(days=n) for n in range((following - first).days))
    return [each for each in days if each.weekday() < 5]


# The day of its month a monthly schedule names by a word.
MONTH_DAY: dict[str, Callable[[date], date]] = {
    "first_workday": lambda day: _workdays(day)[0],
    "last_workday": lambda day: _workdays(day)[-1],
}


def _monthly(schedule: Schedule, day: date) -> bool:
    if schedule.on in MONTH_DAY:
        return day == MONTH_DAY[schedule.on](day)
    return day.day == schedule.on


class Every(NamedTuple):
    runs_on: Callable[[Schedule, date], bool]
    told: str


# Each `every` of a schedule: the days it runs on (an hourly one on every day), and how it is told.
EVERY: dict[str, Every] = {
    "hour": Every(lambda schedule, day: True, "every hour"),
    "day": Every(lambda schedule, day: True, "every day at {at}"),
    "weekdays": Every(lambda schedule, day: day.weekday() < 5, "Monday to Friday at {at}"),
    "week": Every(
        lambda schedule, day: WEEKDAYS[day.weekday()] in schedule.weekdays, "every {on} at {at}"
    ),
    "month": Every(_monthly, "every month on {on} at {at}"),
}


# Pictures the platform draws from a declared template (`images:`, `ctx.images.render`): a size in
# pixels, a background, and parts drawn in order. A colour is `#rrggbb` or `{name}`, a value the
# code gives when it renders; a text takes `{name}` too.
Colour = Annotated[str, StringConstraints(pattern=r"^(#[0-9a-fA-F]{6}|\{[a-z][a-z0-9_]*\})$")]
Pixels = Annotated[int, Field(ge=-4000, le=4000)]
Extent = Annotated[int, Field(gt=0, le=4000)]


class ImagePart(Strict):
    # what the part is: a box (`rect`, with `radius`), an ellipse, a line from (x, y) to (x2, y2),
    # a text in its box, or a picture (`image`: a file the code gives under that name)
    shape: Literal["rect", "ellipse", "line"] | None = None
    text: str | None = None
    image: Identifier | None = None
    x: Pixels = 0
    y: Pixels = 0
    width: Extent | None = None
    height: Extent | None = None
    x2: Pixels | None = None
    y2: Pixels | None = None
    color: Colour = "#000000"
    opacity: float = Field(default=1, ge=0, le=1)
    radius: int = Field(default=0, ge=0, le=2000)
    stroke: int = Field(default=0, ge=0, le=200)
    # a text: its size in pixels (made smaller down to `min_size` until it fits its box), bold,
    # where it stands in its box, at most `lines` lines, and a pill of `badge` colour behind it
    size: int = Field(default=32, gt=0, le=400)
    min_size: int | None = Field(default=None, gt=0, le=400)
    bold: bool = False
    align: Literal["left", "center", "right"] = "left"
    lines: int | None = Field(default=None, gt=0, le=40)
    badge: Colour | None = None
    # a picture: shown whole in its box (`contain`) or filling it (`cover`)
    fit: Literal["contain", "cover"] = "contain"

    @model_validator(mode="after")
    def _one_kind(self) -> ImagePart:
        kinds = [kind for kind in ("shape", "text", "image") if getattr(self, kind) is not None]
        if len(kinds) != 1:
            raise ValueError("a part of a picture is exactly one of `shape`, `text` or `image`")
        needs_box = self.image is not None or self.shape in ("rect", "ellipse")
        if needs_box and not (self.width and self.height):
            raise ValueError("a box, an ellipse and a picture need `width` and `height`")
        if self.shape == "line" and (self.x2 is None or self.y2 is None):
            raise ValueError("a line goes from `x`, `y` to `x2`, `y2`")
        if self.min_size and self.min_size > self.size:
            raise ValueError("`min_size` is the smallest a text may become; keep it under `size`")
        return self


class ImageTemplate(Strict):
    label: str
    width: Extent
    height: Extent
    background: Colour = "#ffffff"
    parts: tuple[ImagePart, ...] = Field(min_length=1)


SettingType = Literal[
    "text", "longtext", "int", "decimal", "money", "percent", "bool", "date", "choice",
    "email", "phone", "url", "file",
]  # fmt: skip


# what a document's template says about its preview: neither a field nor what the platform sets up
DOCUMENT_KEYS = frozenset({"texts", "print", "example"})


class SettingSpec(Strict):
    type: SettingType
    label: str
    help: str | None = None
    # of a `file` setting: the file that comes with the module (`templates/rechnung.docx`), used
    # and downloaded while the organization keeps no own file; `ctx.settings` stays None then
    default: Scalar | None = None
    options: tuple[Option, ...] = ()
    # of a `file` setting that is a document's Word template: the text settings the document
    # prints (`texts`), changed beside its preview, and the action that makes it for a record
    # (`print`), which makes the preview of the newest record that `example` finds and offers
    # the document for download
    texts: tuple[Identifier, ...] = ()
    print: Identifier | None = None
    example: Where = {}

    # the setting as a field, which reads and checks its value
    def as_field(self) -> FieldSpec:
        return FieldSpec(**self.model_dump(exclude={"default", *DOCUMENT_KEYS}))

    @model_validator(mode="after")
    def _consistent(self) -> SettingSpec:
        problems = [message for wrong, message in _choice_problems(self) if wrong]
        if (self.texts or self.print or self.example) and self.type != "file":
            problems.append("`texts` and `print` belong to a file setting, a document's template")
        if self.example and not self.print:
            problems.append("`example` picks the record `print` makes the preview of: add `print`")
        if problems:
            raise ValueError("; ".join(problems).replace("choice field", "choice setting"))
        return self


class Origin(Strict):
    catalog: Identifier
    version: Version


# Entities with field names, actions and events of one module: what it promises to the others, or
# what another module uses of it.
class Surface(Strict):
    entities: dict[Identifier, tuple[Identifier, ...]] = {}
    actions: tuple[Identifier, ...] = ()
    events: tuple[LocalEvent, ...] = ()


class Promises(Surface):
    # the promised fields marked `sensitivity`, named once more on purpose: `{customer: [email]}`
    sensitive: dict[Identifier, tuple[Identifier, ...]] = {}


class Manifest(Strict):
    module: Identifier
    title: str
    description: str
    version: Version
    icon: Icon | None = None
    accent: Accent | None = None
    origin: Origin | None = None
    provides: tuple[CapabilityName, ...] = ()
    requires: tuple[CapabilityName, ...] = ()
    promises: Promises = Promises()
    uses: dict[Identifier, Surface] = {}
    entities: dict[Identifier, Entity] = {}
    actions: dict[Identifier, Action] = {}
    events: Events = Events()
    screens: dict[Identifier, Screen] = {}
    navigation: Navigation | None = None
    start: Start | None = None
    rights: Rights = Rights()
    connectors: dict[Identifier, ConnectorUse] = {}
    web: WebUse | None = None
    mail: MailUse | None = None
    photos: PhotoUse | None = None
    schedules: tuple[Schedule, ...] = ()
    settings: dict[Identifier, SettingSpec] = {}
    exports: dict[Identifier, Layout] = {}
    images: dict[Identifier, ImageTemplate] = {}

    # The module's own components by where they are drawn: `screens.<id>` for a custom screen,
    # `screens.<id>.sections.<n>` for a panel on a record screen.
    @property
    def components(self) -> dict[str, Component]:
        found: dict[str, Component] = {}
        for name, screen in self.screens.items():
            if screen.kind == "custom":
                found[f"screens.{name}"] = screen.component
            for index, section in enumerate(screen.sections if screen.kind == "record" else ()):
                if section.component:
                    found[f"screens.{name}.sections.{index}"] = section.component
        return found

    # The manifest as a file writes it: keys by their written name (`import`, not `importing`).
    def written(self) -> dict[str, Any]:
        return self.model_dump(mode="json", by_alias=True, exclude_defaults=True)


class CapabilityEntity(Strict):
    fields: dict[Identifier, FieldType]


class CapabilityAction(Strict):
    entity: Identifier | None = None
    params: dict[Identifier, FieldType] = {}


class Capability(Strict):
    capability: CapabilityName
    module: Identifier
    description: str = ""
    entities: dict[Identifier, CapabilityEntity] = {}
    actions: dict[Identifier, CapabilityAction] = {}
    events: tuple[LocalEvent, ...] = ()


# The organization's own profile: settings of the scope `organization`, alike for all of them.
ORGANIZATION_SCOPE = "organization"
RESERVED_MODULE_NAMES = frozenset({ORGANIZATION_SCOPE, "platform"})
ORGANIZATION_SETTINGS: dict[str, SettingSpec] = {
    key: SettingSpec(type=kind, label=label)
    for key, kind, label in (
        ("name", "text", "Name der Firma"),
        ("street", "text", "Straße und Hausnummer"),
        ("zip", "text", "PLZ"),
        ("city", "text", "Ort"),
        ("country", "text", "Land"),
        ("email", "email", "E-Mail"),
        ("phone", "phone", "Telefon"),
        ("fax", "phone", "Fax"),
        ("website", "url", "Website"),
        ("seat", "text", "Sitz"),
        ("register", "text", "Handelsregister"),
        ("managing_directors", "text", "Geschäftsführer"),
        ("tax_number", "text", "Steuernummer"),
        ("vat_id", "text", "USt-IdNr."),
        ("bank_name", "text", "Bank"),
        ("iban", "text", "IBAN"),
        ("bic", "text", "BIC"),
        ("logo", "file", "Logo"),
    )
}
