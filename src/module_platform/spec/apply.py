from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from module_platform.database.bootstrap import bootstrap, upgrade
from module_platform.manifest.models import ORGANIZATION_SCOPE, Manifest
from module_platform.rights import vocabulary
from module_platform.spec.models import Document, Wanted, plain

# What the control plane says about an organization, written into its database as the owner: its
# people with their flags, the apps they manage and their positions, which app brought which
# module, and the settings that are not the organization's own to change. Core writes its word
# with these today; `spec` applies a whole spec with them.

# A person the platform shows without an address (its free plan hides others' addresses) still
# needs one of their own here: addresses are unique.
HIDDEN_ADDRESS = "{id}@people.inferdopt.invalid"
HELD = (
    "select p.name from platform.person_position h join platform.position p "
    "on p.id = h.position_id where h.person_id = %s order by p.name"
)
# (title when on, title when off, word when on, word when off)
_FLAGS = {
    "admin": ("{} ist jetzt Admin", "{} ist kein Admin mehr", "Admin", "kein Admin"),
    "active": (
        "{}: Zugang wieder eingeschaltet",
        "{}: Zugang abgeschaltet",
        "eingeschaltet",
        "abgeschaltet",
    ),
}
MANAGES = "{name} verwaltet jetzt „{app}“"
MANAGES_NO_MORE = "{name} verwaltet „{app}“ nicht mehr"
MANAGING = ("verwaltet", "verwaltet nicht")
PROFILE_NAME = "select value #>> '{}' from platform.setting where scope = %s and key = 'name'"

type Apps = Mapping[str, Mapping[str, list[str]]]


# Which app brought which module, for the database's rights (platform.module_app): whoever
# manages that app decides on the module's records.
def record_apps(owner: psycopg.Connection[Any], apps: Apps) -> None:
    brought = {module: app for app, parts in apps.items() for module in parts["modules"]}
    owner.execute("delete from platform.module_app where module <> all(%s)", (list(brought),))
    for module, app in brought.items():
        owner.execute(
            "insert into platform.module_app (module, app) values (%s, %s) "
            "on conflict (module) do update set app = excluded.app",
            (module, app),
        )


# Creates the person or refreshes name and address. A member the platform shows without an
# address (the free plan hides others' addresses: "Person 2") keeps what is known here; only a
# person new here gets the placeholder.
def person(owner: psycopg.Connection[Any], person: str, name: str, email: str) -> None:
    kept = "on conflict (id) do nothing"
    renewed = "on conflict (id) do update set name = excluded.name, email = excluded.email"
    owner.execute(
        "insert into platform.person (id, name, email) values (%s, %s, %s) "
        + (renewed if email else kept),
        (person, name or "?", email or HIDDEN_ADDRESS.format(id=person)),
    )


def flag(
    owner: psycopg.Connection[Any], by: str | None, person: str, flag: str, wanted: bool
) -> None:
    name, was = owner.execute(
        f"select name, {flag} from platform.person where id = %s", (person,)
    ).fetchone()
    if was == wanted:
        return
    owner.execute(f"update platform.person set {flag} = %s where id = %s", (wanted, person))
    switched_on, switched_off, on, off = _FLAGS[flag]
    title = (switched_on if wanted else switched_off).format(name)
    before, after = (off, on) if wanted else (on, off)
    log_right(owner, by, f"person.{flag}", person, name, title, before, after)


# The apps the person manages from now on; `apps` names each app for the rights log.
def manage(
    owner: psycopg.Connection[Any],
    by: str | None,
    person: str,
    wanted: Sequence[str],
    names: Mapping[str, str],
) -> None:
    (name,) = owner.execute("select name from platform.person where id = %s", (person,)).fetchone()
    held = {
        app
        for (app,) in owner.execute(
            "select app from platform.app_manager where person_id = %s", (person,)
        )
    }
    for app in sorted(held ^ set(wanted)):
        given = app in wanted
        owner.execute(
            "insert into platform.app_manager (app, person_id) values (%s, %s)"
            if given
            else "delete from platform.app_manager where app = %s and person_id = %s",
            (app, person),
        )
        named = names.get(app, app)
        title = (MANAGES if given else MANAGES_NO_MORE).format(name=name, app=named)
        before, after = MANAGING[::-1] if given else MANAGING
        log_right(owner, by, "person.manages", person, name, title, before, after)


def team(owner: psycopg.Connection[Any], person: str, team: bool) -> None:
    owner.execute(
        "update platform.person set team = %s where id = %s and team is distinct from %s",
        (team, person, team),
    )


def hold_known(
    owner: psycopg.Connection[Any], by: str | None, person: str, positions: Sequence[str]
) -> None:
    (name,) = owner.execute("select name from platform.person where id = %s", (person,)).fetchone()
    there = {n for (n,) in owner.execute("select name from platform.position")}
    before = [held for (held,) in owner.execute(HELD, (person,))]
    after = sorted(set(positions) & there)
    if after != before:
        hold(owner, by, person, name, before, after)


