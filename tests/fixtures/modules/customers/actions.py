from module_platform.sdk import Context, action


@action("create_customer")
def create_customer(ctx: Context, record: None, params: dict) -> dict:
    return ctx.records("customer").create({"name": params["name"], "email": params.get("email")})
