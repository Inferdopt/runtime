from __future__ import annotations

import pytest

from module_platform.data.errors import Forbidden, Invalid, NotAvailable, NotFound


@pytest.fixture
def colleague(passes, grant):
    grant("Innendienst", "offers.offer", read="own", write="own")
    grant("Innendienst", "customers.customer", read="all", write="all")
    return passes.person("Ben", positions=("Innendienst",))


def test_own_hides_a_colleagues_record(as_, sales, colleague, customer, offer, records):
    with as_(colleague) as session:
        offers = records(session, "offers.offer")
        mine = offers.create({"customer": customer["id"]})
        assert [o["id"] for o in offers.list()] == [mine["id"]]
        assert offers.count() == 1
        for step in (offers.get, offers.delete, lambda i: offers.update(i, {"notes": "x"})):
            with pytest.raises(NotFound):
                step(offer["id"])


def test_read_without_write_is_forbidden_not_missing(as_, passes, offer, records):
    accountant = passes.person("Clara", positions=("Buchhaltung",))
    with as_(accountant) as session:
        offers = records(session, "offers.offer")
        seen = offers.get(offer["id"])
        assert (seen["_can"], seen["_actions"]) == ({"update": False, "delete": False}, [])
        for step in (
            lambda: offers.update(offer["id"], {"notes": "x"}),
            lambda: offers.delete(offer["id"]),
            lambda: offers.create({"customer": offer["customer"]}),
            lambda: offers.lock(offer["id"]),
        ):
            with pytest.raises(Forbidden) as refused:
                step()
            assert refused.value.status == 403


# „Nur der Innendienst legt Angebote an, löschen darf nur, wer es angelegt hat“: the data layer
# says it in words before the database refuses, and each record says what this person may do.
def test_adding_and_deleting_are_refused_in_words_apart_from_changing(
    as_, passes, grant, offer, records
):
    grant("Außendienst", "customers.customer", read="all", write="none")
    grant("Außendienst", "offers.offer", read="all", write="all", create="none", delete="own")
    field = passes.person("Gero", positions=("Außendienst",))
    with as_(field) as session:
        offers = records(session, "offers.offer")
        assert session.access(session.setup.schema.entities["offers.offer"]).create is False
        assert offers.get(offer["id"])["_can"] == {"update": True, "delete": False}
        offers.update(offer["id"], {"notes": "angerufen"})
        with pytest.raises(Forbidden, match="Du darfst hier keine Angebote anlegen"):
            offers.create({"customer": offer["customer"]})
        with pytest.raises(Forbidden):
            offers.delete(offer["id"])
        lines = records(session, "offers.offer_line")
        assert session.access(session.setup.schema.entities["offers.offer_line"]).create is True
        lines.create({"offer": offer["id"], "description": "Anfahrt"})


def test_only_who_added_a_record_deletes_it(as_, passes, grant, sales, offer, records):
    grant("Innendienst", "customers.customer", read="all", write="all")
    grant("Innendienst", "offers.offer", read="all", write="none", create="all", delete="own")
    clerk = passes.person("Hanna", positions=("Innendienst",))
    with as_(clerk) as session:
        offers = records(session, "offers.offer")
        mine = offers.create({"customer": offer["customer"]})
        assert offers.get(mine["id"])["_can"] == {"update": False, "delete": True}
        with pytest.raises(Forbidden, match="Du darfst Angebote nicht ändern"):
            offers.update(mine["id"], {"notes": "x"})
        offers.delete(mine["id"])
        assert offers.get(offer["id"])["_can"] == {"update": False, "delete": False}


# „Nur die eigenen“ on a record that names its person: someone who may add and change only the
# records that name them is told so at the field when they name someone else.
def test_a_record_for_someone_else_is_refused_at_its_person_field(
    as_, passes, grant, sales, records
):
    grant("Betreuung", "customers.customer", read="named:cared_by", write="named:cared_by")
    keeper = passes.person("Ida", positions=("Betreuung",))
    told = ("cared_by", "Du kannst das nur für dich selbst eintragen.")
    with as_(keeper) as session:
        customers = records(session, "customers.customer")
        mine = customers.create({"name": "Eigen GmbH"})
        assert str(mine["cared_by"]) == keeper.id
        for step in (
            lambda: customers.create({"name": "Fremd AG", "cared_by": sales.id}),
            lambda: customers.update(mine["id"], {"cared_by": sales.id}),
        ):
            with pytest.raises(Forbidden) as refused:
                step()
            assert (refused.value.field, refused.value.message) == told


