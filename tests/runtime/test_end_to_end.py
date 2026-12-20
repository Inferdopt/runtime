from __future__ import annotations


def test_from_customer_to_sent_offer(api, work, passes, grant, owner_conn, sales):
    customer = api(
        sales,
        "POST",
        "/api/data/customers/customer",
        json={"name": "Müller GmbH", "email": "info@mueller.example"},
    )
    assert customer.status_code == 201
    customer = customer.json()
    offer = api(sales, "POST", "/api/data/offers/offer", json={"customer": customer["id"]}).json()
    assert (offer["status"], offer["total"], offer["_actions"]) == ("draft", "0.00", ["send_offer"])
    for line in (
        {"description": "Beratung", "quantity": 2, "unit_price": "400.00"},
        {"description": "Anfahrt", "unit_price": 50.5},
    ):
        made = api(
            sales, "POST", "/api/data/offers/offer_line", json={"offer": offer["id"], **line}
        )
        assert made.status_code == 201
    address = f"/api/data/offers/offer/{offer['id']}"
    assert api(sales, "GET", address).json()["total"] == "850.50"
    visit = api(sales, "POST", "/api/data/visits/visit", json={"customer": customer["id"]}).json()

    order = {"record_id": offer["id"], "params": {"message": "Anbei unser Angebot."}}
    sent = api(sales, "POST", "/api/actions/offers/send_offer", json=order)
    assert sent.status_code == 200
    assert sent.json()["message"] == "Angebot gesendet."
    assert (sent.json()["record"]["status"], sent.json()["record"]["_actions"]) == ("sent", [])
    assert sent.json()["record"]["sent_at"].endswith("Z")
    again = api(sales, "POST", "/api/actions/offers/send_offer", json=order)
    assert (again.status_code, again.json()["error"]) == (
        409,
        {
            "code": "not_available",
            "message": "„Angebot senden“ geht bei diesem Eintrag gerade nicht.",
        },
    )

    renamed = api(
        sales, "PATCH", f"/api/data/customers/customer/{customer['id']}", json={"name": "Müller AG"}
    )
    assert renamed.json()["_title"] == "Müller AG"
    assert work() > 0
    noted = api(sales, "GET", f"/api/data/visits/visit/{visit['id']}").json()
    assert noted["notes"] == "Heißt jetzt Müller AG, geändert von Anna"
    assert noted["updated_by"] == sales.id
    (mail,) = owner_conn.execute("select * from platform.mail").fetchall()
    assert (mail["recipient"], mail["subject"], mail["text"], mail["status"], mail["sender"]) == (
        "info@mueller.example",
        f"Angebot {offer['number']}",
        "Anbei unser Angebot.",
        "delivered",
        "local",
    )
    assert (mail["about_entity"], str(mail["about_id"])) == ("offers.offer", offer["id"])
    events = owner_conn.execute("select name from platform.event order by id").fetchall()
    assert "offers.offer.sent" in [event["name"] for event in events]
    pending = owner_conn.execute("select 1 from platform.delivery where status <> 'done'")
    assert pending.fetchall() == []

    grant("Innendienst", "offers.offer", read="own", write="own")
    grant("Innendienst", "customers.customer", read="all")
    colleague = passes.person("Ben", positions=("Innendienst",))
    assert api(colleague, "GET", address).status_code == 404
    assert api(colleague, "GET", "/api/data/offers/offer").json() == {"items": [], "total": 0}
    refused = api(colleague, "PATCH", address, json={"notes": "x"})
    assert (refused.status_code, refused.json()["error"]["code"]) == (404, "not_found")

    grant("Betreuung", "customers.customer", read="selected")
    grant("Betreuung", "offers.offer", read="follows:customer")
    keeper = passes.person("Finn", positions=("Betreuung",))
    assert api(keeper, "GET", "/api/data/offers/offer").json()["total"] == 0
    owner_conn.execute(
        "insert into platform.person_selection (person_id, entity, record_id) values (%s, %s, %s)",
        (keeper.id, "customers.customer", customer["id"]),
    )
    seen = api(keeper, "GET", "/api/data/offers/offer", params={"expand": "customer"}).json()
    assert [item["id"] for item in seen["items"]] == [offer["id"]]
    assert seen["items"][0]["_expand"]["customer"]["name"] == "Müller AG"
    assert seen["items"][0]["_can"] == {"update": False, "delete": False}
