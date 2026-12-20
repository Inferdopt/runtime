from __future__ import annotations

from uuid import uuid4

import psycopg
import pytest

from module_platform.database.pool import transaction
from module_platform.manifest.loading import ManifestError
from module_platform.rights.passes import PassClaims, sign_pass, verify_pass
from module_platform.settings import CONFIG_VARIABLE, PLATFORM_YAML, load_settings


def test_a_transaction_carries_the_pass_and_commits(org, passes, runtime_pool):
    admin = passes.admin()
    with transaction(runtime_pool, admin.token) as conn:
        row = conn.execute(
            "select auth.person()::text as me, current_setting('app.pass') as pass"
        ).fetchone()
        assert row == {"me": admin.id, "pass": admin.token}
        conn.execute("insert into platform.team (name) values ('Nord')")
    with transaction(runtime_pool, admin.token) as conn:
        assert conn.execute("select name from platform.team").fetchall() == [{"name": "Nord"}]
    with runtime_pool.connection() as conn:
        assert conn.execute("select current_setting('app.pass', true) as pass").fetchone() == {
            "pass": ""
        }


# PostgreSQL restarted, a proxy closed idle connections, the network broke for a moment: the
# connections a runtime holds are gone, and the next requests still find the database.
def test_a_connection_the_database_ended_is_never_handed_out(admin_dsn, org, passes, runtime_pool):
    admin = passes.admin()
    with transaction(runtime_pool, admin.token):
        pass
    with psycopg.connect(admin_dsn, autocommit=True) as server:
        ended = server.execute(
            "select count(pg_terminate_backend(pid)) from pg_stat_activity where datname = %s "
            "and usename = current_user is false and backend_type = 'client backend' "
            "and usename like '%%runtime'",
            (org.database,),
        ).fetchone()[0]
    assert ended >= 1
    for _ in range(runtime_pool.max_size + 1):
        with transaction(runtime_pool, admin.token) as conn:
            assert conn.execute("select auth.person()::text as me").fetchone() == {"me": admin.id}


def test_a_failed_transaction_changes_nothing(org, passes, runtime_pool):
    admin = passes.admin()
    with pytest.raises(RuntimeError, match="stop"), transaction(runtime_pool, admin.token) as conn:
        conn.execute("insert into platform.team (name) values ('Nord')")
        raise RuntimeError("stop")
    with transaction(runtime_pool, admin.token) as conn:
        assert conn.execute("select name from platform.team").fetchall() == []


def test_a_pass_round_trips():
    person, viewed = uuid4(), uuid4()
    token = sign_pass(
        "secret",
        org="acme",
        person=person,
        admin=True,
        session="s1",
        view_as=viewed,
        ttl_seconds=60,
    )
    claims = verify_pass("secret", token)
    assert isinstance(claims, PassClaims)
    assert (
        claims.org,
        claims.person,
        claims.admin,
        claims.system,
        claims.session,
        claims.view_as,
    ) == ("acme", str(person), True, False, "s1", str(viewed))
    assert verify_pass(
        "secret", sign_pass("secret", org="acme", system=True, ttl_seconds=60)
    ).system


@pytest.mark.parametrize(
    "token",
    [
        sign_pass("other", org="acme", admin=True, ttl_seconds=60),
        sign_pass("secret", org="acme", admin=True, ttl_seconds=-1),
        sign_pass("secret", org="acme", admin=True, ttl_seconds=60)[:-2] + "AA",
        "A" + sign_pass("secret", org="acme", admin=True, ttl_seconds=60),
        sign_pass("secret", org="acme", admin=True, ttl_seconds=60).split(".")[0],
        "",
        "not.a.pass",
    ],
    ids=[
        "other secret",
        "expired",
        "changed signature",
        "changed body",
        "unsigned",
        "empty",
        "text",
    ],
)
def test_a_pass_that_is_not_ours_or_too_old_is_no_pass(token):
    assert verify_pass("secret", token) is None


def test_only_an_admin_views_as_someone_else():
    with pytest.raises(ValueError, match="only an admin's pass"):
        sign_pass("secret", org="acme", person=uuid4(), view_as=uuid4(), ttl_seconds=60)


# The deployment's file is one for core's sections too: a runtime-side reader takes its own.
def test_of_the_deployment_s_file_the_runtime_s_settings_take_their_own_sections(
    tmp_path, monkeypatch
):
    over = tmp_path / "platform-config.yaml"
    over.write_text("kubernetes:\n  namespace: organizations\ndatabase:\n  lock_timeout_ms: 7\n")
    monkeypatch.setenv(CONFIG_VARIABLE, str(over))
    assert load_settings().database.lock_timeout_ms == 7
    mistaken = tmp_path / "mistaken.yaml"
    mistaken.write_text("database:\n  lock_timeout: 7\n")
    monkeypatch.setenv(CONFIG_VARIABLE, str(mistaken))
    with pytest.raises(ManifestError, match="`lock_timeout` is not a known key here"):
        load_settings()


def test_settings_come_from_platform_yaml_and_unknown_keys_are_refused(tmp_path):
    assert load_settings().database.lock_timeout_ms > 0
    path = tmp_path / "platform.yaml"
    path.write_text(PLATFORM_YAML.read_text().replace("  lock_timeout_ms:", "  lock_timeout:"))
    with pytest.raises(ManifestError) as raised:
        load_settings(path)
    assert [problem.partition(", at ")[2] for problem in raised.value.problems] == [
        "database: `lock_timeout_ms` is missing; add it.",
        "database.lock_timeout: `lock_timeout` is not a known key here; the known keys are: "
        "lock_timeout_ms, statement_retries, retry_wait_ms, pool_min_size, pool_max_size, "
        "pool_timeout_seconds, dump_command, restore_command, load_command, role_connections.",
    ]


# The organization's people table is the truth about who is an admin: a pass that is still
# valid counts as what the table says from the next statement on.
@pytest.mark.parametrize(
    ("change", "seen"),
    [
        ("select %s::uuid", {"admin": True, "signed_in": True}),
        (
            "update platform.person set admin = false where id = %s",
            {"admin": False, "signed_in": True},
        ),
        (
            "update platform.person set active = false where id = %s",
            {"admin": False, "signed_in": False},
        ),
        ("delete from platform.person where id = %s", {"admin": False, "signed_in": False}),
    ],
    ids=["admin", "made no admin", "switched off", "removed"],
)
def test_a_valid_pass_counts_as_what_the_organization_says_now(
    org, passes, runtime_pool, owner_conn, change, seen
):
    admin = passes.admin()
    owner_conn.execute(change, (admin.id,))
    with transaction(runtime_pool, admin.token) as conn:
        asked = "select auth.is_admin() as admin, auth.signed_in() as signed_in"
        assert conn.execute(asked).fetchone() == seen