def test_team_sees_but_only_the_owner_writes(as_, passes, sales, offer, records):
    teammate = passes.person("Dora", positions=("Vertrieb",), teams=("Nord",))
    stranger = passes.person("Emil", positions=("Vertrieb",), teams=("Süd",))
    with as_(teammate) as session:
        offers = records(session, "offers.offer")
        assert offers.get(offer["id"])["_can"] == {"update": False, "delete": False}
        for step in (
            lambda: offers.update(offer["id"], {"notes": "x"}),
            lambda: offers.lock(offer["id"]),
        ):
            with pytest.raises(Forbidden):
                step()
    with as_(stranger) as session, pytest.raises(NotFound):
        records(session, "offers.offer").get(offer["id"])


def test_handing_a_record_over_must_keep_it_writable(as_, passes, sales, colleague, offer, records):
    with as_(sales) as session:
        with pytest.raises(Forbidden):
            records(session, "offers.offer").update(offer["id"], {"owner": colleague.id})
        records(session, "customers.customer").update(offer["customer"], {"owner": colleague.id})


def test_follows_shows_what_hangs_on_visible_records(
    as_, passes, grant, sales, customer, offer, records, owner_conn
):
    grant("Betreuung", "customers.customer", read="selected")
    grant("Betreuung", "offers.offer", read="follows:customer")
    keeper = passes.person("Finn", positions=("Betreuung",))
    with as_(sales) as session:
        other = records(session, "customers.customer").create({"name": "Fremd AG"})
        hidden = records(session, "offers.offer").create({"customer": other["id"]})
    owner_conn.execute(
        "insert into platform.person_selection (person_id, entity, record_id) values (%s, %s, %s)",
        (keeper.id, "customers.customer", customer["id"]),
    )
    with as_(keeper) as session:
        offers = records(session, "offers.offer")
        assert [o["id"] for o in offers.list()] == [offer["id"]]
        assert offers.get(offer["id"])["_refs"]["customer"]["title"] == "Müller GmbH"
        with pytest.raises(NotFound):
            offers.get(hidden["id"])
        assert [c["id"] for c in records(session, "customers.customer").list()] == [customer["id"]]


def test_a_reference_the_person_may_not_see_has_no_title(
    as_, passes, grant, customer, offer, records
):
    grant("Prüfung", "offers.offer", read="all")
    auditor = passes.person("Gerd", positions=("Prüfung",))
    with as_(auditor) as session:
        seen = records(session, "offers.offer").get(offer["id"], expand=["customer"])
        assert seen["customer"] == customer["id"]
        assert seen["_refs"]["customer"] is None and seen["_expand"]["customer"] is None
        assert seen["_refs"]["owner"]["title"] == "Anna"


@pytest.mark.parametrize(
    ("positions", "hidden"),
    [
        (("Ohne Marge",), True),
        (("Ohne Marge", "Mit Marge"), False),
        (("Ohne Marge", "Lager"), True),
    ],
)
def test_a_field_is_hidden_only_when_every_grant_hides_it(
    as_, passes, grant, sales, offer, records, positions, hidden
):
    grant("Ohne Marge", "offers.offer", read="all", write="all", hidden=("margin", "notes"))
    grant("Mit Marge", "offers.offer", read="all", write="all", hidden=("notes",))
    grant("Lager", "offers.offer")
    person = passes.person("Hanna", positions=positions)
    with as_(sales) as session:
        records(session, "offers.offer").update(offer["id"], {"margin": 12, "notes": "intern"})
    with as_(person) as session:
        offers = records(session, "offers.offer")
        seen = offers.get(offer["id"])
        assert ("margin" not in seen, "notes" not in seen) == (hidden, True)
        with pytest.raises(Forbidden) as refused:
            offers.update(offer["id"], {"notes": "neu"})
        assert (refused.value.field, refused.value.message) == (
            "notes",
            "Du darfst „Notizen“ nicht ändern.",
        )
        with pytest.raises(Invalid) as unknown:
            offers.list({"notes": "intern"})
        assert unknown.value.message == "Das Feld „notes“ gibt es hier nicht."
        if not hidden:
            assert offers.update(offer["id"], {"margin": 15})["margin"] == 15


