from __future__ import annotations

import os
import threading
import time
from uuid import UUID

import psycopg
import pytest
from psycopg import errors, sql

from module_platform.database import bootstrap as bootstrap_module
from module_platform.database import provision as provision_module
from module_platform.database.bootstrap import bootstrap
from module_platform.database.pool import open_pool, transaction
from module_platform.database.provision import (
    OrgDatabase,
    ProvisionError,
    clone,
    copy,
    drop,
    drop_database,
    provision,
    role_names,
)
from module_platform.database.sync import sync
from module_platform.rights.guard import unprotected_tables
from module_platform.rights.passes import sign_pass
from module_platform.settings import load_settings

SLUG = f"p{os.getpid()}"


# A truly separate organization with its own roles, provisioned the way production does it.
@pytest.fixture(scope="module")
def separate(admin_dsn, fixture_manifests):
    org = provision(admin_dsn, SLUG)
    with psycopg.connect(org.owner_dsn, autocommit=True) as conn:
        sync(conn, fixture_manifests)
    yield org
    drop(admin_dsn, SLUG)


@pytest.fixture
def admin(admin_dsn):
    with psycopg.connect(admin_dsn, autocommit=True) as conn:
        yield conn


def test_an_organization_gets_its_database_roles_and_secret(separate, admin):
    assert (separate.slug, separate.database) == (SLUG, f"org_{SLUG}")
    roles = admin.execute(
        "select rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole "
        "from pg_roles where rolname = any(%s) order by 1",
        (list(role_names(SLUG)),),
    ).fetchall()
    assert roles == [
        (f"{SLUG}_owner", True, False, False, False, False),
        (f"{SLUG}_runtime", True, False, False, False, False),
    ]
    with psycopg.connect(separate.owner_dsn) as owner:
        foreign = owner.execute(
            "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace "
            "where n.nspname in ('platform', 'auth') or n.nspname ~ '^m_' "
            "having bool_and(c.relowner = current_user::regrole)"
        ).fetchone()
        assert foreign[0] > 20
        assert owner.execute("select org, secret from auth.secret").fetchall() == [
            (SLUG, separate.secret)
        ]
        assert unprotected_tables(owner) == []


def test_the_pass_of_one_organization_opens_only_that_organization(separate, org):
    token = sign_pass(separate.secret, org=SLUG, admin=True, ttl_seconds=60)
    with open_pool(separate.runtime_dsn) as pool, transaction(pool, token) as conn:
        assert conn.execute("select auth.is_admin() as admin").fetchone() == {"admin": True}
    with open_pool(org.runtime_dsn) as pool, transaction(pool, token) as conn:
        assert conn.execute("select auth.is_admin() as admin").fetchone() == {"admin": False}


def test_a_role_of_one_organization_cannot_enter_another(separate, org):
    stranger = psycopg.conninfo.make_conninfo(separate.runtime_dsn, dbname=org.database)
    with pytest.raises(psycopg.OperationalError, match="permission denied for database"):
        psycopg.connect(stranger)


@pytest.mark.parametrize(
    ("slug", "expected"),
    [
        (SLUG, "already exists"),
        ("Müller GmbH", "cannot be an organization's slug"),
        ("9lives", "cannot be"),
    ],
)
def test_provisioning_refuses_a_taken_or_unusable_slug(separate, admin_dsn, slug, expected):
    with pytest.raises(ProvisionError, match=expected):
        provision(admin_dsn, slug)


def test_a_failed_provisioning_leaves_nothing_behind(admin_dsn, admin, monkeypatch, tmp_path):
    (tmp_path / "10_broken.sql").write_text("create table broken (id int);\nselect nonsense;")
    monkeypatch.setattr(bootstrap_module, "SQL_DIRECTORY", tmp_path)
    with pytest.raises(errors.UndefinedColumn) as raised:
        provision(admin_dsn, f"{SLUG}_broken")
    assert raised.value.__notes__ == ["while applying 10_broken.sql"]
    left = admin.execute(
        "select 1 from pg_roles where rolname ~ %s union all select 1 from pg_database where "
        "datname ~ %s",
        (f"^{SLUG}_broken", f"{SLUG}_broken"),
    ).fetchall()
    assert left == []


