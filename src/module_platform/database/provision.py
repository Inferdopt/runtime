from __future__ import annotations

import os
import re
import secrets
import shutil
import subprocess
import tempfile
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, replace
from pathlib import Path
from secrets import token_urlsafe
from typing import Any

import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from module_platform.database.bootstrap import bootstrap
from module_platform.environment import clean_environment
from module_platform.manifest.models import IDENTIFIER
from module_platform.settings import load_settings

_ROLE_OPTIONS = sql.SQL("login nosuperuser nocreatedb nocreaterole nobypassrls")
# Core is no superuser (docs/CORE.md, "Core's rights in PostgreSQL"): it holds each organization's
# roles. The owner it may become (SET) and acts as (INHERIT: clone, rename and drop its databases,
# dump them); the runtime it only acts as (INHERIT: end its connections when a database goes).
_MEMBERSHIP = {"owner": "set true, inherit true", "runtime": "set false, inherit true"}


# Roles whose organization this admin may remove: its own, never those of another core on the
# same server (a superuser administers every role).
ADMINISTERED = "pg_has_role(oid, 'usage with admin option')"


class ProvisionError(RuntimeError):
    pass


@dataclass(frozen=True)
class OrgDatabase:
    slug: str
    database: str
    owner_dsn: str
    runtime_dsn: str
    secret: str

    def at(self, database: str) -> OrgDatabase:
        return replace(
            self,
            database=database,
            owner_dsn=make_conninfo(self.owner_dsn, dbname=database),
            runtime_dsn=make_conninfo(self.runtime_dsn, dbname=database),
        )


def role_names(slug: str) -> tuple[str, str]:
    if not re.fullmatch(IDENTIFIER, slug) or len(slug) > 48:
        raise ProvisionError(
            f"`{slug}` cannot be an organization's slug: use lower-case letters, digits and `_`, "
            "starting with a letter, at most 48 characters."
        )
    return f"{slug}_owner", f"{slug}_runtime"


# A new organization: its roles and its database with the platform's own tables.
def provision(admin_dsn: str, slug: str) -> OrgDatabase:
    def bootstrapped(owner_conn: psycopg.Connection[Any], org: OrgDatabase) -> None:
        bootstrap(owner_conn, role_names(slug)[1])

    return _provisioned(admin_dsn, slug, bootstrapped)


# A new organization whose database is what a backup holds (pg_dump's custom format), owned by
# its own owner and granted to its own runtime. What the backup's roles were granted is left out;
# the platform's SQL and the modules' rights give the new runtime role the same when its slot
# starts (organizations.Organization.upgrade), but for the modules' schemas, granted here.
def provision_restored(admin_dsn: str, slug: str, archive: Path) -> OrgDatabase:
    def loaded(owner_conn: psycopg.Connection[Any], org: OrgDatabase) -> None:
        owner, runtime = role_names(slug)
        load(admin_dsn, archive, org.database, owner, acl=False)
        for (schema,) in owner_conn.execute(
            "select nspname from pg_namespace where nspname ~ '^m_'"
        ).fetchall():
            owner_conn.execute(
                sql.SQL("grant usage on schema {} to {}").format(
                    sql.Identifier(schema), sql.Identifier(runtime)
                )
            )

    return _provisioned(admin_dsn, slug, loaded)


def _provisioned(
    admin_dsn: str, slug: str, filled: Callable[[psycopg.Connection[Any], OrgDatabase], None]
) -> OrgDatabase:
    owner, runtime = role_names(slug)
    org, passwords = _addressed(admin_dsn, slug)
    database = org.database
    with psycopg.connect(admin_dsn, autocommit=True) as admin:
        taken = admin.execute(
            "select 1 from pg_roles where rolname = any(%s) union all "
            "select 1 from pg_database where datname = %s",
            (list(passwords), database),
        ).fetchone()
        if taken:
            raise ProvisionError(f"The organization `{slug}` already exists.")
        try:
            for role, password in passwords.items():
                admin.execute(
                    sql.SQL("create role {} {} password {}").format(
                        sql.Identifier(role), _ROLE_OPTIONS, sql.Literal(password)
                    )
                )
            roles_in_step(admin, slug)
            create_database(admin, database, owner=owner, runtime=runtime)
            with psycopg.connect(org.owner_dsn, autocommit=True) as owner_conn:
                filled(owner_conn, org)
                set_identity(owner_conn, slug, org.secret)
        except BaseException:
            drop(admin_dsn, slug)
            raise
    return org


