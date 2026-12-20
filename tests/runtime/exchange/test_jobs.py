from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

import pytest

from module_platform.database.bootstrap import SQL_DIRECTORY, _with_roles
from module_platform.jobs import work as jobs


@pytest.fixture
def site(ask, lead):
    made = ask(lead, "POST", "/api/data/sites/site", json={"name": "Ringstraße"})
    for number in range(5):
        trench = {"site": made["id"], "label": f"Graben {number + 1}", "length": "10"}
        ask(lead, "POST", "/api/data/sites/trench", json=trench)
    return made


def _start(api, signed, site, job_pass=None):
    headers = {"X-Job-Pass": (job_pass or signed).token}
    return api(signed, "POST", "/api/actions/sites/recount", json={"record_id": site["id"]},
               headers=headers)  # fmt: skip


def test_long_work_runs_step_by_step_as_the_person_and_tells_how_far_it_is(
    ask, api, runtime, lead, site
):
    started = _start(api, lead, site)
    assert started.status_code == 200, started.text
    body = started.json()
    assert body["message"] == "„Gräben zählen“ läuft. Du kannst die Seite schließen."
    job = body["job"]
    assert (job["status"], job["label"], job["about"]) == (
        "queued", "Gräben zählen", {"entity": "sites.site", "id": site["id"]}
    )  # fmt: skip
    seen = [jobs.work(runtime) for _ in range(2)]
    assert seen == [True, True]
    halfway = ask(lead, "GET", f"/api/jobs/{job['id']}")
    assert (halfway["status"], halfway["progress"]) == (
        "running", {"done": 4, "total": 5, "text": "4 von 5 Gräben gezählt"}
    )  # fmt: skip
    assert ask(lead, "GET", f"/api/data/sites/site/{site['id']}")["counted"] == 4
    while jobs.work(runtime):
        pass
    done = ask(lead, "GET", f"/api/jobs/{job['id']}")
    assert (done["status"], done["message"]) == ("done", "5 Gräben gezählt.")
    assert ask(lead, "GET", f"/api/jobs?about=sites.site:{site['id']}")[0]["id"] == job["id"]
    with runtime.session(runtime.config.system_pass) as session:
        kept = session.execute("select pass, steps from platform.job").fetchone()
    assert (kept["pass"], kept["steps"]) == (None, 3)


def test_long_work_can_be_cancelled_and_stops_before_its_next_step(ask, api, runtime, lead, site):
    job = _start(api, lead, site).json()["job"]
    assert jobs.work(runtime)
    ask(lead, "POST", f"/api/jobs/{job['id']}/cancel")
    assert jobs.work(runtime)
    stopped = ask(lead, "GET", f"/api/jobs/{job['id']}")
    assert (stopped["status"], stopped["message"]) == ("cancelled", "Abgebrochen.")
    again = api(lead, "POST", f"/api/jobs/{job['id']}/cancel")
    assert again.status_code == 409
    assert not jobs.work(runtime)


def test_a_job_process_that_stops_in_a_step_leaves_the_work_to_the_next_one(
    ask, api, runtime, lead, site, monkeypatch
):
    job = _start(api, lead, site).json()["job"]
    original = runtime.steps["action"]

    def dies(*arguments):
        original(*arguments)
        raise SystemExit("the job process was stopped")

    monkeypatch.setitem(runtime.steps, "action", dies)
    with pytest.raises(SystemExit):
        jobs.work(runtime)
    monkeypatch.setitem(runtime.steps, "action", original)
    # nothing of the step that died was kept: the next job process begins it again
    assert ask(lead, "GET", f"/api/data/sites/site/{site['id']}")["counted"] == 0
    while jobs.work(runtime):
        pass
    assert ask(lead, "GET", f"/api/jobs/{job['id']}")["status"] == "done"
    assert ask(lead, "GET", f"/api/data/sites/site/{site['id']}")["counted"] == 5


def test_a_person_whose_access_ended_meanwhile_has_their_work_stop(
    ask, api, runtime, owner_conn, lead, site
):
    job = _start(api, lead, site).json()["job"]
    owner_conn.execute("update platform.person set active = false where id = %s", (lead.id,))
    assert jobs.work(runtime)
    with runtime.session(runtime.config.system_pass) as session:
        found = jobs.shown(session, job["id"])
    assert (found["status"], found["message"]) == ("failed", jobs.LOST)


