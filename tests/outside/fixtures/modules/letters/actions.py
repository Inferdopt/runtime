from contextlib import suppress

from module_platform.sdk import Context, NotAvailable, action, on


@action("print_letter")
def print_letter(ctx: Context, record: dict, params: dict) -> dict:
    values = {"greeting": ctx.settings["greeting"], "name": record["name"]}
    # Lexware notes the printed letter where it is linked
    with suppress(NotAvailable):
        ctx.connector("lexware").write("LEXWARE_MARK_PRINTED", letter=record["id"])
    return ctx.documents.from_template(
        ctx.settings["template"],
        "templates/brief.docx",
        values,
        about=record,
        name=f"Brief an {record['name']}",
    )


@action("copy_letter")
def copy_letter(ctx: Context, record: dict, params: dict) -> dict:
    return ctx.records("letter").create({"name": record["name"]})


@on("letters.letter.sent")
def dispatched(ctx: Context, event: dict) -> None:
    ctx.records("dispatch").create({"letter": event["record"]["id"]})
