from __future__ import annotations

import base64

import psycopg
import pytest

from module_platform.data.errors import Invalid, ModuleMistake, NotAvailable, NotFound
from module_platform.events import mail
from module_platform.sdk.testing import Org


@pytest.fixture
def finding(sales):
    return sales.records("finding").create({"title": "Grünpflege Nord"})


@pytest.fixture
def team(radar: Org, org):
    member = radar.person(positions=["Vertrieb"], name="Tim vom Team")
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        owner.execute("update platform.person set team = true where id = %s", (member.id,))
    return member


def _sent(radar: Org) -> list[tuple[str, str]]:
    return sorted((mail["to"], mail["outside"]) for mail in radar.mails())


def test_mail_to_a_position_reaches_its_people_but_no_team_account(
    radar: Org, sales, finding, team, org
) -> None:
    radar.person(positions=["Werkstatt"], name="Wim")
    gone = radar.person(positions=["Vertrieb"], name="Gerd")
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        owner.execute("update platform.person set active = false where id = %s", (gone.id,))
    told = sales.action("tell", finding["id"], {"to": "position:Vertrieb"})
    assert told["message"] == "an 1"
    (mail,) = radar.mails()
    assert (mail["person"], mail["outside"], mail["subject"]) == (sales.id, False, "Neuer Fund")
    assert mail["link"] == f"/m/radar/finding_record/{finding['id']}"
    assert mail["reply_to"].startswith("vera.sommer.")


# A step of someone who holds another position still reaches the holders of this one.
def test_mail_to_a_position_the_sender_does_not_hold_reaches_its_people(
    radar: Org, sales, finding
) -> None:
    workshop = radar.person(positions=["Werkstatt"], name="Wim Werk")
    assert sales.action("tell", finding["id"], {"to": "position:Werkstatt"})["message"] == "an 1"
    assert radar.mails()[-1]["person"] == workshop.id


def test_everyone_leaves_team_accounts_out_and_names_reach_them(
    radar: Org, sales, finding, team
) -> None:
    sales.action("tell", finding["id"], {"to": "everyone"})
    assert {mail["person"] for mail in radar.mails()} == {sales.id}
    sales.action("tell", finding["id"], {"to": team.id})
    assert radar.mails()[-1]["person"] == team.id


def test_people_and_pickers_leave_team_accounts_out_but_they_see_themselves(
    radar: Org, sales, team
) -> None:
    others = radar.request("GET", "/api", "../people", sales.token).json()["items"]
    assert team.id not in {person["id"] for person in others}
    themselves = radar.request("GET", "/api", "../people", team.token).json()["items"]
    assert team.id in {person["id"] for person in themselves}


@pytest.mark.parametrize(
    ("given", "recorded", "sent"),
    [
        ({}, "einkauf@gruen.example", True),
        ({"email": "chefin@gruen.example"}, None, True),
        ({"address": "jemand@anders.example"}, None, False),
    ],
)
def test_outside_addresses_come_from_the_record_or_the_person(
    radar: Org, sales, given, recorded, sent
) -> None:
    supplier = sales.records("supplier").create(
        {"name": "Grün & Co", "email": recorded or "einkauf@gruen.example"}
    )
    address = given.get("address") or given.get("email") or recorded
    if not sent:
        with pytest.raises(Invalid, match=f"An {address} schickt die App nichts"):
            sales.action("write_supplier", supplier["id"], given)
        assert radar.mails() == []
        return
    sales.action("write_supplier", supplier["id"], given)
    assert _sent(radar) == [(address, True)]


def test_an_admins_setting_names_an_outside_address(radar: Org, sales, finding) -> None:
    radar.settings("radar", report_to="bericht@kunde.example")
    sales.action("tell", finding["id"], {"to": "bericht@kunde.example"})
    assert _sent(radar) == [("bericht@kunde.example", True)]


def test_outside_mail_must_be_declared(radar: Org, sales) -> None:
    item = sales.records("quiet.item").create({"name": "X", "email": "x@kunde.example"})
    with pytest.raises(ModuleMistake, match=r"add `mail: \{outside"):
        sales.action("quiet.write", item["id"])