def test_admins_and_the_system_see_everything(as_, passes, grant, sales, system, offer, records):
    grant("Vertrieb", "offers.offer", read="team", write="own", hidden=("margin",))
    for signed in (passes.admin("Ida"), system):
        with as_(signed) as session:
            seen = records(session, "offers.offer").get(offer["id"])
            assert "margin" in seen and seen["_can"] == {"update": True, "delete": True}


def test_viewing_as_someone_reads_like_them_and_writes_nothing(
    as_, passes, sales, colleague, offer, records
):
    admin = passes.admin("Ida")
    with as_(passes.view_as(admin, sales)) as session:
        assert (session.person["name"], session.admin, session.viewer) == ("Anna", False, admin.id)
        offers = records(session, "offers.offer")
        assert offers.get(offer["id"])["_can"] == {"update": False, "delete": False}
        watching = "Du siehst gerade nur zu. Ändern kannst du hier nichts."
        for step in (
            lambda: offers.update(offer["id"], {"notes": "x"}),
            lambda: offers.delete(offer["id"]),
            lambda: offers.create({"customer": offer["customer"]}),
            lambda: offers.lock(offer["id"]),
        ):
            with pytest.raises(Forbidden) as refused:
                step()
            assert (refused.value.status, refused.value.message) == (403, watching)
    with as_(passes.view_as(admin, colleague)) as session, pytest.raises(NotFound):
        records(session, "offers.offer").get(offer["id"])


@pytest.mark.parametrize("token", ["", "abc.def", "garbage"])
def test_without_a_valid_pass_nobody_is_signed_in(synced_org, setup, runtime_pool, token):
    from module_platform.data.session import Session, Wire
    from module_platform.database.pool import transaction

    with transaction(runtime_pool, token) as conn:
        session = Session(setup, Wire(conn, token), token)
        assert (session.signed_in, session.person, session.admin, session.system) == (
            False,
            None,
            False,
            False,
        )


def test_the_system_acts_inside_a_persons_transaction(
    as_, passes, colleague, sales, offer, records
):
    with as_(colleague) as session:
        with pytest.raises(NotFound):
            records(session, "offers.offer").get(offer["id"])
        system = session.as_system()
        assert (system.system, system.person, system.actor) == (True, None, colleague.id)
        changed = records(system, "offers.offer").update(offer["id"], {"notes": "vom System"})
        assert changed["updated_by"] == colleague.id
        with pytest.raises(NotFound):
            records(session, "offers.offer").get(offer["id"])
        assert session.as_system() is system


def test_a_refused_write_never_leaves_the_wrong_pass_behind(as_, colleague, offer, records):
    with as_(colleague) as session:
        assert records(session.as_system(), "offers.offer").get(offer["id"])["id"] == offer["id"]
        with pytest.raises(Invalid):
            records(session, "offers.offer").create({"customer": offer["customer"], "margin": 1e12})
        with pytest.raises(NotFound):
            records(session, "offers.offer").get(offer["id"])
        assert records(session.as_system(), "offers.offer").count() == 1


CLOSED = "Angebot ist abgeschlossen und lässt sich nicht mehr ändern."


@pytest.fixture
def sent_offer(as_, sales, offer, records):
    with as_(sales) as session:
        line = records(session, "offers.offer_line").create(
            {"offer": offer["id"], "description": "Beratung", "unit_price": 100}
        )
        sent = records(session, "offers.offer").update(offer["id"], {"status": "sent"})
    return sent, line


