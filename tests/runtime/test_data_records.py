from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest

from module_platform.data.errors import Forbidden, InUse, Invalid, ModuleMistake, NotFound
from module_platform.data.records import related
from module_platform.data.session import Session, Wire
from module_platform.data.values import to_json
from module_platform.database.pool import transaction
from module_platform.manifest.models import WHERE_KEYWORDS

YEAR = date.today().year
OPTIONS = "„Entwurf“ oder „Gesendet“ oder „Angenommen“ oder „Abgelehnt“"
UNSEEN = "Diesen Eintrag gibt es nicht (mehr) oder du darfst ihn nicht sehen."


def test_create_shapes_the_record(sales, customer, offer):
    assert offer["number"] == f"AN-{YEAR}-0001"
    assert offer["status"] == "draft"
    assert offer["total"] == Decimal("0.00")
    assert offer["owner"] == offer["created_by"] == sales.id
    assert offer["_title"] == offer["number"]
    assert offer["_refs"]["customer"] == {
        "entity": "customers.customer",
        "id": customer["id"],
        "title": "Müller GmbH",
    }
    assert offer["_refs"]["owner"] == {"entity": "platform.person", "id": sales.id, "title": "Anna"}
    assert offer["_actions"] == ["send_offer"]
    assert offer["_can"] == {"update": True, "delete": True}
    assert offer.entity == "offers.offer"


def test_a_record_carries_the_first_mark_that_holds_and_none_on_a_field_hidden(
    as_, passes, grant, sales, offer, records
):
    grant("Ohne Marge", "offers.offer", read="all", write="all", hidden=("margin",))
    person = passes.person("Hanna", positions=("Ohne Marge",))
    with as_(sales) as session:
        expired = records(session, "offers.offer").update(
            offer["id"], {"valid_until": "2020-01-31", "margin": "5"}
        )
    with as_(person) as session:
        seen = records(session, "offers.offer").get(offer["id"])
    assert "_mark" not in offer
    assert expired["_mark"] == {"label": "Marge knapp", "tone": "red"}
    assert seen["_mark"] == {"label": "Abgelaufen", "tone": "orange"}


def test_json_has_fixed_decimals_and_utc_times(as_, sales, offer, records):
    with as_(sales) as session:
        records(session, "offers.offer").update(
            offer["id"], {"margin": "12,5", "valid_until": "2027-01-31"}
        )
        sent = to_json(records(session, "offers.offer").get(offer["id"]))
    assert (sent["total"], sent["margin"], sent["valid_until"]) == ("0.00", "12.50", "2027-01-31")
    assert sent["created_at"].endswith("Z") and len(sent["created_at"]) == 20
    assert sent["notes"] is None and sent["_refs"]["updated_by"]["title"] == "Anna"