def test_people_of_a_position_for_module_code(radar: Org, sales, team) -> None:
    with radar.runtime.session(sales.token) as session:
        context = radar.runtime.context(session, "radar")
        assert [p["id"] for p in context.people("Vertrieb")] == [sales.id]
        with pytest.raises(Invalid, match="Die Rolle „Einkauf“ gibt es"):
            context.people("Einkauf")


def test_core_not_taking_a_mail_tries_again_and_a_refusal_fails_it(
    radar: Org, sales, finding, monkeypatch, org
) -> None:
    answers = [NotAvailable("Das klappt gerade nicht."), {"sent": False, "reason": "Nein."}]

    def door(kind, body):
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(radar.door, "call", door)
    sales.action("tell", finding["id"], {"to": sales.id})
    radar.deliver_events()
    (mail,) = radar.mails()
    assert (mail["status"], mail["error"]) == ("queued", "Das klappt gerade nicht.")
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        owner.execute("update platform.mail set next_at = now() - interval '1 second'")
    radar.deliver_events()
    (mail,) = radar.mails()
    assert (mail["status"], mail["error"], mail["sender"]) == ("failed", "Nein.", "core")


def test_a_pdf_made_on_the_record_goes_with_the_mail_to_the_outside_address(
    radar: Org, sales, monkeypatch
) -> None:
    supplier = sales.records("supplier").create(
        {"name": "Grün & Co", "email": "einkauf@gruen.example"}
    )
    note = sales.records("note").create({"number": "LS-9", "supplier": supplier["id"]})
    assert sales.action("mail_note_pdf", note["id"])["message"] == "Lieferschein LS-9.pdf"
    (kept,) = sales.files(note)
    (mail,) = radar.mails()
    assert (mail["to"], mail["outside"]) == ("einkauf@gruen.example", True)
    assert mail["files"] == [kept["id"]]
    handed = []

    def door(kind, body):
        handed.append(body)
        return {"sent": True}

    monkeypatch.setattr(radar.door, "call", door)
    radar.deliver_events()
    (attached,) = handed[0]["files"]
    assert (attached["name"], attached["mime"]) == ("Lieferschein LS-9.pdf", "application/pdf")
    assert base64.b64decode(attached["content"]).startswith(b"%PDF-")


def test_a_file_the_step_may_not_see_is_not_attached(radar: Org, sales) -> None:
    supplier = sales.records("supplier").create(
        {"name": "Grün & Co", "email": "einkauf@gruen.example"}
    )
    note = sales.records("note").create({"number": "LS-9", "supplier": supplier["id"]})
    sales.action("mail_note_pdf", note["id"])
    (kept,) = sales.files(note)
    stranger = radar.person(positions=["Werkstatt"], name="Wim")
    with radar.runtime.session(stranger.token) as session:
        context = radar.runtime.context(session, "radar")
        with pytest.raises(NotFound):
            context.mail.send(to=sales.id, subject="Hallo", text="…", files=[kept["id"]])


@pytest.mark.parametrize(
    ("address", "made_up"),
    [
        ("julia.becker@sandbox.example", True),
        ("a@b.test", True),
        ("x@y.invalid", True),
        ("z@host.localhost.", True),
        ("info@example.com", True),
        ("Info@Shop.Example.ORG", True),
        ("kasse@example.net", True),
        ("kunde@kunden.inferdopt.com", False),
        ("info@notexample.com", False),
        ("info@example.company", False),
    ],
)
def test_addresses_on_domains_kept_for_examples_are_invented(address, made_up) -> None:
    assert mail.invented(address) is made_up


# Core keeps a mail to an invented address unsent and says so; the module's step went through.
def test_a_mail_core_kept_because_its_address_is_invented_says_so(
    radar: Org, sales, monkeypatch
) -> None:
    supplier = sales.records("supplier").create({"name": "Demo KG", "email": "kasse@demo.example"})
    assert sales.action("write_supplier", supplier["id"])["message"] == "kasse@demo.example"
    monkeypatch.setattr(
        radar.door, "call", lambda kind, body: {"sent": False, "invented": True, "reason": "Nö."}
    )
    radar.deliver_events()
    (kept,) = radar.mails()
    assert (kept["status"], kept["error"], kept["sender"]) == ("invented", "Nö.", "core")


