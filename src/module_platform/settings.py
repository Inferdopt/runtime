from __future__ import annotations

import logging
import os
from functools import cache
from pathlib import Path

from pydantic import Field, model_validator

from module_platform.manifest.loading import load_yaml
from module_platform.manifest.models import Strict

PLATFORM_YAML = Path(__file__).with_name("platform.yaml")
log = logging.getLogger(__name__)


class RoleConnections(Strict):
    owner: int = Field(gt=0)
    runtime: int = Field(gt=0)


class DatabaseSettings(Strict):
    lock_timeout_ms: int = Field(gt=0)
    statement_retries: int = Field(ge=0)
    retry_wait_ms: int = Field(ge=0)
    pool_min_size: int = Field(ge=0)
    pool_max_size: int = Field(gt=0)
    pool_timeout_seconds: float = Field(gt=0)
    dump_command: tuple[str, ...] = Field(min_length=1)
    restore_command: tuple[str, ...] = Field(min_length=1)
    load_command: tuple[str, ...] = Field(min_length=1)
    role_connections: RoleConnections

    # Two slots of two processes and the checks' runtime of two must fit within the runtime's limit.
    @model_validator(mode="after")
    def _pools_fit_the_runtime_s_limit(self) -> DatabaseSettings:
        if self.role_connections.runtime < 6 * self.pool_max_size:
            raise ValueError("role_connections.runtime must be at least 6 x pool_max_size")
        return self


class DataSettings(Strict):
    default_limit: int = Field(gt=0)
    max_limit: int = Field(gt=0)
    related_limit: int = Field(gt=0)
    search_words: int = Field(gt=0)
    max_groups: int = Field(gt=0)
    nested_filters: int = Field(gt=0)
    week_rows: int = Field(gt=0)
    max_periods: int = Field(gt=0)
    time_zone: str


class Compress(Strict):
    minimum_bytes: int = Field(ge=0)
    level: int = Field(ge=1, le=9)


class StandaloneSettings(Strict):
    pass_seconds: int = Field(gt=0)
    job_pass_hours: int = Field(gt=0)
    system_pass_days: int = Field(gt=0)
    session_hours: int = Field(gt=0)
    start_seconds: float = Field(gt=0)
    forward_seconds: float = Field(gt=0)
    stop_seconds: float = Field(gt=0)


class RuntimeSettings(Strict):
    statement_timeout_ms: int = Field(gt=0)
    request_timeout_ms: int = Field(gt=0)
    keepalive_seconds: int = Field(gt=0)
    max_body_bytes: int = Field(gt=0)
    batch_requests: int = Field(gt=0)
    compress: Compress
    fetch_seconds: float = Field(gt=0)
    fetch_retry_seconds: float = Field(gt=0)
    spec_poll_seconds: float = Field(gt=0)
    standalone: StandaloneSettings


class EventSettings(Strict):
    poll_seconds: float = Field(gt=0)
    retry_seconds: tuple[int, ...] = Field(min_length=1)
    statement_timeout_ms: int = Field(gt=0)
    handler_timeout_ms: int = Field(gt=0)
    jobs_listed: int = Field(gt=0)
    each_limit: int = Field(gt=0)


class MailSettings(Strict):
    outside: bool
    outside_also: tuple[str, ...]
    retry_seconds: tuple[float, ...] = Field(min_length=1)
    max_recipients: int = Field(gt=0)
    attachments_max_bytes: int = Field(gt=0)


class OutsideLimit(Strict):
    per_hour: int = Field(ge=0)
    per_day: int = Field(ge=0)


class OutsideLimits(Strict):
    web: OutsideLimit
    connector: OutsideLimit
    files: OutsideLimit
    mail: OutsideLimit
    mail_outside: OutsideLimit
    documents: OutsideLimit


class OutsideSettings(Strict):
    calls_per_step: int = Field(gt=0)
    request_seconds: float = Field(gt=0)
    limits: OutsideLimits
    search_results: int = Field(gt=0)
    page_chars: int = Field(gt=0)
    service_seconds: float = Field(gt=0)


# One answer of a model through the gateway (module_platform/gateway.py).
class GatewayCall(Strict):
    model: str
    max_output_tokens: int = Field(gt=0)
    temperature: float = Field(ge=0, le=2)
    request_seconds: float = Field(gt=0)
    request_retries: int = Field(ge=0)
    retry_wait_seconds: float = Field(ge=0)


# One picture of an image model (`ctx.images.generate`): the model the gateway knows it by, how long
# a request may take and how often it is tried again, the aspect ratios module code may ask for and
# the longest description.
class PictureCall(Strict):
    model: str
    request_seconds: float = Field(gt=0)
    request_retries: int = Field(ge=0)
    retry_wait_seconds: float = Field(ge=0)
    aspects: tuple[str, ...] = Field(min_length=1)
    prompt_max_chars: int = Field(gt=0)


class TokenPrices(Strict):
    input: float = Field(ge=0)
    output: float = Field(ge=0)


class ProposalSettings(GatewayCall):
    attempts: int = Field(gt=0)
    job_characters: int = Field(gt=0)


class RightsSettings(Strict):
    proposals: ProposalSettings


# One question of module code to the model (`ctx.ai.ask`).
class ResearchSettings(Strict):
    searches: int = Field(ge=0)
    reads: int = Field(ge=0)
    turns: int = Field(gt=0)
    page_chars: int = Field(gt=0)
    budget_usd: float = Field(gt=0)