def test_a_refusal_in_a_step_ends_the_work_with_its_sentence(ask, api, runtime, lead):
    broken = ask(lead, "POST", "/api/data/sites/site", json={"name": "Kaputt"})
    job = _start(api, lead, broken).json()["job"]
    assert jobs.work(runtime)
    failed = ask(lead, "GET", f"/api/jobs/{job['id']}")
    assert (failed["status"], failed["message"]) == (
        "failed", "Diese Baustelle lässt sich nicht zählen."
    )  # fmt: skip


def test_others_see_neither_the_work_nor_may_they_stop_it(ask, api, passes, lead, site):
    job = _start(api, lead, site).json()["job"]
    other = passes.person("Udo", positions=("Bauleitung",))
    assert api(other, "GET", f"/api/jobs/{job['id']}").status_code == 404
    assert api(other, "POST", f"/api/jobs/{job['id']}/cancel").status_code == 404
    assert ask(other, "GET", "/api/jobs") == []
    boss = passes.admin("Eric")
    assert [found["id"] for found in ask(boss, "GET", "/api/jobs")] == [job["id"]]


def _mails(runtime) -> list[tuple[str, str, bool]]:
    with runtime.session(runtime.config.system_pass) as session:
        rows = session.execute("select recipient, subject, outside from platform.mail order by id")
        return [(row["recipient"], row["subject"], row["outside"]) for row in rows]


def test_the_declared_mail_of_long_work_follows_its_last_step(ask, api, runtime, lead, site):
    _start(api, lead, site)
    assert jobs.work(runtime)
    assert _mails(runtime) == []
    while jobs.work(runtime):
        pass
    assert [(subject, outside) for _, subject, outside in _mails(runtime)] == [
        ("Gezählt: Ringstraße", False)
    ]
    story = ask(lead, "GET", f"/api/records/sites/site/{site['id']}/timeline")
    ended = [entry for entry in story if entry["type"] == "job.ended"]
    assert [entry["text"] for entry in ended] == ["„Gräben zählen“ ist zu Ende: 5 Gräben gezählt."]
    assert ended[0]["person"]["id"] == lead.id


def test_an_address_typed_into_long_work_may_be_mailed_when_it_ends(ask, api, runtime, lead, site):
    started = api(lead, "POST", "/api/actions/sites/report",
                  json={"record_id": site["id"], "params": {"email": "Bauherr@Kunde.example"}},
                  headers={"X-Job-Pass": lead.token})  # fmt: skip
    assert started.status_code == 200, started.text
    while jobs.work(runtime):
        pass
    done = ask(lead, "GET", f"/api/jobs/{started.json()['job']['id']}")
    assert (done["status"], done["message"]) == ("done", "Bericht geschickt.")
    assert _mails(runtime) == [("bauherr@kunde.example", "Bericht", True)]


def _report(api, signed, site, email="bauherr@kunde.example"):
    return api(signed, "POST", "/api/actions/sites/report",
               json={"record_id": site["id"], "params": {"email": email}},
               headers={"X-Job-Pass": signed.token})  # fmt: skip


# As a listener or a schedule starts work: the system acting for the person.
def _by_system(runtime, person, site, email="bauherr@kunde.example"):
    with runtime.session(runtime.config.system_pass) as system:
        acting = system.joined(runtime.config.system_pass, actor=person.id)
        return runtime.run_action(acting, "sites", "report", site["id"], {"email": email})


