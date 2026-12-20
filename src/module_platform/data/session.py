from __future__ import annotations

from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from psycopg import Cursor
from psycopg.abc import Query

from module_platform.data.schema import EntityInfo, Schema
from module_platform.data.values import parse
from module_platform.database.pool import RuntimeConnection
from module_platform.manifest import expressions
from module_platform.manifest.models import ORGANIZATION_SCOPE, ORGANIZATION_SETTINGS, days_ahead
from module_platform.settings import DataSettings

# The platform setting by which the checks of a preview move its runtime's calendar (whole days).
CLOCK = "clock_days"


@dataclass(frozen=True)
class Step:
    type: str
    module: str
    entity: str | None = None
    record_id: str | None = None
    changes: Mapping[str, Mapping[str, Any]] | None = None
    duration_ms: int = 0
    attrs: Mapping[str, Any] = field(default_factory=dict)


Recorder = Callable[["Session", Step], None]
Saver = Callable[["Session", dict[str, Any], dict[str, Any] | None], Mapping[str, Any] | None]


# What every session of one runtime shares.
@dataclass(frozen=True)
class Setup:
    schema: Schema
    listeners: Mapping[str, Sequence[str]]
    tunables: DataSettings
    system_pass: str
    recorders: Sequence[Recorder] = ()
    # the folder uploaded files lie in (RuntimeConfig.files)
    files: Path | None = None
    # the modules' `on_save` code by entity (`leave.absence`): (session, record, before) -> values
    saving: Mapping[str, Saver] = field(default_factory=dict)
    # facts about the database that hold as long as the runtime runs
    known: dict[Any, Any] = field(default_factory=dict)
    # the runtime of the checks of a preview: its days run ahead by what the checks set
    movable_clock: bool = False

    @property
    def zone(self) -> ZoneInfo:
        return ZoneInfo(self.tunables.time_zone)


@dataclass
class Wire:
    conn: RuntimeConnection
    token: str | None


@dataclass(frozen=True)
class Access:
    read: bool
    create: bool
    hidden: frozenset[str]
    # every record of the entity is readable, not only some (`all`)
    whole: bool
    # some records may be changed, some deleted (which ones, the database says per row)
    write: bool = False
    delete: bool = False


_WHO = """
select p.id, p.name, p.email, c.*
from (select auth.person() as person, auth.is_admin() as admin, auth.is_system() as system,
             auth.signed_in() as signed_in, auth.claims() as claims) c
left join platform.person p on p.id = c.person and p.active
"""
_ACCESS = """
select e.entity,
       r.scopes <> '{}' as read,
       'all' = any(r.scopes) as whole,
       auth.scopes(e.entity, 'write') <> '{}' as write,
       auth.scopes(e.entity, 'create') <> '{}' as create,
       auth.scopes(e.entity, 'delete') <> '{}' as delete,
       (select coalesce(jsonb_agg(to_jsonb(held.hidden_fields)), '[]') from (
            select r.hidden_fields from platform.position_rule r
            join platform.person_position p using (position_id)
            where p.person_id = auth.person() and r.entity = e.entity and r.read <> 'none'
            union all
            select r.hidden_fields from platform.person_rule r
            where r.person_id = auth.person() and r.entity = e.entity and r.read <> 'none'
        ) held) as hidden
from unnest(%(entities)s::text[]) as e(entity)
-- the read rules once for both answers: `offset 0` keeps the planner from copying the call
cross join lateral (select auth.scopes(e.entity, 'read') as scopes offset 0) r
"""


# What the words a manifest writes stand for right now, with `today+7` and `today-1` for any
# number of days: a day for a date field, its first moment for a datetime field.
class Words(dict[tuple[str, str], Any]):
    def __init__(self, fixed: Mapping[tuple[str, str], Any], today: date, zone: ZoneInfo) -> None:
        super().__init__(fixed)
        self._today, self._zone = today, zone

    def _ahead(self, key: object) -> date | datetime | None:
        if not (isinstance(key, tuple) and len(key) == 2 and key[0] in ("date", "datetime")):
            return None
        days = days_ahead(key[1])
        if days is None:
            return None
        day = self._today + timedelta(days=days)
        return day if key[0] == "date" else datetime.combine(day, time(), self._zone)

    def __contains__(self, key: object) -> bool:
        return super().__contains__(key) or self._ahead(key) is not None

    def __getitem__(self, key: tuple[str, str]) -> Any:
        if super().__contains__(key):
            return super().__getitem__(key)
        ahead = self._ahead(key)
        if ahead is None:
            raise KeyError(key)
        return ahead

    def get(self, key: tuple[str, str], default: Any = None) -> Any:
        try:
            return self[key]
        except KeyError:
            return default