def test_bootstrap_can_run_again_and_fills_in_the_role_names(separate, tmp_path, monkeypatch):
    with psycopg.connect(separate.owner_dsn, autocommit=True) as owner:
        before = owner.execute("select count(*) from pg_policy").fetchone()
        bootstrap(owner, role_names(SLUG)[1])
        assert owner.execute("select count(*) from pg_policy").fetchone() == before
        (tmp_path / "90_roles.sql").write_text(
            "create table public.roles as select '{owner}'::regrole::text as owner, "
            "'{runtime}'::regrole::text as runtime, '{}'::jsonb as untouched, '{other}' as other"
        )
        monkeypatch.setattr(bootstrap_module, "SQL_DIRECTORY", tmp_path)
        bootstrap(owner, role_names(SLUG)[1])
        assert owner.execute("select * from public.roles").fetchall() == [
            (f"{SLUG}_owner", f"{SLUG}_runtime", {}, "{other}")
        ]
        owner.execute("drop table public.roles")


# Row policies make the planner guess every list as expensive, and compiling a query costs more
# than a list of records takes (50 ms against 18 ms at 10,000 offers): an organization's database
# never compiles one.
def test_an_organization_s_database_compiles_no_query(separate):
    with psycopg.connect(separate.runtime_dsn) as runtime:
        assert runtime.execute("show jit").fetchone() == ("off",)


# Core brings a live database up at its start and before every publish, while people use it: a
# database in step with the code is left alone, without one lock a reader would wait behind.
def test_bootstrap_of_a_database_in_step_waits_for_no_reader(separate):
    runtime = role_names(SLUG)[1]
    with (
        psycopg.connect(separate.owner_dsn, autocommit=True) as owner,
        psycopg.connect(separate.owner_dsn) as reader,
    ):
        bootstrap(owner, runtime)
        reader.execute("select from platform.person")
        owner.execute("set lock_timeout = '2s'")
        started = time.monotonic()
        bootstrap(owner, runtime)
        assert time.monotonic() - started < 1
        reader.rollback()


# A newer version of the platform's SQL takes the tables it changes for a moment; a request that
# holds one of them and then wants another one it took is a deadlock, which costs a try, not the
# publish.
def test_bootstrap_tries_again_after_a_deadlock_with_a_reader(separate, tmp_path, monkeypatch):
    (tmp_path / "90_both.sql").write_text(
        "alter table platform.person enable row level security;\n"
        "alter table platform.team enable row level security;\n"
    )
    monkeypatch.setattr(bootstrap_module, "SQL_DIRECTORY", tmp_path)
    with (
        psycopg.connect(separate.owner_dsn, autocommit=True) as owner,
        psycopg.connect(separate.owner_dsn) as reader,
    ):
        reader.execute("select from platform.team")

        def wants_the_other_table() -> None:
            time.sleep(0.3)
            reader.execute("select from platform.person")
            reader.commit()

        thread = threading.Thread(target=wants_the_other_table)
        thread.start()
        bootstrap(owner, role_names(SLUG)[1])
        thread.join()


def test_a_copy_is_taken_while_the_database_is_in_use(separate, admin_dsn, admin):
    token = sign_pass(separate.secret, org=SLUG, admin=True, ttl_seconds=60)
    draft: OrgDatabase = separate.at(f"org_{SLUG}_draft")
    with open_pool(separate.runtime_dsn) as live:
        with transaction(live, token) as conn:
            customer = conn.execute(
                "insert into m_customers.customer (name) values ('Müller GmbH') returning id"
            ).fetchone()["id"]
            conn.execute(
                "insert into m_customers.contact (customer, name) values (%s, 'Eva')", (customer,)
            )
        with transaction(live, token):
            copy(admin_dsn, SLUG, draft.database)
        with pytest.raises(errors.DuplicateDatabase):
            copy(admin_dsn, SLUG, draft.database)
        with open_pool(draft.runtime_dsn) as pool, transaction(pool, token) as conn:
            copied = conn.execute(
                "select id, name, contact_count from m_customers.customer"
            ).fetchall()
            assert copied == [{"id": customer, "name": "Müller GmbH", "contact_count": 1}]
            conn.execute(
                "insert into m_customers.contact (customer, name) values (%s, 'Jan')", (customer,)
            )
            assert conn.execute("select contact_count from m_customers.customer").fetchone() == {
                "contact_count": 2
            }
        with transaction(live, token) as conn:
            assert conn.execute("select contact_count from m_customers.customer").fetchone() == {
                "contact_count": 1
            }
    with psycopg.connect(draft.owner_dsn) as owner:
        assert unprotected_tables(owner) == []
        owners = owner.execute(
            "select distinct pg_get_userbyid(c.relowner) from pg_class c "
            "join pg_namespace n on n.oid = c.relnamespace where n.nspname !~ "
            "'^(pg_|information_schema)' "
            "union select pg_get_userbyid(extowner) from pg_extension where extname <> 'plpgsql'"
        ).fetchall()
        assert owners == [(f"{SLUG}_owner",)]
    assert admin.execute(
        "select has_database_privilege('public', %s, 'connect')", (draft.database,)
    ).fetchone() == (False,)
    drop_database(admin_dsn, draft.database)
    assert (
        admin.execute("select 1 from pg_database where datname = %s", (draft.database,)).fetchone()
        is None
    )