# An organization's database as its two roles reach it, with passwords and a secret made now.
def _addressed(admin_dsn: str, slug: str) -> tuple[OrgDatabase, dict[str, str]]:
    passwords = {role: token_urlsafe(24) for role in role_names(slug)}
    database = f"org_{slug}"
    owner_dsn, runtime_dsn = (
        make_conninfo(admin_dsn, dbname=database, user=role, password=password)
        for role, password in passwords.items()
    )
    return OrgDatabase(slug, database, owner_dsn, runtime_dsn, token_urlsafe(32)), passwords


# The organization's database where an installation stands alone (runtime/standalone.py): made at
# the first start. At every later one its roles get new passwords and its passes a new secret, so
# nothing of them is kept outside the database. True when it was made now.
def at_home(admin_dsn: str, slug: str) -> tuple[OrgDatabase, bool]:
    if not database_exists(admin_dsn, f"org_{slug}"):
        return provision(admin_dsn, slug), True
    org, passwords = _addressed(admin_dsn, slug)
    with psycopg.connect(admin_dsn, autocommit=True) as admin:
        for role, password in passwords.items():
            admin.execute(
                sql.SQL("alter role {} password {}").format(
                    sql.Identifier(role), sql.Literal(password)
                )
            )
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner_conn:
        set_identity(owner_conn, slug, org.secret)
    return org, False


# A further database for the roles of `template`: a copy of its database (which must have no open
# connections) under its own slug and secret. Tests take their organizations this way.
def clone(admin_dsn: str, template: OrgDatabase, slug: str) -> OrgDatabase:
    role_names(slug)
    org = replace(template.at(f"org_{slug}"), slug=slug, secret=token_urlsafe(32))
    owner, runtime = (
        conninfo_to_dict(dsn)["user"] for dsn in (template.owner_dsn, template.runtime_dsn)
    )
    with psycopg.connect(admin_dsn, autocommit=True) as admin:
        create_database(
            admin, org.database, owner=owner, runtime=runtime, template=template.database
        )
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner_conn:
        set_identity(owner_conn, slug, org.secret)
    return org


# Module tests run code the model wrote, so they never see core's admin. Core makes them an
# organization of their own (`mt_<n>`) whose owner may also create databases (a copy per test)
# and nothing else, hands them only its owner's and runtime's addresses (TEST_VARIABLES), and
# drops it afterwards with every database that owner made. The owner copies from its `_home`
# database: PostgreSQL copies no database anyone is connected to. Core holds a lock of the run's
# number while it lasts; an organization whose lock nobody holds was left by a core that ended
# and goes at the next run, one cleanup at a time.
TEST_VARIABLES = ("MODULE_PLATFORM_TEST_OWNER", "MODULE_PLATFORM_TEST_RUNTIME")
CLEANUP_LOCK = 4_242_001
TEST_RUNS = 4_242_002
_TEST_ROLE = re.compile(r"^mt_([0-9]+)_owner$")


@contextmanager
def module_test_organization(admin_dsn: str) -> Iterator[OrgDatabase]:
    with psycopg.connect(admin_dsn, autocommit=True) as held:
        org = provision(admin_dsn, f"mt_{_claimed(held, admin_dsn)}")
        try:
            owner, runtime = role_names(org.slug)
            with psycopg.connect(admin_dsn, autocommit=True) as admin:
                admin.execute(sql.SQL("alter role {} createdb").format(sql.Identifier(owner)))
            with psycopg.connect(org.owner_dsn, autocommit=True) as owner_conn:
                create_database(owner_conn, f"{org.database}_home", owner=owner, runtime=runtime)
            yield org
        finally:
            drop(admin_dsn, org.slug)