@pytest.mark.parametrize(
    ("entity", "values", "field", "message"),
    [
        ("customers.customer", {}, "name", "Füll „Name“ aus."),
        ("customers.customer", {"name": "  "}, "name", "Füll „Name“ aus."),
        ("customers.customer", {"name": ["x"]}, "name", "„Name“ muss ein Text sein."),
        (
            "customers.customer",
            {"name": "A", "email": "keine adresse"},
            "email",
            "„E-Mail“ sieht nicht wie eine E-Mail-Adresse aus.",
        ),
        (
            "customers.customer",
            {"name": "A", "phone": "ruf an"},
            "phone",
            "„Telefon“ sieht nicht wie eine Telefonnummer aus.",
        ),
        (
            "customers.customer",
            {"name": "A", "nonsense": 1},
            "nonsense",
            "Das Feld „nonsense“ gibt es hier nicht oder es lässt sich nicht setzen.",
        ),
        (
            "customers.customer",
            {"name": "A", "created_by": "x"},
            "created_by",
            "Das Feld „created_by“ gibt es hier nicht oder es lässt sich nicht setzen.",
        ),
        (
            "customers.customer",
            {"name": "A", "contact_count": 3},
            "contact_count",
            "„Ansprechpartner“ wird berechnet und lässt sich nicht ändern.",
        ),
        (
            "customers.customer",
            {"name": "A", "owner": str(uuid4())},
            "owner",
            f"„Zuständig“: {UNSEEN}",
        ),
        ("offers.offer", {}, "customer", "Füll „Kunde“ aus."),
        ("offers.offer", {"customer": "abc"}, "customer", "Der Eintrag in „Kunde“ passt nicht."),
        ("offers.offer", {"customer": str(uuid4())}, "customer", f"„Kunde“: {UNSEEN}"),
        (
            "offers.offer",
            {"customer": "CUSTOMER", "number": "AN-1"},
            "number",
            "„Nummer“ wird von selbst vergeben.",
        ),
        (
            "offers.offer",
            {"customer": "CUSTOMER", "status": "open"},
            "status",
            f"„Status“ kann nur {OPTIONS} sein.",
        ),
        (
            "offers.offer",
            {"customer": "CUSTOMER", "valid_until": "morgen"},
            "valid_until",
            "„Gültig bis“ ist kein Datum.",
        ),
        (
            "offers.offer",
            {"customer": "CUSTOMER", "sent_at": "2026-11-20T10:00:00Z"},
            "sent_at",
            "„Gesendet am“ lässt sich nicht von Hand ändern.",
        ),
        (
            "offers.offer",
            {"customer": "CUSTOMER", "margin": "viel"},
            "margin",
            "„Marge“ muss eine Zahl sein.",
        ),
        (
            "offers.offer",
            {"customer": "CUSTOMER", "margin": 1e12},
            None,
            "Ein Wert passt nicht: Er ist zu groß, zu lang oder falsch aufgebaut.",
        ),
        ("offers.offer_line", {"description": "Beratung"}, "offer", "Füll „Angebot“ aus."),
        (
            "offers.offer_line",
            {"offer": "OFFER", "description": "Beratung", "amount": 5},
            "amount",
            "„Betrag“ wird berechnet und lässt sich nicht ändern.",
        ),
    ],
)
def test_create_refuses_with_a_message_for_the_field(
    as_, sales, customer, offer, records, entity, values, field, message
):
    known = {"CUSTOMER": customer["id"], "OFFER": offer["id"]}
    values = {
        name: known.get(value, value) if isinstance(value, str) else value
        for name, value in values.items()
    }
    with as_(sales) as session, pytest.raises(Invalid) as refused:
        records(session, entity).create(values)
    assert (refused.value.field, refused.value.message) == (field, message)
    assert refused.value.status == 422


def test_a_taken_unique_value_is_a_field_error(as_, sales, customer, records, owner_conn):
    owner_conn.execute("create unique index customer_email_key on m_customers.customer (email)")
    with as_(sales) as session:
        customers = records(session, "customers.customer")
        with pytest.raises(Invalid) as refused:
            customers.create({"name": "Zweite", "email": customer["email"]})
        assert (refused.value.field, refused.value.message) == (
            "email",
            "„E-Mail“ gibt es schon mit diesem Wert.",
        )
        # the transaction is still usable after the refused write
        assert customers.create({"name": "Dritte"})["name"] == "Dritte"


def test_lines_roll_up_and_formulas_compute(as_, sales, offer, records):
    with as_(sales) as session:
        lines = records(session, "offers.offer_line")
        first = lines.create(
            {"offer": offer["id"], "description": "Beratung", "quantity": 2, "unit_price": "400"}
        )
        lines.create({"offer": offer["id"], "description": "Anfahrt", "unit_price": "50.5"})
        assert first["amount"] == Decimal("800.00") and first["_title"] == "Beratung"
        assert first["_refs"]["offer"]["title"] == offer["number"]
        assert records(session, "offers.offer").get(offer["id"])["total"] == Decimal("850.50")
        lines.delete(first["id"])
        assert records(session, "offers.offer").get(offer["id"])["total"] == Decimal("50.50")


