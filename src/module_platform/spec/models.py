from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AfterValidator, ConfigDict, Field
from pydantic.alias_generators import to_camel

from module_platform.manifest.models import IDENTIFIER, Strict

# One file describes an installation (spec/v1alpha1/README.md): the control plane writes `spec`,
# the runtime applies it and answers with `status`. These models are the schema; the JSON Schema
# beside the documentation is written from them (`schema`).
API_VERSION = "runtime.inferdopt.com/v1alpha1"
KIND = "Organization"
IDENTIFIED = f"^{IDENTIFIER}$"


def _zone(name: str) -> str:
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError(f"{name} is no IANA time zone") from None
    return name


Name = Annotated[str, Field(min_length=1)]
Module = Annotated[str, Field(pattern=IDENTIFIED)]
TimeZone = Annotated[str, AfterValidator(_zone)]


class Part(Strict):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class Metadata(Part):
    name: str = Field(pattern=IDENTIFIED, max_length=32)
    uid: Name
    generation: int = Field(ge=1)


class LaunchTokens(Part):
    issuer: Name
    public_key: Name


class SignIn(Part):
    launch_tokens: LaunchTokens | None = None


class App(Part):
    id: Name
    name: str
    released: bool
    modules: tuple[Module, ...] = ()
    uses: tuple[Module, ...] = ()


class Person(Part):
    id: UUID
    name: str
    email: str
    admin: bool = False
    active: bool = True
    team: bool = False
    manages: tuple[str, ...] = ()
    positions: tuple[str, ...] | None = None


class Positions(Part):
    aliases: dict[str, str] = Field(default_factory=dict)


class TokenPrices(Part):
    input: float = Field(ge=0)
    output: float = Field(ge=0)


class AI(Part):
    model: Name
    month_budget_usd: float = Field(ge=0)
    prices: dict[str, TokenPrices] = Field(default_factory=dict)


class Mail(Part):
    outside: bool = False


class Limit(Part):
    per_hour: int = Field(ge=0)
    per_day: int = Field(ge=0)


class Outside(Part):
    limits: dict[str, Limit] = Field(default_factory=dict)


class Wanted(Part):
    display_name: Name
    language: str = Field(pattern=r"^[a-z]{2}$")
    time_zone: TimeZone
    public_url: Name
    sign_in: SignIn = SignIn()
    apps: tuple[App, ...] = ()
    people: tuple[Person, ...] = ()
    positions: Positions = Positions()
    ai: AI
    mail: Mail = Mail()
    outside: Outside = Outside()


class Condition(Part):
    type: Literal["SpecApplied", "SchemaSynced", "ModulesLoaded", "Ready"]
    status: Literal["True", "False", "Unknown"]
    reason: str = ""
    last_transition_time: datetime


class ModuleState(Part):
    state: Literal["ok", "unavailable"]
    reason: str = ""


class Standing(Part):
    admins: tuple[UUID, ...] = ()
    inactive: tuple[UUID, ...] = ()


class Usage(Part):
    month: str = Field(pattern=r"^\d{4}-\d{2}$")
    ai_cost_usd: float = Field(ge=0)


class Reported(Part):
    observed_generation: int = Field(ge=0)
    conditions: tuple[Condition, ...] = ()
    modules: dict[Module, ModuleState] = Field(default_factory=dict)
    people: Standing = Standing()
    usage: Usage | None = None


class Document(Part):
    api_version: Literal["runtime.inferdopt.com/v1alpha1"] = API_VERSION
    kind: Literal["Organization"] = KIND
    metadata: Metadata
    spec: Wanted
    status: Reported | None = None


def schema() -> dict[str, Any]:
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": f"https://{API_VERSION}/organization.schema.json",
        **Document.model_json_schema(by_alias=True),
    }


# The document as it is written to a file or sent: the schema's names, nothing left at null.
def plain(document: Document) -> dict[str, Any]:
    return document.model_dump(mode="json", by_alias=True, exclude_none=True)
