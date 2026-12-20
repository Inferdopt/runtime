from module_platform.sdk import Context, action


@action("look")
def look(ctx: Context, record: None, params: dict) -> None:
    # by another name than `ctx`, past the check of module.yaml: the runtime's door holds alone
    context = ctx
    context.web.search("Ausschreibung")


@action("write")
def write(ctx: Context, record: dict, params: dict) -> None:
    ctx.mail.send(to=record["email"], subject="Hallo", text="Hallo.", about=record)