def test_update_changes_only_what_is_given(as_, sales, offer, records, system):
    with as_(sales) as session:
        offers = records(session, "offers.offer")
        changed = offers.update(offer["id"], {"notes": "Bitte bis Freitag", "status": "sent"})
        assert (changed["notes"], changed["status"], changed["_actions"]) == (
            "Bitte bis Freitag",
            "sent",
            [],
        )
        assert offers.update(offer["id"], {})["notes"] == "Bitte bis Freitag"
        with pytest.raises(Invalid) as refused:
            offers.update(offer["id"], {"customer": None})
        assert refused.value.message == "Füll „Kunde“ aus."
        with pytest.raises(Invalid):
            offers.update(offer["id"], {"owner": None})


@pytest.mark.parametrize("record_id", [str(uuid4()), "keine-id", None])
def test_unknown_records_are_not_found(as_, sales, records, record_id):
    with as_(sales) as session:
        customers = records(session, "customers.customer")
        for step in (customers.get, customers.delete, lambda i: customers.update(i, {"name": "X"})):
            with pytest.raises(NotFound) as missing:
                step(record_id)
            assert missing.value.status == 404


def test_delete_refuses_what_is_still_referenced(as_, sales, customer, offer, records):
    with as_(sales) as session:
        with pytest.raises(InUse) as refused:
            records(session, "customers.customer").delete(customer["id"])
        assert (refused.value.status, refused.value.code) == (409, "in_use")
        records(session, "offers.offer").delete(offer["id"])
        records(session, "customers.customer").delete(customer["id"])
        assert records(session, "customers.customer").count() == 0


@pytest.fixture
def customers(as_, sales, records):
    rows = [
        {"name": "Müller GmbH", "city": "Köln", "email": "info@mueller.example"},
        {"name": "Schmidt & Söhne", "city": "Bonn", "phone": "+49 228 1234"},
        {"name": "Bäckerei Müller", "city": "Köln"},
        {"name": "100% Bio_Laden", "city": None},
    ]
    with as_(sales) as session:
        return [records(session, "customers.customer").create(row) for row in rows]


@pytest.mark.parametrize(
    ("where", "q", "sort", "names"),
    [
        (
            None,
            None,
            "name",
            ["100% Bio_Laden", "Bäckerei Müller", "Müller GmbH", "Schmidt & Söhne"],
        ),
        (
            None,
            None,
            "-name",
            ["Schmidt & Söhne", "Müller GmbH", "Bäckerei Müller", "100% Bio_Laden"],
        ),
        (
            None,
            None,
            "city,-name",
            ["Schmidt & Söhne", "Müller GmbH", "Bäckerei Müller", "100% Bio_Laden"],
        ),
        ({"city": "Köln"}, None, "name", ["Bäckerei Müller", "Müller GmbH"]),
        ({"city": {"eq": "Bonn"}}, None, "name", ["Schmidt & Söhne"]),
        ({"city": None}, None, "name", ["100% Bio_Laden"]),
        ({"city": {"ne": "Köln"}}, None, "name", ["100% Bio_Laden", "Schmidt & Söhne"]),
        (
            {"city": {"in": ["Bonn", "Köln"]}},
            None,
            "name",
            ["Bäckerei Müller", "Müller GmbH", "Schmidt & Söhne"],
        ),
        ({"city": {"in": []}}, None, "name", []),
        ({"name": {"contains": "müller"}}, None, "name", ["Bäckerei Müller", "Müller GmbH"]),
        ({"name": {"contains": "100%"}}, None, "name", ["100% Bio_Laden"]),
        ({"name": {"contains": "o_L"}}, None, "name", ["100% Bio_Laden"]),
        ({"email": {"null": False}}, None, "name", ["Müller GmbH"]),
        ({"city": {"null": True}}, None, "name", ["100% Bio_Laden"]),
        ({"name": {"gte": "M", "lt": "N"}}, None, "name", ["Müller GmbH"]),
        ({"city": "Köln", "name": {"contains": "bäck"}}, None, "name", ["Bäckerei Müller"]),
        (None, "müller", "name", ["Bäckerei Müller", "Müller GmbH"]),
        (None, "müller köln gmbh", "name", ["Müller GmbH"]),
        (None, "BONN", "name", ["Schmidt & Söhne"]),
        (None, "mueller.example", "name", ["Müller GmbH"]),
        (None, "muller", "name", ["Bäckerei Müller", "Müller GmbH"]),
        (None, "BACKEREI koln", "name", ["Bäckerei Müller"]),
        (None, "sohne", "name", ["Schmidt & Söhne"]),
        (None, "%", "name", ["100% Bio_Laden"]),
        ({"city": "Bonn"}, "müller", "name", []),
    ],
)
def test_list_filters_searches_and_sorts(as_, sales, customers, records, where, q, sort, names):
    with as_(sales) as session:
        found = records(session, "customers.customer")
        assert [c["name"] for c in found.list(where, q, sort)] == names
        assert found.count(where, q) == len(names)


