from module_platform.sdk import Context, NotAvailable, action


# Counts the trenches of a site two at a time, one step each, as long work does.
@action("recount")
def recount(ctx: Context, record: dict, params: dict) -> object:
    seen = ctx.job.state.get("seen", 0)
    trenches = ctx.records("trench").list(
        where={"site": record["id"]}, sort="id", offset=seen, limit=2
    )
    if record["name"] == "Kaputt":
        raise NotAvailable("Diese Baustelle lässt sich nicht zählen.")
    seen += len(trenches)
    total = ctx.records("trench").count(where={"site": record["id"]})
    ctx.job.progress(seen, total, f"{seen} von {total} Gräben gezählt")
    ctx.records("site").update(record["id"], {"counted": seen})
    if seen < total and not ctx.job.cancelled:
        return ctx.job.again({"seen": seen})
    return f"{seen} Gräben gezählt."


# A report in two steps; the address the person typed is mailed at the end.
@action("report")
def report(ctx: Context, record: dict, params: dict) -> object:
    if not ctx.job.state:
        return ctx.job.again({"written": True})
    ctx.mail.send(to=params["email"], subject="Bericht", text=record["name"], about=record)
    return "Bericht geschickt."


# A button that hands the counting to long work.
@action("count_now")
def count_now(ctx: Context, record: dict, params: dict) -> object:
    ctx.call("recount", record["id"])
    return "Es wird gezählt."
