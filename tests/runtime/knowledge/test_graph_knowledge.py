from __future__ import annotations

import psycopg
import pytest
from foundation_support import Signed

from module_platform.data.errors import Forbidden, NotFound
from module_platform.database.pool import transaction
from module_platform.graph import access, knowledge
from module_platform.graph.knowledge import Ref, split

EVERYONE = {"anna", "bob", "carla", "boss", "system"}
OFFER = "id = 'entity:offers.offer' returning id"
NODE = "insert into graph.node (id, kind, layer, label) values"
LONG = "Erster Satz mit einigen Worten. Zweiter Satz mit noch mehr Worten. Dritter Satz am Ende."


@pytest.mark.parametrize(
    ("text", "size", "most", "passages"),
    [
        ("Eins.\n\nZwei.\n\n\n  Drei.", 100, 200, ["Eins.\n\nZwei.\n\nDrei."]),
        ("Eins.\n\nZwei.\n\nDrei.", 12, 200, ["Eins.\n\nZwei.", "Drei."]),
        ("Eins.\n \t\nZwei.", 5, 200, ["Eins.", "Zwei."]),
        (LONG, 40, 70, ["Erster Satz mit einigen Worten. Zweiter Satz mit noch mehr Worten.",
                        "Dritter Satz am Ende."]),
        ("ein sehr langes wort" * 3, 10, 25, ["ein sehr langes wortein", "sehr langes wortein sehr",
                                              "langes wort"]),
        ("x" * 25, 10, 10, ["x" * 10, "x" * 10, "x" * 5]),
        ("   \n\n  ", 10, 20, []),
    ],
)  # fmt: skip
def test_a_text_is_cut_at_paragraphs_then_sentences_then_words(text, size, most, passages):
    assert split(text, size, most) == passages


def visible_to(runtime_pool, signed, node):
    with transaction(runtime_pool, signed.token) as conn:
        found = [
            conn.execute(f"select 1 from {source} where id = %s", (node,)).fetchone() is not None
            for source in ("graph.node", "graph.visible_node")
        ]
    assert found[0] == found[1]
    return found[0]


@pytest.mark.parametrize(
    ("audience", "readers"),
    [
        (None, EVERYONE),
        ("everyone", EVERYONE),
        ("me", {"anna", "boss", "system"}),
        ({"positions": ["Buchhaltung"]}, {"anna", "carla", "boss", "system"}),
        ({"people": ["bob"]}, {"anna", "bob", "boss", "system"}),
        ({"positions": ["Buchhaltung"], "people": ["bob"]}, EVERYONE),
    ],
)  # fmt: skip
def test_knowledge_is_read_by_its_audience(
    as_, runtime_pool, passes, sales, bob, boss, system, audience, readers
):
    carla = passes.person("Carla", positions=("Buchhaltung",))
    people = {"anna": sales, "bob": bob, "carla": carla, "boss": boss, "system": system}
    if isinstance(audience, dict) and "people" in audience:
        audience = audience | {"people": [people[name].id for name in audience["people"]]}
    with as_(sales) as session:
        node = knowledge.add(
            session, "insight", "Umsatz im Herbst", "Mehr als im Sommer.", audience=audience
        )
    assert {name for name, who in people.items() if visible_to(runtime_pool, who, node)} == readers
    assert not visible_to(runtime_pool, Signed(passes.sign(), None), node)


def test_edges_show_when_both_ends_do(as_, runtime_pool, sales, bob):
    with as_(sales) as session:
        source = knowledge.add(
            session, "conversation", "Gespräch", "Über den Herbst.", audience="me"
        )
        derived = knowledge.add(
            session, "insight", "Erkenntnis", "Es wird Winter.", derived_from=[source]
        )
    seen = {}
    for name, who in (("anna", sales), ("bob", bob)):
        with transaction(runtime_pool, who.token) as conn:
            rows = conn.execute("select kind from graph.edge where src = %s order by 1", (derived,))
            seen[name] = [row["kind"] for row in rows]
    assert seen == {"anna": ["authored_by", "derived_from"], "bob": ["authored_by"]}


@pytest.mark.parametrize(
    ("who", "statement"),
    [
        ("sales", f"{NODE} ('note:x', 'note', 'knowledge', 'x')"),
        ("boss", f"{NODE} ('note:x', 'note', 'knowledge', 'x')"),
        ("system", f"{NODE} ('entity:x.y', 'entity', 'structure', 'x')"),
        ("system", "insert into graph.edge (src, dst, kind) select id, id, 'owns' from graph.node"),
        ("boss", f"update graph.node set label = 'Anders' where {OFFER}"),
        ("system", f"delete from graph.node where {OFFER}"),
        ("sales", f"update graph.node set curated = '{{\"rules\": []}}' where {OFFER}"),
        ("sales", "insert into graph.version (publish_id, structure, diff) values ('x', '1', '1')"),
    ],
)  # fmt: skip
def test_only_the_platforms_own_ways_write_the_graph(
    request, runtime_pool, structure, who, statement
):
    refused = False
    try:
        with transaction(runtime_pool, request.getfixturevalue(who).token) as conn:
            refused = conn.execute(statement).rowcount == 0
    except psycopg.errors.InsufficientPrivilege:
        refused = True
    assert refused