def test_filters_understand_the_words_for_now_and_me(as_, sales, passes, customer, records):
    with as_(sales) as session:
        offers = records(session, "offers.offer", reader="offers")
        kept = offers.create({"customer": customer["id"], "valid_until": session.today()})
        offers.create({"customer": customer["id"], "valid_until": "2020-01-01"})
        sent = offers.update(kept["id"], {"sent_at": "2020-06-01T00:00:00Z"})
        assert sent["sent_at"].year == 2020
        for where, found in (
            ({"valid_until": {"gte": "today"}}, 1),
            ({"valid_until": {"lt": "year_start"}}, 1),
            ({"valid_until": {"in": ["today", "2020-01-01"]}}, 2),
            ({"created_at": {"gte": "week_start", "lte": "now"}}, 2),
            ({"sent_at": {"gte": "month_start"}}, 0),
            ({"owner": "me"}, 2),
            ({"created_by": {"ne": "me"}}, 0),
            ({"notes": "today"}, 0),
        ):
            assert offers.count(where) == found, where
        counted = offers.aggregate([{"op": "count"}], where={"created_at": {"gte": "today"}})
        assert counted == [{"count": 2}]
    with as_(passes.admin("Ida")) as session:
        assert records(session, "offers.offer").count({"owner": "me"}) == 0
    words = {(kind, word) for kind, known in WHERE_KEYWORDS.items() for word in known}
    assert set(session.words()) == words


@pytest.mark.parametrize(
    ("where", "q", "fixed", "kind", "results"),
    [
        (None, None, None, "list.viewed", 4),
        ({}, None, {"city": "Köln"}, "list.viewed", 2),
        ({"city": "Bonn"}, None, None, "list.filtered", 1),
        ({"name": {"contains": "müller"}}, None, {"city": "Köln"}, "list.filtered", 2),
        ({"city": "Köln"}, "bäckerei", None, "search", 1),
    ],
)
def test_a_list_step_says_what_was_asked_and_how_much_came(
    as_, sales, customers, records, steps, where, q, fixed, kind, results
):
    steps.clear()
    with as_(sales) as session:
        found = records(session, "customers.customer").list(where, q, "name", fixed=fixed)
    assert len(found) == results
    (step,) = steps
    assert (step.type, step.attrs) == (
        kind,
        {"where": where or None, "q": q, "sort": "name", "results": results, "reader": None},
    )


def test_list_pages_and_finds(as_, sales, customers, records):
    with as_(sales) as session:
        found = records(session, "customers.customer")
        page = found.list(sort="name", limit=2, offset=1)
        assert [c["name"] for c in page] == ["Bäckerei Müller", "Müller GmbH"]
        assert len(found.list(limit=100_000)) == 4
        assert found.find({"city": "Bonn"})["name"] == "Schmidt & Söhne"
        assert found.find({"city": "Hamburg"}) is None
        ids = [c["id"] for c in customers[:2]]
        assert {c["id"] for c in found.list({"id": {"in": ids}})} == set(ids)
        assert [c["id"] for c in found.list({"owner": sales.id}, limit=1)]