class ModuleAISettings(GatewayCall):
    max_tokens_most: int = Field(gt=0)
    research: ResearchSettings
    attempts: int = Field(gt=0)
    max_input_chars: int = Field(gt=0)
    questions_per_step: int = Field(gt=0)
    call_budget_usd: float = Field(gt=0)
    month_budget_usd: float = Field(ge=0)
    pictures: PictureCall
    prices_usd_per_million_tokens: dict[str, TokenPrices]

    @model_validator(mode="after")
    def _module_model_has_a_price(self) -> ModuleAISettings:
        for model in (self.model, self.pictures.model):
            if model not in self.prices_usd_per_million_tokens:
                raise ValueError(f"no price for {model}; add it to prices_usd_per_million_tokens")
        return self

    # A call is priced by the model that answered (the gateway answers an alias with its
    # fallback when the model fails); one without a price counts as the dearest, never cheaper.
    def price(self, answered: str) -> TokenPrices:
        known = self.prices_usd_per_million_tokens
        if answered in known:
            return known[answered]
        log.error("no price for the model %s that answered; counted as the dearest", answered)
        return max(known.values(), key=lambda prices: (prices.output, prices.input))


class GraphSettings(Strict):
    passage_chars: int = Field(gt=0)
    passage_max_chars: int = Field(gt=0)
    mention_min_chars: int = Field(gt=0)
    mention_candidates: int = Field(gt=0)
    mention_passages: int = Field(gt=0)
    search_limit: int = Field(gt=0)
    search_max_limit: int = Field(gt=0)
    search_per_entity: int = Field(gt=0)
    search_words: int = Field(gt=0)
    word_similarity: float = Field(gt=0, le=1)
    snippet_words: int = Field(gt=0)
    neighbour_depth: int = Field(gt=0)
    path_depth: int = Field(gt=0)
    impact_depth: int = Field(gt=0)
    max_nodes: int = Field(gt=0)
    excerpt_chars: int = Field(gt=0)
    index_batch: int = Field(gt=0)
    index_children: int = Field(gt=0)
    tasks_per_round: int = Field(gt=0)


class PhotoSettings(Strict):
    max_pixels: int = Field(gt=0)
    quality: int = Field(gt=0, le=95)
    keep_original: bool
    thumbnail_pixels: int = Field(gt=0)


class FileSettings(Strict):
    max_bytes: int = Field(gt=0)
    kinds: dict[str, str] = Field(min_length=1)
    list_limit: int = Field(gt=0)
    photos: PhotoSettings
    zip_most: int = Field(gt=0)
    join_most: int = Field(gt=0)
    document_pixels: int = Field(gt=0)
    document_images_most: int = Field(gt=0)
    drawn_pixels: int = Field(gt=0)
    cache_bytes: int = Field(gt=0)
    cache_idle_seconds: float = Field(ge=0)


# A PDF read into a table by the model: at most this many pages.
class PdfReading(GatewayCall):
    max_pages: int = Field(gt=0)


class ImportSettings(Strict):
    shown_rows: int = Field(gt=0)
    checked_rows: int = Field(gt=0)
    rows_per_step: int = Field(gt=0)
    max_rows: int = Field(gt=0)
    refusals_kept: int = Field(gt=0)
    known_titles: int = Field(gt=0)
    pdf: PdfReading


class ExportSettings(Strict):
    max_rows: int = Field(gt=0)


class ExchangeSettings(Strict):
    imports: ImportSettings
    exports: ExportSettings


class ActivitySettings(Strict):
    timeline_limit: int = Field(gt=0)
    admin_limit: int = Field(gt=0)
    admin_max_limit: int = Field(gt=0)
    recent_limit: int = Field(gt=0)
    recent_scan: int = Field(gt=0)
    batch_max: int = Field(gt=0)
    client_max_age_hours: int = Field(gt=0)
    value_max_chars: int = Field(gt=0)
    result_slack_ms: int = Field(ge=0)


class CalendarSettings(Strict):
    feed_days_back: int = Field(ge=0)
    feed_events: int = Field(gt=0)
    feed_link_days: int = Field(gt=0)


class GridSettings(Strict):
    weeks: int = Field(gt=0)
    months: int = Field(gt=0)
    rows: int = Field(gt=0)


class Settings(Strict):
    database: DatabaseSettings
    data: DataSettings
    runtime: RuntimeSettings
    events: EventSettings
    mail: MailSettings
    rights: RightsSettings
    graph: GraphSettings
    files: FileSettings
    exchange: ExchangeSettings
    activity: ActivitySettings
    ai: ModuleAISettings
    outside: OutsideSettings
    calendar: CalendarSettings
    grid: GridSettings

    # The runtime waits for core's door longer than core waits for the services behind it.
    @model_validator(mode="after")
    def _door_waits_for_the_services(self) -> Settings:
        if self.outside.request_seconds <= self.outside.service_seconds:
            raise ValueError("outside.request_seconds must be above outside.service_seconds")
        return self


# What differs in one deployment (production's image paths, the cluster) is a file this variable
# names, merged over platform.yaml; the platform.yaml in the image stays as it is. The file is the
# deployment's one for core's sections too (core/settings.py): of it only these sections are read
# here, and a key nobody knows is refused where the whole file is read.
CONFIG_VARIABLE = "MODULE_PLATFORM_CONFIG"


def load_settings(path: Path = PLATFORM_YAML) -> Settings:
    return _loaded(path, os.environ.get(CONFIG_VARIABLE) or None)


@cache
def _loaded(path: Path, over: str | None) -> Settings:
    return load_yaml(path, Settings, *([Path(over)] if over else []), known_only=True)
