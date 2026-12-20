from module_platform.sdk import Context, NotAvailable, action


@action("scan")
def scan(ctx: Context, record: None, params: dict) -> str:
    findings = ctx.records("finding")
    hits = ctx.web.search(ctx.settings["terms"], news=True, recency="week")
    new = [hit for hit in hits if findings.find({"url": hit["url"]}) is None]
    for hit in new:
        findings.create({"title": hit["title"], "url": hit["url"], "published": hit["published"]})
    return f"{len(new)} neu"


@action("scan_more")
def scan_more(ctx: Context, record: None, params: dict) -> str:
    for number in range(20):
        ctx.web.search(f"Ausschreibung {number}")
    return "fertig"


@action("weather")
def weather(ctx: Context, record: None, params: dict) -> dict:
    return ctx.web.json(
        "https://api.open-meteo.com/v1/forecast", {"latitude": 50.9, "longitude": 6.9}
    )


@action("read_page")
def read_page(ctx: Context, record: None, params: dict) -> str:
    try:
        page = ctx.web.read(params["url"])
    except NotAvailable as refused:
        return f"nicht gelesen: {refused.message}"
    return f"{page['title']}: {len(page['links'])} Links"


@action("keep_photo")
def keep_photo(ctx: Context, record: dict, params: dict) -> str:
    try:
        picture = ctx.web.image(params["url"])
    except NotAvailable as refused:
        return f"kein Foto: {refused.message}"
    return ctx.files.save(f"Foto.{picture['mime'].split('/')[1]}", picture["data"], record)["name"]


@action("sync_quotes")
def sync_quotes(ctx: Context, record: None, params: dict) -> str:
    quotes = ctx.records("quote")
    listed = ctx.connector("lexware").read(
        "LEXWARE_LIST_VOUCHERS", voucherType="quotation", voucherStatus="any"
    )
    for voucher in listed:
        if quotes.find({"lexware_id": voucher["id"]}) is None:
            quotes.create(
                {"lexware_id": voucher["id"], "number": voucher["voucherNumber"],
                 "total": voucher["totalAmount"]}
            )  # fmt: skip
    return f"{len(listed)} Angebote"


@action("push_quote")
def push_quote(ctx: Context, record: None, params: dict) -> None:
    ctx.connector("lexware").write("LEXWARE_LIST_VOUCHERS", voucherType="quotation")


@action("other_action")
def other_action(ctx: Context, record: None, params: dict) -> None:
    ctx.connector("lexware").read("LEXWARE_LIST_CONTACTS")


@action("tell")
def tell(ctx: Context, record: dict, params: dict) -> str:
    sent = ctx.mail.send(to=params["to"].split(","), subject="Neuer Fund", text=record["title"],
                         about=record)  # fmt: skip
    return f"an {sent}"


@action("write_supplier")
def write_supplier(ctx: Context, record: dict, params: dict) -> str:
    to = params["address"] or params["email"] or record["email"]
    ctx.mail.send(to=to, subject="Lieferschein", text="Bitte prüfen.", about=record)
    return to


@action("read_note")
def read_note(ctx: Context, record: dict, params: dict) -> dict:
    reading = ctx.files.read(
        params["file"],
        "Lies diesen Lieferschein: Nummer, Summe und jede Zeile.",
        {"number": "text", "total": "money", "lines": [{"article": "text", "quantity": "decimal"}]},
    )
    ctx.records("note").update(
        record["id"], {"number": reading["data"]["number"], "total": reading["data"]["total"]}
    )
    return reading


E_INVOICE = {
    "date": "2026-12-04", "delivered": "2026-11-30", "due": "2026-12-18",
    "seller": {"name": "Muster Gartenbau GmbH", "street": "Hauptstr. 1", "zip": "50667",
               "city": "Köln", "vat_id": "DE123456789"},
    "buyer": {"name": "Beispiel Hotel GmbH", "zip": "50668", "city": "Köln"},
    "lines": [{"name": "Pflege", "quantity": 10, "unit": "hour", "price": "58.00", "rate": 19}],
}  # fmt: skip


@action("note_e_invoice")
def note_e_invoice(ctx: Context, record: dict, params: dict) -> dict:
    invoice = E_INVOICE | {"number": params["number"]}
    return ctx.documents.e_invoice.make(params["file"], invoice, about=record, name="RE 1")


@action("note_text")
def note_text(ctx: Context, record: dict, params: dict) -> dict:
    return {"text": ctx.files.text(params["file"])}


# The note as a PDF on the note, sent to its supplier with the PDF attached.
@action("mail_note_pdf")
def mail_note_pdf(ctx: Context, record: dict, params: dict) -> str:
    supplier = ctx.records("supplier").get(record["supplier"])
    document = ctx.documents.new(f"Lieferschein {record['number']}", address=supplier["name"])
    document.text("Anbei der Lieferschein.")
    pdf = ctx.documents.save(document, record, f"Lieferschein {record['number']}")
    ctx.mail.send(to=supplier["email"], subject="Lieferschein", text="Anbei.", about=record,
                  files=[pdf])  # fmt: skip
    return pdf["name"]


@action("research")
def research(ctx: Context, record: None, params: dict) -> str:
    found = ctx.ai.research(
        "Finde eine öffentliche Ausschreibung für Gartenbau in Köln.",
        {"region": "Köln"},
        {"title": "text", "url": "text", "deadline": "date"},
        searches=params.get("searches"),
        reads=1,
    )
    ctx.records("finding").create({"title": found["title"], "url": found["url"]})
    return f"Gefunden: {found['title']} bis {found['deadline']:%d.%m.%Y}"