# A page that is not full is its own total: a record a job commits between the page and the
# count can then never make the total promise a record the page does not hold.
@pytest.mark.parametrize(
    ("where", "limit", "offset", "shown", "total", "counted"),
    [
        (None, 2, 0, 2, 4, True),
        (None, 10, 0, 4, 4, False),
        (None, 10, 3, 1, 4, False),
        ({"city": "Hamburg"}, 2, 0, 0, 0, False),
        (None, 2, 10, 0, 4, True),
    ],
)
def test_a_page_and_its_total_agree(
    as_, sales, customers, records, monkeypatch, where, limit, offset, shown, total, counted
):
    with as_(sales) as session:
        found = records(session, "customers.customer")
        asked: list[bool] = []
        count = found.count
        monkeypatch.setattr(found, "count", lambda *given: asked.append(True) or count(*given))
        items, said = found.page(where, limit=limit, offset=offset)
    assert (len(items), said, bool(asked)) == (shown, total, counted)


@pytest.mark.parametrize(
    ("where", "sort", "field", "message"),
    [
        ({"colour": "rot"}, "name", "colour", "Das Feld „colour“ gibt es hier nicht."),
        ({"city": {"like": "K%"}}, "name", "city", "Den Vergleich „like“ gibt es nicht."),
        ({"city": {"in": "Köln"}}, "name", "city", "„in“ braucht eine Liste von Werten für „Ort“."),
        ({"city": {"gt": None}}, "name", "city", "Für „Ort“ fehlt der Wert zum Vergleichen."),
        ({"city": {"null": "ja"}}, "name", "city", "„null“ braucht true oder false."),
        ({"contact_count": {"contains": "1"}}, "name", "contact_count",
         "In „Ansprechpartner“ lässt sich nicht nach Text suchen."),
        ({"contact_count": "viele"}, "name", "contact_count",
         "„Ansprechpartner“ muss eine ganze Zahl sein."),
        ("city = 'Köln'", "name", None, "Der Filter muss aus Feldern und Werten bestehen."),
        (None, "colour", "colour", "Das Feld „colour“ gibt es hier nicht."),
        (None, "name; drop table x", "name; drop table x",
         "Das Feld „name; drop table x“ gibt es hier nicht."),
    ],
)  # fmt: skip
def test_list_refuses_what_it_does_not_understand(as_, sales, records, where, sort, field, message):
    with as_(sales) as session, pytest.raises(Invalid) as refused:
        records(session, "customers.customer").list(where, sort=sort)
    assert (refused.value.field, refused.value.message) == (field, message)


def test_expand_adds_the_full_record(as_, sales, customer, offer, records):
    with as_(sales) as session:
        offers = records(session, "offers.offer")
        expanded = offers.get(offer["id"], expand=["customer"])["_expand"]["customer"]
        assert (expanded["name"], expanded["_title"], expanded["_can"]["update"]) == (
            "Müller GmbH",
            "Müller GmbH",
            True,
        )
        assert offers.list(expand=("customer",))[0]["_expand"]["customer"]["id"] == customer["id"]
        with pytest.raises(Invalid) as refused:
            offers.get(offer["id"], expand=["status"])
        assert refused.value.message == "„Status“ lässt sich nicht aufklappen."


@pytest.fixture
def offers_with_lines(as_, sales, customer, records):
    with as_(sales) as session:
        for status, prices in (
            ("draft", [100, 50]),
            ("sent", [1000]),
            ("sent", [200.5]),
            ("accepted", []),
        ):
            made = records(session, "offers.offer").create({"customer": customer["id"]})
            for price in prices:
                records(session, "offers.offer_line").create(
                    {"offer": made["id"], "description": "Posten", "unit_price": price}
                )
            records(session, "offers.offer").update(made["id"], {"status": status})


