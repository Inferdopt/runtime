from module_platform.sdk import Context, on


@on("customers.customer.updated")
def on_customer_updated(ctx: Context, event: dict) -> None:
    ctx.log.info("customer %s changed", event["record"]["id"])