# The person holds exactly `positions` (names that exist) from now on, with the rights log's row
# for it; `by` is the person who decided, None for the existing platform.
def hold(
    owner: psycopg.Connection[Any],
    by: str | None,
    person: str,
    name: str,
    before: list[str],
    positions: list[str],
) -> None:
    owner.execute("delete from platform.person_position where person_id = %s", (person,))
    owner.execute(
        "insert into platform.person_position (person_id, position_id) "
        "select %s, id from platform.position where name = any(%s)",
        (person, positions),
    )
    said = (", ".join(before) or "keine", ", ".join(positions) or "keine")
    log_right(owner, by, "person.positions", person, name, f"{name}: Rollen geändert", *said)


# One row of the rights log in the shape the admin pages write (rights/admin.py).
def log_right(
    owner: psycopg.Connection[Any],
    by: str | None,
    what: str,
    person: str,
    name: str,
    title: str,
    before: str,
    after: str,
) -> None:
    details = {
        "kind": "rights",
        "what": what,
        "subject": {"kind": "person", "id": person, "name": name},
        "entity": None,
        "before": before,
        "after": after,
        "proposal": False,
    }
    owner.execute(
        "insert into platform.change_log (person_id, title, details) values (%s, %s, %s)",
        (by, title, Jsonb(details)),
    )


# A value that stands already is left as it is: it is written at every start, and a restored
# database compares row by row with its backup.
def write_choice(owner: psycopg.Connection[Any], chosen: Mapping[str, Any]) -> None:
    for key, value in chosen.items():
        owner.execute(
            "insert into platform.setting (scope, key, value) values ('platform', %s, %s) "
            "on conflict (scope, key) do update set value = excluded.value, updated_at = now() "
            "where platform.setting.value is distinct from excluded.value",
            (key, Jsonb(value)),
        )


def write_name(owner: psycopg.Connection[Any], name: str) -> None:
    owner.execute(
        "insert into platform.setting (scope, key, value) values (%s, 'name', to_jsonb(%s::text)) "
        "on conflict (scope, key) do update set value = excluded.value, updated_at = now()",
        (ORGANIZATION_SCOPE, name),
    )


APPLIED = "select document from auth.spec"
REMEMBERED = (
    "insert into auth.spec (document) values (%s) on conflict (only_row) "
    "do update set document = excluded.document, applied_at = now()"
)


# The whole spec, applied to the organization's database as its owner, for the modules the runtime
# is about to serve: the platform's own tables and the modules' schema in step with this code
# (aliases first, schema sync reads them), then people, apps and settings in one transaction.
# Applying the same spec again changes nothing. Returns what schema sync applied.
def spec(
    owner: psycopg.Connection[Any], document: Document, manifests: Mapping[str, Manifest]
) -> tuple[str, ...]:
    wanted = document.spec
    # whoever made the database named the role its runtime connects as (database/provision.py)
    (runtime_role,) = owner.execute("select auth.runtime_role()").fetchone()
    bootstrap(owner, runtime_role)
    vocabulary.remember(owner, wanted.positions.aliases)
    synced = upgrade(owner, runtime_role, manifests)
    with owner.transaction():
        found = owner.execute(APPLIED).fetchone()
        before = Document.model_validate(found[0]).spec if found else None
        record_apps(owner, {app.id: {"modules": list(app.modules)} for app in wanted.apps})
        _people(owner, wanted, before)
        write_choice(
            owner,
            {
                "model": wanted.ai.model,
                "month_budget_usd": wanted.ai.month_budget_usd,
                "mail_outside": wanted.mail.outside,
            },
        )
        _name(owner, wanted, before)
        owner.execute(REMEMBERED, (Jsonb(plain(document)),))
    return synced


# Flags and managed apps are the spec's word every time. Positions are also the admins' to change
# in the app, so a person's are taken over only when the spec says them anew.
def _people(owner: psycopg.Connection[Any], wanted: Wanted, before: Wanted | None) -> None:
    earlier = {each.id: each.positions for each in before.people} if before else {}
    names = {app.id: app.name for app in wanted.apps}
    for each in wanted.people:
        id = str(each.id)
        person(owner, id, each.name, each.email)
        flag(owner, None, id, "admin", each.admin)
        flag(owner, None, id, "active", each.active)
        manage(owner, None, id, each.manages, names)
        team(owner, id, each.team)
        if each.positions is not None and earlier.get(each.id) != each.positions:
            hold_known(owner, None, id, each.positions)


# The spec names the organization until an admin saves another name in its profile: a name that is
# still the one the last spec gave follows the spec, any other stands.
def _name(owner: psycopg.Connection[Any], wanted: Wanted, before: Wanted | None) -> None:
    stored = owner.execute(PROFILE_NAME, (ORGANIZATION_SCOPE,)).fetchone()
    name = stored[0].strip() if stored else ""
    given = before.display_name if before else ""
    if name != wanted.display_name and name in ("", given):
        write_name(owner, wanted.display_name)