@pytest.mark.parametrize(
    ("metrics", "group_by", "where", "rows"),
    [
        ([{"op": "count"}], None, None, [{"count": 4}]),
        ([{"op": "count"}, {"op": "sum", "field": "total"}], None, {"status": "sent"},
         [{"count": 2, "sum_total": "1200.50"}]),
        ([{"op": "count"}, {"op": "sum", "field": "total"}], "status", None,
         [{"group": "accepted", "count": 1, "sum_total": "0.00", "title": "Angenommen"},
          {"group": "draft", "count": 1, "sum_total": "150.00", "title": "Entwurf"},
          {"group": "sent", "count": 2, "sum_total": "1200.50", "title": "Gesendet"}]),
        ([{"op": "avg", "field": "total"}, {"op": "min", "field": "total"},
          {"op": "max", "field": "total"}], None, None,
         [{"avg_total": "337.63", "min_total": "0.00", "max_total": "1000.00"}]),
        ([{"op": "sum", "field": "total"}], None, {"status": "declined"}, [{"sum_total": None}]),
    ],
)  # fmt: skip
def test_aggregate(as_, sales, offers_with_lines, records, metrics, group_by, where, rows):
    with as_(sales) as session:
        assert to_json(records(session, "offers.offer").aggregate(metrics, group_by, where)) == rows


@pytest.mark.parametrize(
    ("metrics", "group_by", "message"),
    [
        ([], None, "Es fehlt, was gezählt oder gerechnet werden soll."),
        ([{"op": "median", "field": "total"}], None,
         "Rechnen geht mit count (mit oder ohne Feld) oder mit sum, avg, min, max und einem Feld."),
        ([{"op": "sum"}], None,
         "Rechnen geht mit count (mit oder ohne Feld) oder mit sum, avg, min, max und einem Feld."),
        ([{"op": "sum", "field": "status"}], None, "Mit „Status“ lässt sich so nicht rechnen."),
        ([{"op": "count"}], "colour", "Das Feld „colour“ gibt es hier nicht."),
        ([{"op": "count", "field": "colour"}], None, "Das Feld „colour“ gibt es hier nicht."),
    ],
)  # fmt: skip
def test_aggregate_refuses(as_, sales, records, metrics, group_by, message):
    with as_(sales) as session, pytest.raises(Invalid) as refused:
        records(session, "offers.offer").aggregate(metrics, group_by)
    assert refused.value.message == message


# Money in and out per month and the balance it leaves: each month's sum added to all before it.
def test_a_running_sum_is_the_balance_over_time(as_, sales, customer, records):
    with as_(sales) as session:
        days = (("2027-01-10", [100, 50]), ("2027-01-20", [-30]), ("2027-03-02", [-200]))
        for day, prices in days:
            made = records(session, "offers.offer").create(
                {"customer": customer["id"], "valid_until": day}
            )
            for price in prices:
                records(session, "offers.offer_line").create(
                    {"offer": made["id"], "description": "Posten", "unit_price": price}
                )
        offers = records(session, "offers.offer")
        metrics = [
            {"op": "sum", "field": "total"},
            {"op": "sum", "field": "total", "running": True},
            {"op": "count", "running": True},
        ]
        rows = offers.aggregate(metrics, "valid_until", period="month")
        assert to_json(rows) == [
            {"group": "2027-01-01", "sum_total": "120.00", "running_sum_total": "120.00",
             "running_count": 2},
            {"group": "2027-03-01", "sum_total": "-200.00", "running_sum_total": "-80.00",
             "running_count": 3},
        ]  # fmt: skip


@pytest.mark.parametrize(
    ("metric", "group_by", "period", "sort", "message"),
    [
        ({"op": "sum", "field": "total", "running": True}, None, None, None,
         "Eine laufende Summe läuft über die Zeit: gruppiere nach einem Datum, mit Tag, Woche, "
         "Monat oder Jahr."),
        ({"op": "sum", "field": "total", "running": True}, "status", None, None,
         "Eine laufende Summe läuft über die Zeit: gruppiere nach einem Datum, mit Tag, Woche, "
         "Monat oder Jahr."),
        ({"op": "avg", "field": "total", "running": True}, "valid_until", "month", None,
         "Laufend aufaddieren lassen sich nur count und sum."),
        ({"op": "count", "running": True}, "valid_until", "month", "-running_count",
         "Eine laufende Summe folgt der Zeit; sortieren geht da nicht."),
    ],
)  # fmt: skip
def test_a_running_sum_needs_time(as_, sales, records, metric, group_by, period, sort, message):
    with as_(sales) as session, pytest.raises(Invalid) as refused:
        records(session, "offers.offer").aggregate([metric], group_by, period=period, sort=sort)
    assert refused.value.message == message


