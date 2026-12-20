from module_platform.sdk import Context, NotAvailable, action

from .wording import cancelled


@action("plan_visit")
def plan_visit(ctx: Context, record: None, params: dict) -> dict:
    customer = ctx.call(
        "customers.create_customer", params={"name": params["name"], "email": params["email"]}
    )
    return ctx.records("visit").create(
        {"customer": customer["id"], "day": params["day"] or ctx.today()}
    )


@action("cancel")
def cancel(ctx: Context, record: dict, params: dict) -> str:
    if record["confirmed"]:
        raise NotAvailable("Ein bestätigter Besuch lässt sich nicht mehr absagen.")
    ctx.records("visit").delete(record["id"])
    return cancelled(record)


@action("tidy")
def tidy(ctx: Context, record: None, params: dict) -> dict:
    return {"visits": ctx.records("visit").count()}
