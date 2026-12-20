from module_platform.sdk import Context, NotAvailable, action, euro


@action("write_pitch")
def write_pitch(ctx: Context, record: dict, params: dict) -> str:
    asked = {key: record[key] for key in ("subject", "quantity", "unit_price")}
    answer = ctx.ai.ask(
        "Schreib einen Satz für den Kunden zu dieser Anfrage und ordne sie ein.",
        asked,
        {"pitch": "longtext", "category": ["small", "large"]},
    )
    ctx.records("quote").update(record["id"], answer)
    return "Text geschrieben."


@action("describe_quote")
def describe_quote(ctx: Context, record: dict, params: dict) -> str:
    answer = ctx.ai.ask(
        "Beschreib die Anfrage ausführlich.",
        record["subject"],
        {"pitch": "longtext"},
        max_tokens=params.get("tokens"),
    )
    ctx.records("quote").update(record["id"], answer)
    return "Beschrieben."


@action("plan_days")
def plan_days(ctx: Context, record: dict, params: dict) -> dict:
    return ctx.ai.ask(
        "Plane die Woche.",
        record["subject"],
        {
            "days": [{"weekday": ["Montag", "Dienstag"], "hours": "decimal", "note": "text"}],
            "risks": "texts",
            "area": ["CRM", "ERP", "KI-Agenten"],
        },
    )


@action("print_quote")
def print_quote(ctx: Context, record: dict, params: dict) -> dict:
    document = ctx.documents.new(
        f"Angebot {record['subject']}",
        address="Muster & Söhne\nHauptstraße 1\n12345 Musterstadt",
        facts=[("Menge", record["quantity"])],
    )
    document.text("Vielen Dank für die Anfrage <bitte prüfen>.")
    total = record["unit_price"] * record["quantity"]
    document.table(
        ["Leistung", "Menge", "Stückpreis", "Betrag"],
        [[record["subject"], record["quantity"], euro(record["unit_price"]), euro(total)]],
    )
    document.totals([("Summe", euro(total))])
    return ctx.documents.save(document, record, f"Angebot {record['subject']}")


@action("photo_report")
def photo_report(ctx: Context, record: dict, params: dict) -> dict:
    pictures = ctx.files.of(record, photos=True)
    document = ctx.documents.new(f"Fotos {record['subject']}")
    document.images(pictures, per_row=2, captions=[picture["name"] for picture in pictures])
    if params.get("extra"):
        document.page().image(params["extra"], caption="Dazu")
    return ctx.documents.save(document, record, f"Fotos {record['subject']}")


@action("join_papers")
def join_papers(ctx: Context, record: dict, params: dict) -> dict:
    papers = sorted(ctx.files.of(record), key=lambda file: file["name"])
    return ctx.documents.join(papers, about=record, name=f"Mappe {record['subject']}")


@action("draw_teaser")
def draw_teaser(ctx: Context, record: dict, params: dict) -> dict:
    logos = ctx.files.of(record, photos=True)
    values = {
        "headline": record["subject"],
        "area": "ERP",
        "weekday": "Montag",
        "role": "These",
        "hashtags": "#KI #ERP",
        "company": "Żółć & Söhne",
        "accent": "#f2a541",
    }
    if params.get("without"):
        values.pop(params["without"])
    files = {"logo": logos[0]} if logos else {}
    return ctx.images.render("teaser", values, record, "Teaser Montag", files=files)


# A photo the image model draws from the idea, laid under the teaser in the logo's place.
@action("photo_teaser")
def photo_teaser(ctx: Context, record: dict, params: dict) -> dict:
    aspect = params.get("aspect") or "1:1"
    photo = ctx.images.generate(params["prompt"], record, "Foto", aspect=aspect)
    values = {"headline": record["subject"], "area": "ERP", "weekday": "Montag", "role": "These",
              "hashtags": "#KI", "company": "Muster GmbH", "accent": "#f2a541"}  # fmt: skip
    return ctx.images.render("teaser", values, record, "Teaser Montag", files={"logo": photo})


@action("file_info")
def file_info(ctx: Context, record: dict, params: dict) -> dict:
    return ctx.files.info(params["file"])


@action("pipe_book")
def pipe_book(ctx: Context, record: dict, params: dict) -> dict:
    sheets = [
        {
            "name": name,
            "cells": {
                "A1": {"value": f"{name} {record['subject']}", "bold": True},
                "B2": 2.5,
                "B3": 4,
                "B4": {"value": "=SUM(B2:B3)", "bold": True, "format": "0.00"},
            },
            "widths": {"A": 30},
        }
        for name in ("Gräben", "Kabel")
    ]
    return ctx.files.workbook("Rohrbuch", sheets, record)


@action("month_export")
def month_export(ctx: Context, record: None, params: dict) -> dict:
    return ctx.files.csv("Monat", ["Auftrag"], [["Welle"]], None)


@action("sort_quotes")
def sort_quotes(ctx: Context, record: None, params: dict) -> str:
    quotes = ctx.records("quote").list({"category": {"null": True}}, sort="id")
    for quote in quotes:
        try:
            answer = ctx.ai.ask(
                "Ist das eine kleine oder große Anfrage?",
                quote["subject"],
                {"category": ["small", "large"]},
            )
        except NotAvailable:
            continue
        ctx.records("quote").update(quote["id"], answer)
    return f"Eingeordnet: {len(quotes)}"


@action("remind_jobs")
def remind_jobs(ctx: Context, record: None, params: dict) -> str:
    today, to = ctx.today(), ctx.organization["email"]
    jobs = ctx.records("job").list({"day": today}, sort="id")
    if jobs and to:
        text = "\n".join(job["subject"] for job in jobs)
        ctx.mail.send(to=to, subject=f"Aufträge am {today:%d.%m.%Y}", text=text)
    return f"Erinnert: {len(jobs)}"