def test_numbers_are_never_given_twice(as_, sales, customer, records):
    def create(_: int) -> str:
        with as_(sales) as session:
            return records(session, "offers.offer").create({"customer": customer["id"]})["number"]

    with ThreadPoolExecutor(8) as pool:
        numbers = list(pool.map(create, range(24)))
    assert sorted(numbers) == [f"AN-{YEAR}-{n:04d}" for n in range(1, 25)]


def test_a_number_whose_record_was_not_saved_is_given_again(as_, sales, customer, records):
    with pytest.raises(RuntimeError), as_(sales) as session:
        assert (
            records(session, "offers.offer")
            .create({"customer": customer["id"]})["number"]
            .endswith("0001")
        )
        raise RuntimeError("the request fails after the write")
    with as_(sales) as session:
        assert (
            records(session, "offers.offer")
            .create({"customer": customer["id"]})["number"]
            .endswith("0001")
        )


def test_related_lists_what_points_here(as_, sales, customer, offer, records):
    with as_(sales) as session:
        info = session.setup.schema.entity("customers.customer")
        (group,) = related(session, info, customer["id"])
        assert {k: v for k, v in group.items() if k != "items"} == {
            "module": "offers",
            "entity": "offer",
            "via": "customer",
            "label": "Angebote",
            "total": 1,
        }
        assert [item["id"] for item in group["items"]] == [offer["id"]]
        assert related(session, session.setup.schema.entity("offers.offer"), offer["id"]) == []
        with pytest.raises(NotFound):
            related(session, info, str(uuid4()))


def test_another_modules_records_are_read_only_and_cut_to_what_it_uses(
    as_, sales, customer, offer, records
):
    with as_(sales) as session:
        foreign = records(session, "customers.customer", reader="offers")
        seen = foreign.get(customer["id"])
        assert set(seen) == {"id", "created_at", "created_by", "updated_at", "updated_by", "owner",
                             "email", "_title", "_refs", "_actions", "_can"}  # fmt: skip
        assert seen["_title"] == "Müller GmbH"
        assert [c["id"] for c in foreign.list(sort="-created_at,owner")] == [customer["id"]]
        assert (seen["_actions"], seen["_can"]) == ([], {"update": False, "delete": False})
        assert foreign.list({"email": "info@mueller.example"})[0]["id"] == customer["id"]
        for unused in (lambda: seen["city"], lambda: foreign.list({"city": "Köln"}),
                       lambda: foreign.list(sort="city"),
                       lambda: foreign.aggregate([{"op": "count"}], group_by="city")):  # fmt: skip
            with pytest.raises(ModuleMistake, match=r"list `city` under `uses\.customers"):
                unused()
        with pytest.raises(ModuleMistake, match=r"`customers` has the field `contact_count`"):
            foreign.list({"contact_count": 0})
        for write in (lambda: foreign.create({"name": "X"}), lambda: foreign.delete(customer["id"]),
                      lambda: foreign.update(customer["id"], {"name": "X"})):  # fmt: skip
            with pytest.raises(
                ModuleMistake, match=r"may only read `customers.customer`.*ctx.call"
            ):
                write()
        expanded = records(session, "offers.offer", reader="offers").get(
            offer["id"], expand=["customer"]
        )
        assert set(expanded["_expand"]["customer"]) & {"name", "city", "contact_count"} == set()
        with pytest.raises(ModuleMistake, match=r"may not read `offers\.offer`"):
            records(session, "offers.offer", reader="customers")