def test_a_failed_copy_names_the_reason_and_leaves_nothing(admin_dsn, admin, separate, monkeypatch):
    with pytest.raises(ProvisionError, match="The organization `nowhere` does not exist"):
        copy(admin_dsn, "nowhere", "org_nowhere_draft")
    database = load_settings().database.model_copy(
        update={"dump_command": ("sh", "-c", "echo the dump broke >&2; exit 1")}
    )
    settings = load_settings().model_copy(update={"database": database})
    monkeypatch.setattr(provision_module, "load_settings", lambda: settings)
    target = f"org_{SLUG}_broken"
    with pytest.raises(
        ProvisionError, match=f"Copying `org_{SLUG}` to `{target}` failed: the dump broke"
    ):
        copy(admin_dsn, SLUG, target)
    assert (
        admin.execute("select 1 from pg_database where datname = %s", (target,)).fetchone() is None
    )


@pytest.mark.parametrize(
    ("sabotage", "as_admin", "expected"),
    [
        (
            "alter table m_offers.offer disable row level security",
            False,
            "m_offers.offer: row security is not enabled",
        ),
        (
            "drop policy can_delete on m_offers.offer_line",
            False,
            "m_offers.offer_line: no policy for delete",
        ),
        (
            "create table m_offers.extra (id int)",
            False,
            "m_offers.extra: row security is not enabled",
        ),
        ("alter role {runtime} bypassrls", True, "role {runtime}: may bypass row security"),
        ("alter role {runtime} superuser", True, "role {runtime}: is a superuser"),
        ("grant {owner} to {runtime}", True, "role {runtime}: is a member of another role"),
        (
            "grant create on schema m_offers to {runtime}",
            False,
            "role {runtime}: may create objects in a schema",
        ),
        (
            "grant create on database {database} to {runtime}",
            False,
            "role {runtime}: may create schemas",
        ),
        ("alter table m_offers.offer_line owner to {runtime}", True, "role {runtime}: owns tables"),
    ],
)
def test_the_guard_names_what_is_unprotected(separate, superuser_dsn, sabotage, as_admin, expected):
    names = dict(
        zip(("owner", "runtime"), role_names(SLUG), strict=True), database=separate.database
    )
    statement = sql.SQL(sabotage).format(
        **{key: sql.Identifier(name) for key, name in names.items()}
    )
    dsn = psycopg.conninfo.make_conninfo(superuser_dsn, dbname=separate.database)
    with psycopg.connect(dsn if as_admin else separate.owner_dsn) as conn:
        conn.execute(statement)
        assert expected.format(**names) in unprotected_tables(conn)
        conn.rollback()
        assert unprotected_tables(conn) == []


def test_a_clone_is_its_own_organization_on_the_roles_of_its_template(admin_dsn, org, synced_org):
    assert org.slug != synced_org.slug and org.secret != synced_org.secret
    users = {psycopg.conninfo.conninfo_to_dict(o.runtime_dsn)["user"] for o in (org, synced_org)}
    assert len(users) == 1
    with psycopg.connect(org.owner_dsn) as owner:
        assert owner.execute("select org, secret from auth.secret").fetchall() == [
            (org.slug, org.secret)
        ]
    with pytest.raises(ProvisionError, match="cannot be an organization's slug"):
        clone(admin_dsn, org, "Kein Slug")