def home_dsn(org: OrgDatabase) -> str:
    return make_conninfo(org.owner_dsn, dbname=f"{org.database}_home")


def addresses_for_tests(org: OrgDatabase) -> dict[str, str]:
    return dict(zip(TEST_VARIABLES, (org.owner_dsn, org.runtime_dsn), strict=True))


def handed_test_organization(environment: Mapping[str, str]) -> OrgDatabase | None:
    if TEST_VARIABLES[0] not in environment:
        return None
    owner_dsn, runtime_dsn = (environment[name] for name in TEST_VARIABLES)
    database = conninfo_to_dict(owner_dsn)["dbname"]
    return OrgDatabase(database.removeprefix("org_"), database, owner_dsn, runtime_dsn, "")


# A free number for a run, its lock taken, after dropping what runs that ended left behind.
def _claimed(held: psycopg.Connection[Any], admin_dsn: str) -> int:
    held.execute("select pg_advisory_lock(%s)", (CLEANUP_LOCK,))
    try:
        roles = held.execute(f"select rolname from pg_roles where {ADMINISTERED}").fetchall()
        numbers = [int(found[1]) for (name,) in roles if (found := _TEST_ROLE.match(name))]
        for number in numbers:
            if _lock(held, "pg_try_advisory_lock", number):
                drop(admin_dsn, f"mt_{number}")
                _lock(held, "pg_advisory_unlock", number)
        number = secrets.randbelow(2**31 - 1) + 1
        _lock(held, "pg_advisory_lock", number)
        return number
    finally:
        held.execute("select pg_advisory_unlock(%s)", (CLEANUP_LOCK,))


def _lock(held: psycopg.Connection[Any], function: str, number: int) -> Any:
    asked = sql.SQL("select {}(%s, %s)").format(sql.Identifier(function))
    return held.execute(asked, (TEST_RUNS, number)).fetchone()[0]


def create_database(
    admin: psycopg.Connection[Any],
    database: str,
    *,
    owner: str,
    runtime: str,
    template: str | None = None,
) -> None:
    name = sql.Identifier(database)
    admin.execute(
        sql.SQL("create database {} owner {} template {}").format(
            name, sql.Identifier(owner), sql.Identifier(template or "template0")
        )
    )
    admin.execute(sql.SQL("revoke all on database {} from public").format(name))
    admin.execute(
        sql.SQL("grant connect on database {} to {}").format(name, sql.Identifier(runtime))
    )


# Core's memberships in an organization's roles and the most connections each role may hold
# (database.role_connections), as this version of the code wants them: at provisioning and at
# every start of core, so a limit changed in platform.yaml reaches every organization.
def roles_in_step(admin: psycopg.Connection[Any], slug: str) -> None:
    limits = load_settings().database.role_connections
    for kind, role in zip(("owner", "runtime"), role_names(slug), strict=True):
        name = sql.Identifier(role)
        admin.execute(
            sql.SQL("grant {} to current_user with {}").format(name, sql.SQL(_MEMBERSHIP[kind]))
        )
        admin.execute(
            sql.SQL("alter role {} connection limit {}").format(
                name, sql.Literal(getattr(limits, kind))
            )
        )


# One organization at its limits beside core's own pool must fit into what the server keeps for
# everyone, or a busy organization could lock every other one out.
def connections_fit(admin: psycopg.Connection[Any], core_connections: int) -> None:
    server, reserved = admin.execute(
        "select current_setting('max_connections')::int, "
        "current_setting('superuser_reserved_connections')::int "
        "+ coalesce(current_setting('reserved_connections', true), '0')::int"
    ).fetchone()
    limits = load_settings().database.role_connections
    wanted = limits.owner + limits.runtime + core_connections
    if wanted > server - reserved:
        raise ProvisionError(
            f"One organization may hold {limits.owner + limits.runtime} connections "
            f"(database.role_connections) and core {core_connections} (core.connections), "
            f"{wanted} together, but the server takes only {server - reserved} "
            f"(max_connections {server} minus {reserved} reserved). Lower the limits in "
            "platform.yaml or raise max_connections."
        )