def test_knowledge_about_a_record_follows_the_record(as_, sales, bob, boss, grant, passes, offer):
    grant("Lager", "customers.customer", read="all")
    lager = passes.person("Lars", positions=("Lager",))
    with as_(sales) as session:
        about_offer = knowledge.add(
            session, "note", "Notiz", "Preis geht.", about=[Ref("offers.offer", offer["id"])]
        )
        both = [Ref("offers.offer", offer["id"]), Ref("customers.customer", offer["customer"])]
        about_both = knowledge.add(session, "note", "Notiz", "Für beide.", about=both)
    nodes = [about_offer, about_both, f"record:offers.offer:{offer['id']}",
             f"record:customers.customer:{offer['customer']}"]  # fmt: skip
    seen = {}
    for name, who in (("anna", sales), ("lars", lager), ("bob", bob), ("boss", boss)):
        with as_(who) as session:
            seen[name] = [node in access.visible(session, nodes) for node in nodes]
    assert seen == {
        "anna": [True, True, True, True],
        "lars": [False, True, False, True],
        "bob": [False, False, False, False],
        "boss": [True, True, True, True],
    }


@pytest.mark.parametrize(
    ("who", "about", "error"),
    [("bob", "offer", NotFound), ("sales", "nothing", NotFound), ("viewer", "offer", Forbidden)],
)
def test_knowledge_is_tied_only_to_what_its_author_sees(
    request, as_, passes, boss, sales, offer, who, about, error
):
    signed = passes.view_as(boss, sales) if who == "viewer" else request.getfixturevalue(who)
    record = offer["id"] if about == "offer" else "0197b6a2-0000-7000-8000-000000000000"
    with as_(signed) as session, pytest.raises(error):
        knowledge.add(session, "note", "Notiz", "Text", about=[Ref("offers.offer", record)])


def mentions(owner_conn, node):
    rows = owner_conn.execute(
        "select r.label from graph.edge e join graph.node r on r.id = e.dst "
        "where e.kind = 'mentions' and e.src = %s order by 1",
        (node,),
    )
    return [row["label"] for row in rows]


@pytest.mark.parametrize(
    ("text", "named"),
    [
        ("Die Müller GmbH hat angerufen.", ["Müller GmbH"]),
        ("Rückruf von MÜLLER\nGmbH und der Abc AG.", ["Müller GmbH"]),
        ("(Müller GmbH)", ["Müller GmbH"]),
        ("Die Müller GmbHs und die Obermüller GmbH sind andere.", []),
        ("Bei Müller war niemand.", []),
        ("Die Bäckerei Öz liefert an die Müller GmbH.", ["Bäckerei Öz", "Müller GmbH"]),
    ],
)
def test_a_note_is_linked_to_the_customers_it_names(
    as_, sales, records, owner_conn, customer, text, named
):
    with as_(sales) as session:
        for name in ("Bäckerei Öz", "Abc"):
            records(session, "customers.customer").create({"name": name})
        note = knowledge.add(session, "note", "Notiz", text)
    assert mentions(owner_conn, note) == named


def test_a_new_or_renamed_customer_is_found_in_what_is_already_known(
    ask, work, sales, owner_conn, mueller
):
    note = ask(sales, "POST", "/api/notes", json={"text": "Schmidt AG und Schmitt KG fragen an."})
    schmidt = ask(sales, "POST", "/api/data/customers/customer", json={"name": "Schmidt AG"})
    work()
    assert mentions(owner_conn, note["id"]) == ["Schmidt AG"]
    ask(
        sales, "PATCH", f"/api/data/customers/customer/{mueller['id']}", json={"name": "Schmitt KG"}
    )
    work()
    assert mentions(owner_conn, note["id"]) == ["Schmidt AG", "Schmitt KG"]
    assert owner_conn.execute("select count(*) as n from graph.task").fetchone()["n"] == 0

    ask(
        sales, "PATCH", f"/api/data/customers/customer/{schmidt['id']}", json={"name": "Schmidt SE"}
    )
    ask(sales, "DELETE", f"/api/data/customers/customer/{mueller['id']}")
    work()
    nodes = owner_conn.execute(
        "select label, props ? 'deleted' as gone from graph.node where kind = 'record' order by 1"
    ).fetchall()
    assert nodes == [{"label": "Schmidt SE", "gone": False}, {"label": "Schmitt KG", "gone": True}]


def test_a_task_that_fails_is_tried_again_and_then_parked(runtime, work, system, owner_conn):
    with runtime.session(system.token) as session:
        knowledge.queue(session, "read_file", "0197b6a2-0000-7000-8000-000000000000")
    tries = len(runtime.settings.events.retry_seconds) + 1
    for _ in range(tries):
        work()
        owner_conn.execute("update graph.task set due_at = now()")
    task = owner_conn.execute("select attempts, parked, last_error from graph.task").fetchone()
    assert (task["attempts"], task["parked"]) == (tries, True)
    assert task["last_error"].startswith("TypeError")
    assert work() == 0