def test_writes_leave_events_and_steps(as_, sales, system, customer, records, steps):
    with as_(sales) as session:
        customers = records(session, "customers.customer")
        customers.update(customer["id"], {"city": "Bonn", "name": "Müller GmbH"})
        customers.update(customer["id"], {"city": "Bonn"})
        customers.delete(customer["id"])
    with as_(system) as session:
        events = session.execute(
            "select e.name, e.actor, e.record_id, e.changes, e.record->>'name' as who, "
            "array(select listener from platform.delivery d where d.event_id = e.id) as listeners "
            "from platform.event e order by e.id"
        ).fetchall()
    assert [(e["name"], e["listeners"]) for e in events] == [
        ("customers.customer.created", []),
        ("customers.customer.updated", ["offers:handlers.on_customer_updated"]),
        ("customers.customer.deleted", []),
    ]
    assert {(str(e["actor"]), str(e["record_id"]), e["who"]) for e in events} == {
        (sales.id, customer["id"], "Müller GmbH")
    }
    assert events[0]["changes"]["city"] == {"before": None, "after": "Köln"}
    assert events[1]["changes"] == {"city": {"before": "Köln", "after": "Bonn"}}
    assert events[2]["changes"]["city"] == {"before": "Bonn", "after": None}
    assert [(s.type, s.entity, s.record_id) for s in steps] == [
        ("record.created", "customer", customer["id"]),
        ("record.updated", "customer", customer["id"]),
        ("record.deleted", "customer", customer["id"]),
    ]
    assert steps[1].changes == {"city": {"before": "Köln", "after": "Bonn"}}


def test_events_cannot_be_read_or_forged_by_a_person(as_, sales, customer):
    with as_(sales) as session:
        assert session.execute("select count(*) as n from platform.event").fetchone()["n"] == 0
        assert session.execute("select count(*) as n from platform.mail").fetchone()["n"] == 0
    with pytest.raises(Exception, match="row-level security"), as_(sales) as session:
        session.execute(
            "insert into platform.event (name, module, entity, actor) "
            "values ('x.y.z', 'x', 'y', %s)",
            (str(uuid4()),),
        )


# Without a right to read, a list is empty and a record is not there; without one to change,
# a write is refused in words.
def test_no_right_reads_nothing_and_is_forbidden_to_write(
    as_, passes, grant, customer, offer, records
):
    grant("Lager", "customers.customer", read="all")
    outsider = passes.person("Olaf", positions=("Lager",))
    with as_(outsider) as session:
        offers = records(session, "offers.offer")
        assert (offers.list(), offers.count()) == ([], 0)
        assert offers.aggregate([{"op": "count"}]) == [{"count": 0}]
        with pytest.raises(NotFound):
            offers.get(offer["id"])
        with pytest.raises(Forbidden) as refused:
            records(session, "customers.customer").create({"name": "X"})
        assert refused.value.message == "Du darfst hier keine Kunden anlegen."
        seen = records(session, "customers.customer").get(customer["id"])
        assert seen["_can"] == {"update": False, "delete": False}


def test_a_preview_shows_the_record_as_it_would_be_saved_and_stores_nothing(
    as_, sales, customer, records
):
    with as_(sales) as session:
        offers = records(session, "offers.offer")
        shown = offers.preview({"customer": customer["id"]})
        assert (shown["status"], shown["_refs"]["customer"]["title"]) == ("draft", "Müller GmbH")
        assert offers.count() == 0
        with pytest.raises(Invalid):
            offers.preview({"number": "AN-1"})


# What the module's `on_save` refuses while the form is still typed is said beside the record,
# not as a failure; saving still refuses it.
def test_a_preview_tells_what_on_save_refuses(setup, runtime_pool, sales, customer, records):
    def refuse(session, record, before):
        raise Invalid("Wähl einen Kunden.")

    refusing = replace(setup, saving={"offers.offer": refuse})
    with transaction(runtime_pool, sales.token) as conn:
        offers = records(Session(refusing, Wire(conn, sales.token), sales.token), "offers.offer")
        shown = offers.preview({"customer": customer["id"]})
        assert (shown["_refused"], shown["status"]) == ("Wähl einen Kunden.", "draft")
        with pytest.raises(Invalid, match="Wähl einen Kunden"):
            offers.create({"customer": customer["id"]})