# Databases every role may connect to, the runtimes' too (PUBLIC's CONNECT, which PostgreSQL
# gives every new database): none should be left; `revoke connect on database … from public`.
def open_to_everyone(admin: psycopg.Connection[Any]) -> list[str]:
    found = admin.execute(
        "select datname from pg_database where datallowconn "
        "and has_database_privilege('public', datname, 'connect') order by datname"
    )
    return [name for (name,) in found]


def set_identity(owner_conn: psycopg.Connection[Any], slug: str, secret: str) -> None:
    owner_conn.execute(
        "insert into auth.secret (org, secret) values (%s, %s) "
        "on conflict (only_row) do update set org = excluded.org, secret = excluded.secret",
        (slug, secret),
    )


def drop(admin_dsn: str, slug: str) -> None:
    owner, runtime = role_names(slug)
    with psycopg.connect(admin_dsn, autocommit=True) as admin:
        owned = admin.execute(
            "select datname from pg_database d join pg_roles r on r.oid = d.datdba "
            "where r.rolname = %s",
            (owner,),
        ).fetchall()
        for (database,) in owned:
            _drop_database(admin, database)
        for role in (runtime, owner):
            admin.execute(sql.SQL("drop role if exists {}").format(sql.Identifier(role)))


def drop_database(admin_dsn: str, database: str) -> None:
    with psycopg.connect(admin_dsn, autocommit=True) as admin:
        _drop_database(admin, database)


# Gives a database another name; whoever is still connected to it is cut off first.
def rename_database(admin_dsn: str, database: str, new_name: str) -> None:
    with psycopg.connect(admin_dsn, autocommit=True) as admin:
        _cut_off(admin, database)
        admin.execute(
            sql.SQL("alter database {} rename to {}").format(
                sql.Identifier(database), sql.Identifier(new_name)
            )
        )
        admin.execute(
            sql.SQL("alter database {} allow_connections true").format(sql.Identifier(new_name))
        )


# Nobody connects any more, and every client connection of the organization's roles ends. Not
# `DROP DATABASE … WITH (FORCE)`: it ends PostgreSQL's own workers too, which core, being no
# superuser, may not, so it fails whenever autovacuum is at work on a freshly copied database. A
# plain drop or rename asks autovacuum to leave and waits for it.
def _cut_off(admin: psycopg.Connection[Any], database: str) -> None:
    admin.execute(
        sql.SQL("alter database {} allow_connections false").format(sql.Identifier(database))
    )
    admin.execute(
        "select pg_terminate_backend(pid) from pg_stat_activity where datname = %s "
        "and backend_type = 'client backend' and pid <> pg_backend_pid() "
        "and pg_has_role(usesysid, 'usage')",
        (database,),
    )


def database_exists(admin_dsn: str, database: str) -> bool:
    with psycopg.connect(admin_dsn, autocommit=True) as admin:
        return bool(
            admin.execute("select 1 from pg_database where datname = %s", (database,)).fetchone()
        )


def _drop_database(admin: psycopg.Connection[Any], database: str) -> None:
    if not admin.execute("select 1 from pg_database where datname = %s", (database,)).fetchone():
        return
    _cut_off(admin, database)
    admin.execute(sql.SQL("drop database {}").format(sql.Identifier(database)))


