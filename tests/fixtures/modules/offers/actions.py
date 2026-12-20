from module_platform.sdk import Context, action


@action("send_offer")
def send_offer(ctx: Context, record: dict, params: dict) -> str:
    customer = ctx.records("customers.customer").get(record["customer"])
    ctx.mail.send(
        to=customer["email"],
        subject=f"Angebot {record['number']}",
        text=params.get("message") or f"Guten Tag, anbei unser Angebot {record['number']}.",
        about=record,
    )
    return "Angebot gesendet."


@action("expire_offers")
def expire_offers(ctx: Context, record: None, params: dict) -> None:
    offers = ctx.records("offer")
    overdue = {"status": "sent", "valid_until": {"lt": ctx.today().isoformat()}}
    for offer in offers.list(where=overdue):
        offers.update(offer["id"], {"status": "declined"})