def test_dropping_an_organization_removes_its_databases_and_roles(admin_dsn, admin):
    slug = f"{SLUG}_gone"
    org = provision(admin_dsn, slug)
    copy(admin_dsn, slug, f"{org.database}_draft")
    with psycopg.connect(org.runtime_dsn):
        drop(admin_dsn, slug)
    left = admin.execute(
        "select 1 from pg_roles where rolname ~ %s union all select 1 from pg_database where "
        "datname ~ %s",
        (f"^{slug}_", f"^org_{slug}"),
    ).fetchall()
    assert left == []
    drop(admin_dsn, slug)


def test_the_claims_the_database_reads_are_the_ones_that_were_signed(org, passes, runtime_pool):
    person = passes.person("Anna")
    token = passes.sign(person=person.id, session="s1")
    with transaction(runtime_pool, token) as conn:
        claims = conn.execute("select auth.claims() as claims, auth.person() as person").fetchone()
    assert claims["person"] == UUID(person.id)
    assert {
        key: claims["claims"][key] for key in ("org", "person", "admin", "sys", "sid", "view_as")
    } == {
        "org": org.slug,
        "person": person.id,
        "admin": False,
        "sys": False,
        "sid": "s1",
        "view_as": None,
    }


# Core is no superuser: it holds each organization's roles. It may become the owner and acts as
# it and as the runtime (to drop, rename and copy their databases and end their connections);
# each role may hold at most database.role_connections.
def test_core_holds_the_organization_s_roles_without_being_a_superuser(separate, admin):
    owner, runtime = role_names(SLUG)
    held = admin.execute(
        "select r.rolname, m.set_option, m.inherit_option, r.rolconnlimit from pg_auth_members m "
        "join pg_roles r on r.oid = m.roleid where m.member = current_user::regrole "
        "and r.rolname = any(%s) and m.grantor = current_user::regrole order by 1",
        ([owner, runtime],),
    ).fetchall()
    limits = load_settings().database.role_connections
    assert held == [(owner, True, True, limits.owner), (runtime, False, True, limits.runtime)]


@pytest.mark.parametrize(
    ("runtime", "refused"), [(60, None), (1000, "One organization may hold 1010 connections")]
)
def test_core_refuses_to_start_when_one_organization_could_take_the_server(
    admin, monkeypatch, runtime, refused
):
    settings = load_settings()
    database = settings.database.model_copy(
        update={"role_connections": settings.database.role_connections.model_copy(
            update={"runtime": runtime}
        )}
    )  # fmt: skip
    changed = settings.model_copy(update={"database": database})
    monkeypatch.setattr(provision_module, "load_settings", lambda: changed)
    if refused is None:
        provision_module.connections_fit(admin, 10)
        return
    with pytest.raises(ProvisionError, match=refused):
        provision_module.connections_fit(admin, 10)


# `module-platform doctor` names every database a runtime role could enter.
def test_a_database_open_to_every_role_is_named_until_it_is_closed(admin_dsn, admin):
    database = f"{SLUG}_doors"
    admin.execute(sql.SQL("create database {}").format(sql.Identifier(database)))
    try:
        assert database in provision_module.open_to_everyone(admin)
        admin.execute(
            sql.SQL("revoke connect on database {} from public").format(sql.Identifier(database))
        )
        assert database not in provision_module.open_to_everyone(admin)
    finally:
        admin.execute(sql.SQL("drop database {}").format(sql.Identifier(database)))


# pg_dump and psql get the address and password in libpq's variables, never on their command line.
def test_dump_and_restore_never_carry_the_password_on_their_command_line():
    command, environment = provision_module.client(
        ("pg_dump",), "postgresql://core:geheim@db.internal:5432/postgres", "org_acme"
    )
    assert command == ["pg_dump", "--username=core", "--dbname=org_acme"]
    assert {name: environment[name] for name in ("PGHOST", "PGPORT", "PGPASSWORD")} == {
        "PGHOST": "db.internal",
        "PGPORT": "5432",
        "PGPASSWORD": "geheim",
    }
    assert set(environment) <= {"PGHOST", "PGPORT", "PGPASSWORD", "PATH", "HOME", "LANG",
                                "LC_ALL", "TZ", "TMPDIR"}  # fmt: skip