def _outside_mail(org, on: bool) -> None:
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        owner.execute(
            "insert into platform.setting (scope, key, value) values ('platform', 'mail_outside', "
            "%s) on conflict (scope, key) do update set value = excluded.value",
            ("true" if on else "false",),
        )


# Switched off (platform.yaml `mail.outside`, written by core into the database), an address
# outside the organization is refused with a sentence before anything is queued; the company's
# people and invented addresses are not touched by it.
def test_mail_to_outside_addresses_switched_off_is_refused_and_nothing_is_queued(
    radar: Org, sales, finding, org
) -> None:
    _outside_mail(org, on=False)
    supplier = sales.records("supplier").create(
        {"name": "Grün & Co", "email": "einkauf@lieferant.inferdopt.com"}
    )
    with pytest.raises(Invalid) as refused:
        sales.action("write_supplier", supplier["id"])
    assert refused.value.message == mail.OUTSIDE_OFF.format(
        address="einkauf@lieferant.inferdopt.com"
    )
    assert radar.mails() == []
    demo = sales.records("supplier").create({"name": "Demo KG", "email": "kasse@demo.example"})
    sales.action("write_supplier", demo["id"])
    assert sales.action("tell", finding["id"], {"to": "position:Vertrieb"})["message"] == "an 1"
    assert [(m["to"], m["person"]) for m in radar.mails() if m["outside"]] == [
        ("kasse@demo.example", None)
    ]
    assert [m["person"] for m in radar.mails() if not m["outside"]] == [sales.id]
    _outside_mail(org, on=True)
    sales.action("write_supplier", supplier["id"])
    assert ("einkauf@lieferant.inferdopt.com", True) in _sent(radar)


# An address a person types into the action that is the address of someone of the organization
# (the presenter's own, a team account there) is mail to that person, not outside mail: it goes
# out with outside mail switched off.
def test_a_typed_address_of_someone_of_the_organization_is_no_outside_mail(
    radar: Org, sales, team, org
) -> None:
    _outside_mail(org, on=False)
    supplier = sales.records("supplier").create({"name": "Demo KG", "email": "kasse@demo.example"})
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        addresses = dict(
            owner.execute(
                "select id::text, email from platform.person where id = any(%s)",
                ([sales.id, team.id],),
            ).fetchall()
        )
    for person in (sales.id, team.id):
        sales.action("write_supplier", supplier["id"], {"address": addresses[person].upper()})
    assert [(m["person"], m["outside"]) for m in radar.mails()] == [
        (sales.id, False),
        (team.id, False),
    ]


# A module that mails from the person's own mailbox needs it linked only for an address that is
# really sent to: core keeps a mail to an invented one, so a demo's seed runs without a mailbox.
@pytest.mark.parametrize(
    ("address", "needs_mailbox"),
    [("einkauf@gruen.example", False), ("kunde@kunden.inferdopt.com", True)],
)
def test_a_mailbox_is_needed_only_for_an_address_mail_really_goes_to(
    radar: Org, sales, monkeypatch, address, needs_mailbox
) -> None:
    with radar.runtime.session(sales.token) as session:
        manifests = session.setup.schema.manifests
    own = manifests["radar"].mail.outside.model_copy(update={"sender": "person"})
    monkeypatch.setitem(
        manifests,
        "radar",
        manifests["radar"].model_copy(
            update={"mail": manifests["radar"].mail.model_copy(update={"outside": own})}
        ),
    )
    radar.door.mailboxes = False
    supplier = sales.records("supplier").create({"name": "Grün & Co", "email": address})
    if needs_mailbox:
        with pytest.raises(NotAvailable, match="Verbinde zuerst dein Postfach"):
            sales.action("write_supplier", supplier["id"], {})
        assert radar.mails() == []
        return
    sales.action("write_supplier", supplier["id"], {})
    assert _sent(radar) == [(address, True)]
