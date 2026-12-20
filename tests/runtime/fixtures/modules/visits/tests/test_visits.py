import pytest

from module_platform.sdk import NotAvailable, NotFound


def test_planning_creates_the_customer_and_the_visit(org):
    sales = org.person(positions=["Vertrieb"], name="Anna")
    done = sales.action(
        "plan_visit", params={"name": "Müller GmbH", "email": "info@mueller.example"}
    )
    visit = sales.records("visit").get(done["result"]["id"])
    assert visit["_refs"]["customer"]["title"] == "Müller GmbH"
    assert sales.records("customers.customer").count() == 1


def test_confirming_by_link_sends_a_mail(org):
    sales = org.person(positions=["Vertrieb"])
    customer = sales.records("customers.customer").create(
        {"name": "Müller", "email": "m@mueller.example"}
    )
    visit = sales.records("visit").create({"customer": customer["id"], "code": "abc"})
    assert "Besuch am" in org.get("/confirm/abc").text
    assert (
        org.post("/confirm/abc").headers["location"]
        == "http://testserver/public/visits/confirm/abc"
    )
    org.deliver_events()
    assert sales.records("visit").get(visit["id"])["confirmed"] is True
    assert [(m["to"], m["status"]) for m in org.mails()] == [("m@mueller.example", "delivered")]
    assert sales.get("/mine").json()["person"] == "Person"
    with pytest.raises(NotAvailable):
        sales.action("cancel", visit["id"])


def test_a_new_organization_is_empty(org):
    assert org.admin().records("visit").list() == []
    assert org.admin().meta()["modules"]["visits"]["entities"]["visit"]["can"]["read"] is True
    assert org.mails() == []


def test_the_system_and_other_modules_actions(org):
    sales = org.person(positions=["Vertrieb"])
    customer = sales.action("customers.create_customer", params={"name": "Müller"})["result"]
    visit = sales.records("visit").create({"customer": customer["id"]})
    confirmed = org.system().action("confirm", visit["id"])["record"]
    assert (confirmed["confirmed"], confirmed["host"]) == (True, None)


def test_an_internal_action_is_for_code_not_for_people(org):
    sales = org.person(positions=["Vertrieb"])
    with pytest.raises(NotFound):
        sales.action("tidy")
    assert org.system().action("tidy")["result"] == {"visits": 0}
