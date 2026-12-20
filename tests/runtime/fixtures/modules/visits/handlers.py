from module_platform.sdk import Context, on


@on("customers.customer.updated")
def on_customer_updated(ctx: Context, event: dict) -> None:
    if "name" not in event["changes"]:
        return
    name = event["record"]["name"]
    if name == "Kaputt":
        raise RuntimeError("the handler fails")
    visits = ctx.records("visit")
    for visit in visits.list({"customer": event["record"]["id"]}):
        visits.update(
            visit["id"], {"notes": f"Heißt jetzt {name}, geändert von {ctx.actor['name']}"}
        )


@on("visits.visit.confirmed")
def on_confirmed(ctx: Context, event: dict) -> None:
    visit = ctx.records("visit").get(event["record"]["id"])
    customer = ctx.records("customers.customer").get(visit["customer"])
    ctx.mail.send(
        to=customer["email"],
        subject="Besuch bestätigt",
        text=f"Wir kommen am {event['record']['day']:%d.%m.%Y}.",
        about=visit,
    )