# A second start of the same work joins the first while it waits; while it runs only a person's
# own click (a double click) does, a listener's or a schedule's start queues anew, since the
# running work may have read already what it is about. Once it ended (the report takes two
# steps), or for another record, other params or another person, it is new work.
@pytest.mark.parametrize(
    ("steps", "who", "where", "email", "same"),
    [
        (0, "lead", "site", "bauherr@kunde.example", True),
        (1, "lead", "site", "bauherr@kunde.example", True),
        (0, "system", "site", "bauherr@kunde.example", True),
        (1, "system", "site", "bauherr@kunde.example", False),
        (2, "lead", "site", "bauherr@kunde.example", False),
        (0, "lead", "other", "bauherr@kunde.example", False),
        (0, "lead", "site", "bauleiter@kunde.example", False),
        (0, "colleague", "site", "bauherr@kunde.example", False),
    ],
    ids=[
        "click while queued", "click while running", "system while queued",
        "system while running", "ended", "other record", "other params", "other person",
    ],
)  # fmt: skip
def test_the_same_work_started_again_joins_the_first_while_it_may(
    ask, api, runtime, passes, lead, site, steps, who, where, email, same
):
    first = _report(api, lead, site).json()["job"]
    for _ in range(steps):
        assert jobs.work(runtime)
    record = {"site": site, "other": ask(lead, "POST", "/api/data/sites/site", json={"name": "B"})}
    if who == "system":
        again = _by_system(runtime, lead, record[where], email)
    else:
        signed = {"lead": lead, "colleague": passes.person("Udo", positions=("Bauleitung",))}[who]
        answer = _report(api, signed, record[where], email)
        assert answer.status_code == 200, answer.text
        again = answer.json()
    assert (again["job"]["id"] == first["id"]) is same
    told = "„Bericht schicken“ läuft schon." if same else "„Bericht schicken“ läuft. Du kannst"
    assert again["message"].startswith(told)
    everyone = ask(passes.admin("Eric"), "GET", "/api/jobs")
    assert len(everyone) == (1 if same else 2)


# Behind running work a listener's start waits as new work, and further starts join that one;
# a click still follows the work that runs.
def test_starts_behind_running_work_join_the_work_that_waits(api, runtime, lead, site):
    running = _report(api, lead, site).json()["job"]
    assert jobs.work(runtime)
    waiting = [_by_system(runtime, lead, site)["job"] for _ in range(2)]
    assert waiting[0]["id"] == waiting[1]["id"] != running["id"]
    assert waiting[0]["status"] == "queued"
    assert _report(api, lead, site).json()["job"]["id"] == running["id"]


# The button's action hands the counting to long work in its code: the answer names that work,
# and pressing the button again while that runs follows the same work.
def test_a_button_whose_code_starts_long_work_follows_it(ask, api, runtime, lead, site):
    def press():
        return ask(lead, "POST", "/api/actions/sites/count_now", json={"record_id": site["id"]})

    first = press()
    assert jobs.work(runtime)
    again = press()
    assert [first["message"], again["message"]] == ["Es wird gezählt."] * 2
    assert first["job"]["label"] == "Gräben zählen"
    assert again["job"]["id"] == first["job"]["id"]
    assert ask(lead, "GET", f"/api/jobs/{first['job']['id']}")["status"] == "running"


# Two starts at the same moment: the second waits on the database for the first to commit and
# then follows it, so only one job is made.
def test_two_starts_at_the_same_moment_make_one_job(runtime, lead, site):
    def start() -> tuple[dict, bool]:
        with runtime.session(lead.token) as session:
            return jobs.queue(session, "action", "sites", "recount", "Gräben zählen",
                              about=("sites.site", site["id"]))  # fmt: skip

    with ThreadPoolExecutor(1) as pool, runtime.session(lead.token) as first:
        made, new = jobs.queue(first, "action", "sites", "recount", "Gräben zählen",
                               about=("sites.site", site["id"]))  # fmt: skip
        second = pool.submit(start)
        assert new and not second.done()
    assert second.result(timeout=10) == (made, False)


# Work started twice before the platform knew better: bringing up its SQL stops the later one.
def test_work_started_twice_before_the_index_keeps_only_the_first(
    api, runtime, owner_conn, lead, site
):
    owner_conn.execute("drop index platform.job_queued_once_idx")
    started = [_start(api, lead, site).json()["job"]["id"] for _ in range(2)]
    asked = "select current_user as name"
    with runtime.session(lead.token) as session:
        runtime_role = session.execute(asked).fetchone()["name"]
    roles = {"owner": owner_conn.execute(asked).fetchone()["name"], "runtime": runtime_role}
    owner_conn.execute(_with_roles((SQL_DIRECTORY / "37_jobs.sql").read_text(), roles))
    with runtime.session(runtime.config.system_pass) as session:
        found = [jobs.shown(session, job)["status"] for job in started]
    assert found == ["queued", "cancelled"]
    assert _start(api, lead, site).json()["job"]["id"] == started[0]