# pg_dump or psql (database.dump_command, .restore_command) on `database` as `dsn`'s role. The
# address and the password reach that one process through libpq's variables, never its command
# line (which every process on the machine can read) nor core's own environment.
def client(command: Sequence[str], dsn: str, database: str) -> tuple[list[str], dict[str, str]]:
    parts = conninfo_to_dict(dsn)
    told = {
        "PGHOST": parts.get("host"),
        "PGPORT": parts.get("port"),
        "PGPASSWORD": parts.get("password"),
    }
    return (
        [*command, f"--username={parts['user']}", f"--dbname={database}"],
        clean_environment() | {name: str(value) for name, value in told.items() if value},
    )


# A whole database into one file, pg_dump's custom format (what `load` reads back).
# `snapshot`: the moment an open transaction exported (pg_export_snapshot), not the dump's own.
def dump(admin_dsn: str, database: str, target: Path, snapshot: str | None = None) -> None:
    command, environment = client(load_settings().database.dump_command, admin_dsn, database)
    taken = [f"--snapshot={snapshot}"] if snapshot else []
    _ran([*command, "--format=custom", *taken], environment, f"Dumping `{database}`", stdout=target)


# A dump into an empty database, as `owner`: it owns everything restored. `acl`: with what the
# dump's roles were granted (the same roles), or without (another organization's roles).
def load(admin_dsn: str, archive: Path, database: str, owner: str, *, acl: bool) -> None:
    command, environment = client(load_settings().database.load_command, admin_dsn, database)
    options = ["--no-owner", f"--role={owner}", "--exit-on-error", "--single-transaction"]
    _ran([*command, *options, *([] if acl else ["--no-acl"])], environment,
         f"Loading `{archive.name}` into `{database}`", stdin=archive)  # fmt: skip


def _ran(
    command: list[str],
    environment: dict[str, str],
    what: str,
    *,
    stdin: Path | None = None,
    stdout: Path | None = None,
) -> None:
    with (
        stdin.open("rb") if stdin else open(os.devnull, "rb") as given,
        stdout.open("wb") if stdout else open(os.devnull, "wb") as taken,
    ):
        done = subprocess.run(
            command, env=environment, stdin=given, stdout=taken, stderr=subprocess.PIPE, check=False
        )
    if done.returncode:
        if stdout:
            stdout.unlink(missing_ok=True)
        raise ProvisionError(f"{what} failed: {done.stderr.decode(errors='replace').strip()}")


def copy(admin_dsn: str, source_slug: str, target_database: str) -> None:
    owner, runtime = role_names(source_slug)
    settings = load_settings().database
    with psycopg.connect(admin_dsn, autocommit=True) as admin:
        source = (f"org_{source_slug}",)
        if not admin.execute("select 1 from pg_database where datname = %s", source).fetchone():
            raise ProvisionError(f"The organization `{source_slug}` does not exist.")
        create_database(admin, target_database, owner=owner, runtime=runtime)
        # restored as the owner, which then owns everything, extensions included, as in the source
        as_owner = sql.SQL("set role {};\n").format(sql.Identifier(owner))
        preamble = as_owner.as_bytes(admin)
    restore_options = ("--quiet", "--no-psqlrc", "--set=ON_ERROR_STOP=1", "--single-transaction")
    dumping, dump_environment = client(settings.dump_command, admin_dsn, f"org_{source_slug}")
    restoring, restore_environment = client(settings.restore_command, admin_dsn, target_database)
    with tempfile.TemporaryFile() as complaints:
        dump = subprocess.Popen(
            dumping, env=dump_environment, stdout=subprocess.PIPE, stderr=complaints
        )
        restore = subprocess.Popen(
            [*restoring, *restore_options],
            env=restore_environment,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=complaints,
        )
        assert dump.stdout and restore.stdin
        try:
            restore.stdin.write(preamble)
            shutil.copyfileobj(dump.stdout, restore.stdin)
            restore.stdin.close()
        except BrokenPipeError:
            pass
        failed = dump.wait() != 0, restore.wait() != 0
        if any(failed):
            complaints.seek(0)
            drop_database(admin_dsn, target_database)
            raise ProvisionError(
                f"Copying `org_{source_slug}` to `{target_database}` failed: "
                + complaints.read().decode(errors="replace").strip()
            )