# One identity inside one transaction. Several sessions can share the transaction (a person and
# the system): each statement runs with the pass of the session that sends it.
class Session:
    def __init__(
        self,
        setup: Setup,
        wire: Wire,
        token: str,
        *,
        actor: str | None = None,
        viewer: str | None = None,
    ) -> None:
        self.setup, self._wire, self._token = setup, wire, token
        self._access: dict[str, Access] = {}
        self._system: Session | None = None
        self._among: tuple[frozenset[str], frozenset[str]] | None = None
        self._shut: frozenset[str] | None = None
        who = self.execute(_WHO).fetchone()
        claims = who["claims"] or {}
        # a pass for someone who was removed or switched off counts for nothing
        known = who["id"] is not None or who["person"] is None
        self.admin, self.system = who["admin"] and known, who["system"]
        self.signed_in = who["signed_in"] and known
        self.person: dict[str, Any] | None = None
        if who["id"]:
            self.person = {
                "id": str(who["id"]),
                "name": who["name"],
                "email": who["email"],
                "admin": self.admin,
            }
        # the admin looking through the asking person's eyes; the system they reach through module
        # code looks on with them
        looking = claims.get("person") if claims.get("view_as") else None
        self.viewer: str | None = viewer or looking
        self.client_session: str | None = claims.get("sid")
        self.actor = actor or (self.person["id"] if self.person else None)
        # a person's own request to run an action, with the actions its code calls: a second
        # click may follow their work that already runs (jobs/work.py `queue`)
        self.clicked = False
        self._ahead = timedelta(days=self._days_ahead()) if setup.movable_clock else timedelta()

    def _days_ahead(self) -> int:
        found = self.execute(
            "select value from platform.setting where scope = 'platform' and key = %s", (CLOCK,)
        ).fetchone()
        return int(found["value"]) if found else 0

    def execute(self, query: Query, values: Any = None) -> Cursor[dict[str, Any]]:
        self._show_pass()
        return self._wire.conn.execute(query, values)

    def _show_pass(self) -> None:
        if self._wire.token != self._token:
            self._wire.conn.execute("select set_config('app.pass', %s, true)", (self._token,))
            self._wire.token = self._token

    # What fails inside is undone, the transaction goes on. Undoing also takes back a pass that
    # was set inside, so afterwards the next statement sets its pass again.
    @contextmanager
    def savepoint(self) -> Iterator[None]:
        self._show_pass()
        try:
            with self._wire.conn.transaction():
                yield
        except BaseException:
            self._wire.token = None
            raise

    # A change tried and taken back: what happens inside is rolled back whatever happens.
    @contextmanager
    def trial(self) -> Iterator[None]:
        self._show_pass()
        try:
            with self._wire.conn.transaction(force_rollback=True):
                yield
        finally:
            self._wire.token = None

    # An admin looking through one person's eyes inside this transaction (15_auth.sql honours
    # `app.view_as` only for an admin's pass): it sees what that person sees and writes nothing.
    @contextmanager
    def seeing_as(self, person: str) -> Iterator[Session]:
        self.execute("select set_config('app.view_as', %s, true)", (person,))
        try:
            yield Session(self.setup, self._wire, self._token)
        finally:
            self.execute("select set_config('app.view_as', '', true)")

    # Another identity in this same transaction: the job process runs a person's long work with
    # the pass kept for it, beside its own system session.
    def joined(self, token: str, *, actor: str | None = None) -> Session:
        return Session(self.setup, self._wire, token, actor=actor)

    def as_system(self) -> Session:
        if self.system:
            return self
        if self._system is None:
            self._system = Session(
                self.setup, self._wire, self.setup.system_pass, actor=self.actor, viewer=self.viewer
            )
        return self._system

    def access(self, info: EntityInfo) -> Access:
        root = self.setup.schema.root(info)
        self.know_access([root])
        if info is root:
            return self._access[root.key]
        # a child is added, changed and deleted by whoever may change its parent
        held = self._access[root.key]
        return replace(held, hidden=frozenset(), create=held.write, delete=held.write)

    # What this person may do with these entities, asked in one statement: a page that names many
    # entities (meta) would otherwise wait for one round trip each.
    def know_access(self, infos: Iterable[EntityInfo]) -> None:
        roots = {root.key: root for root in map(self.setup.schema.root, infos)}
        unknown = [key for key in roots if key not in self._access]
        if not unknown:
            return
        for held in self.execute(_ACCESS, {"entities": unknown}):
            root = roots[held["entity"]]
            everything = self.admin or self.system or not held["hidden"]
            hidden = set() if everything else set.intersection(*map(set, held["hidden"]))
            # a formula over a hidden field would tell it
            hidden |= {
                name
                for name, spec in root.fields.items()
                if spec.formula
                and hidden & expressions.fields_used(expressions.parse(spec.formula))
            }
            self._access[root.key] = Access(
                held["read"],
                held["create"],
                frozenset(hidden),
                held["whole"],
                held["write"],
                held["delete"],
            )

    def record(self, step: Step) -> None:
        for recorder in self.setup.recorders:
            recorder(self, step)

    def now(self) -> datetime:
        return datetime.now(self.setup.zone) + self._ahead

    # What the words a manifest writes where a value belongs stand for right now: in a filter
    # (models.WHERE_KEYWORDS), in an action's `set` and as a default (models.VALUE_KEYWORDS).
    def words(self) -> Words:
        today = self.today()
        days = {
            "today": today,
            "week_start": today - timedelta(days=today.weekday()),
            "month_start": today.replace(day=1),
            "year_start": today.replace(month=1, day=1),
        }
        starts = {
            word: datetime.combine(day, time(), self.setup.zone) for word, day in days.items()
        }
        fixed = {
            **{("date", word): day for word, day in days.items()},
            **{("datetime", word): start for word, start in starts.items()},
            ("datetime", "now"): self.now().astimezone(UTC),
            ("person", "me"): self.actor,
        }
        return Words(fixed, today, self.setup.zone)

    def today(self) -> date:
        return self.now().date()

    # Whether the asking person is among those a button or navigation entry names (`positions`):
    # admins, the system, whoever manages the module's app, and who holds one of them or a
    # position such a name stands for (platform.position_alias). Read once per session.
    def among(self, module: str, positions: Sequence[str]) -> bool:
        if not positions or self.admin or self.system:
            return True
        if self._among is None:
            found = self.execute(
                "select auth.held_names() as names, auth.managed_modules() as modules"
            ).fetchone()
            self._among = frozenset(found["names"]), frozenset(found["modules"])
        names, managed_modules = self._among
        return module in managed_modules or any(name.casefold() in names for name in positions)

    # Whether the asking person opens a module: every one, unless the organization's admins closed
    # it to positions they do not hold (platform.module_closed). Read once per session.
    def opens(self, module: str) -> bool:
        if self._shut is None:
            shut = self.execute("select auth.shut_modules() as modules").fetchone()["modules"]
            self._shut = frozenset(shut)
        return module not in self._shut

    # A module's settings: what is stored for it over the defaults its manifest declares, typed
    # like field values.
    # A file setting's default is the module's own file, no value: without an upload it is None.
    def module_settings(self, module: str) -> dict[str, Any]:
        stored = self._stored_settings(module)
        return {
            name: parse(
                name,
                spec.as_field(),
                stored.get(name, None if spec.type == "file" else spec.default),
            )
            for name, spec in self.setup.schema.manifests[module].settings.items()
        }

    # The organization's own profile: every key, empty where nothing is stored.
    def organization(self) -> dict[str, str]:
        stored = self._stored_settings(ORGANIZATION_SCOPE)
        return {key: stored.get(key, "") for key in ORGANIZATION_SETTINGS}

    def _stored_settings(self, scope: str) -> dict[str, Any]:
        rows = self.execute("select key, value from platform.setting where scope = %s", (scope,))
        return {row["key"]: row["value"] for row in rows}
