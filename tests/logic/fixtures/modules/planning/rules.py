from datetime import timedelta

from module_platform.sdk import Context, Invalid, on_save


@on_save("absence")
def count_days(ctx: Context, record: dict, before: dict | None) -> dict | None:
    first, last = record["first_day"], record["last_day"]
    if first is None or last is None or last < first:
        return None
    days = sum((first + timedelta(n)).weekday() < 5 for n in range((last - first).days + 1))
    if days == 0:
        raise Invalid("In diesem Zeitraum liegt kein Arbeitstag.", field="first_day")
    return {"days": days}


@on_save("quote")
def price(ctx: Context, record: dict, before: dict | None) -> None:
    tiers = ctx.system().records("tier").list(sort="-from_quantity", limit=200)
    fitting = next((t for t in tiers if t["from_quantity"] <= record["quantity"]), None)
    if fitting is None:
        raise Invalid("Für diese Menge gibt es keinen Preis.", field="quantity")
    record["unit_price"] = fitting["unit_price"]
    record["reason"] = f"Preisstufe ab {fitting['from_quantity']} Stück"