@pytest.mark.parametrize("admin", [False, True])
def test_a_locked_record_refuses_a_persons_own_changes(
    as_, passes, sales, customer, sent_offer, records, admin
):
    sent, line = sent_offer
    assert sent["_can"] == {"update": False, "delete": False}
    with as_(passes.admin("Ida") if admin else sales) as session:
        offers, lines = records(session, "offers.offer"), records(session, "offers.offer_line")
        draft = offers.create({"customer": customer["id"]})
        other = lines.create({"offer": draft["id"], "description": "Anfahrt"})
        assert lines.get(line["id"])["_can"] == {"update": False, "delete": False}
        assert other["_can"] == {"update": True, "delete": True}
        for step in (
            lambda: offers.update(sent["id"], {"notes": "doch noch"}),
            lambda: offers.delete(sent["id"]),
            lambda: lines.create({"offer": sent["id"], "description": "Nachtrag"}),
            lambda: lines.update(line["id"], {"quantity": 3}),
            lambda: lines.delete(line["id"]),
            lambda: lines.update(other["id"], {"offer": sent["id"]}),
        ):
            with pytest.raises(NotAvailable) as refused:
                step()
            assert (refused.value.status, refused.value.message) == (409, CLOSED)
        assert lines.update(other["id"], {"quantity": 2})["quantity"] == 2


def test_a_declared_action_writes_what_is_locked_for_the_person(as_, sales, sent_offer, records):
    sent, _ = sent_offer
    with as_(sales) as session:
        reopened = records(session, "offers.offer").update(
            sent["id"], {"status": "draft"}, declared=True
        )
    assert reopened["status"] == "draft"


def test_module_code_and_the_system_write_what_is_locked(as_, sales, system, sent_offer, records):
    sent, line = sent_offer
    with as_(sales) as session:
        acting = records(session, "offers.offer", reader="offers")
        changed = acting.update(
            sent["id"], {"sent_at": "2026-11-20T10:00:00Z", "notes": "vom Modul"}
        )
        assert (changed["notes"], changed["sent_at"].year) == ("vom Modul", 2026)
        records(session, "offers.offer_line", reader="offers").update(line["id"], {"quantity": 2})
    with as_(system) as session:
        assert records(session, "offers.offer").update(sent["id"], {"notes": "System"})["notes"]
    with as_(sales) as session, pytest.raises(Invalid) as refused:
        records(session, "offers.offer").create(
            {"customer": sent["customer"], "sent_at": "2026-01-01"}
        )
    assert (refused.value.field, refused.value.message) == (
        "sent_at",
        "„Gesendet am“ lässt sich nicht von Hand ändern.",
    )


def test_words_as_defaults_and_me_when_nobody_asks(as_, sales, system, customer, offer, records):
    assert customer["cared_by"] == sales.id
    with as_(system) as session:
        nobody = records(session, "customers.customer").create({"name": "Vom System"})
        assert nobody["cared_by"] is None
        offers = records(session, "offers.offer")
        for where in ({"owner": "me"}, {"owner": {"ne": "me"}}, {"owner": {"in": ["me"]}}):
            assert offers.count(where) == 0
        assert offers.count({"owner": {"in": ["me", sales.id]}}) == 1


# A page that names many entities (meta, the start page) asks for all of them in one statement,
# and each answer is the one asked alone.
def test_what_a_person_may_do_is_asked_for_many_entities_at_once(as_, passes, grant):
    grant("Außendienst", "customers.customer", read="all", write="none")
    grant("Außendienst", "offers.offer", read="all", write="all", create="none", delete="own")
    field = passes.person("Gero", positions=("Außendienst",))
    with as_(field) as session:
        entities = session.setup.schema.entities
        asked = []
        execute = session.execute
        session.execute = lambda query, values=None: asked.append(query) or execute(query, values)
        session.know_access(entities.values())
        assert len(asked) == 1
        together = {key: session.access(info) for key, info in entities.items()}
    with as_(field) as alone:
        assert together == {key: alone.access(info) for key, info in entities.items()}
