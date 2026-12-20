# Module code: `module_platform.sdk`

Everything a module's Python files may import besides the standard library. Handlers are plain synchronous
functions; the runtime calls them inside the transaction of the request or event that triggered them.

```python
from module_platform.sdk import (
    Context, Forbidden, Invalid, NotAvailable, NotFound, Request, Response, action, euro, on, on_save,
    route,
)

@action("send_offer")                          # the name declared in module.yaml
def send_offer(ctx: Context, record: dict, params: dict) -> str | dict | None:
    ...                                        # a str is shown to the person; a dict is returned as `result`

@on("customers.customer.updated")              # declared under events.listens
def on_customer_updated(ctx: Context, event: dict) -> None: ...

@route("GET", "/accept/{token}", public=True)  # served at /public/<module>/accept/{token}; without public: /api/m/<module>/…
def accept(ctx: Context, request: Request, token: str) -> Response: ...

@on_save("absence")                            # declared as `on_save: rules.<function>` on the entity, in rules.py
def complete(ctx: Context, record: dict, before: dict | None) -> dict | None: ...
```

An action declared without `entity` receives `record=None`. The declared `set` values are already applied to
`record` when the handler runs. `params` holds every declared parameter, `None` where none was given, already
checked and typed like fields. An action declared `internal: true` is for code only: `ctx.call`, schedules and
other modules (that `use` it, when it is promised) run it, people are neither shown it nor may they ask for it (404). In a
test, `org.system().action(...)` runs it; an actor made with `org.person(...)` gets `NotFound`, like a person.

The runtime imports `actions.py`, `handlers.py`, `routes.py` and `rules.py`; a module's other files are imported from them as
`from .pricing import net`. The decorators only register. When a module loads, every handler the manifest names
must exist with its decorator and take exactly these arguments (a route: `ctx, request` and its `{…}` parts by
name), and every `@action` and `@on` must be declared in module.yaml; otherwise the module is unavailable and
`/healthz` says why.

How an action runs, in one transaction: the record is locked for the person (404 if they cannot see it, 403 if
they may not change it), `when` must hold (409), `params` are checked (422), `set` is applied (`now`, `today` and
`me` are filled in), the handler runs, the event under `emits` is announced.

## On save

`@on_save("<entity>")` runs inside every write of a record of an own entity (create and update; a person's
request, module code, the system, an action's `set`), after the given values are read and defaults filled in and
before the record is stored. `record` holds every field as it will be stored, `before` the stored record (`None`
when it is new). It returns the fields to set (readonly ones too; computed, `auto` and system fields except
`owner` are refused), or changes `record` and returns `None`; `raise Invalid(text, field=…)` refuses the write
with a 422 at that field. `ctx.person` is who writes; `ctx.system()` reads beyond their rights. Writes of other
records inside it run their own `on_save`; more than four deep is a mistake of the module. It may not ask the
model. What `on_save` computes from other records is not locked against writes at the same moment; a limit that
must hold then is a declared `capacity` rule, or the code reads the record it depends on with `get(id,
lock=True)` first.

A declared rule (module.yaml `rules`) that a write breaks raises `Invalid` with the rule's `message` (or one made
from the labels) at its `field`, in code and over the API alike.

## Events

```python
{
    "id": "0197…", "name": "customers.customer.updated", "time": datetime,   # aware
    "module": "customers", "entity": "customer",
    "record": {"id": "0197…", "name": "Müller AG", …},      # the record right after the step (deleted: right before)
    "changes": {"name": {"before": "Müller GmbH", "after": "Müller AG"}},   # empty for declared events
    "moved": False,     # True: an admin's data move wrote it (docs/API.md, "A data move")
}
```

A record that arrives with a data move (docs/API.md) fires its events like any other, with `moved: True`: a
listener that sets up what a new record starts with (default children, a first message) leaves such a record as it
came, one that keeps figures or flags in step works on it as on any other.

Every create, update and delete announces `<module>.<entity>.created|updated|deleted` by itself; an update that
changes nothing announces nothing. Values are typed like records (`Decimal`, `date`). For another module's event
`record` and `changes` hold only the system fields and the fields the listening module uses (`uses` in its
module.yaml, promised by the other module). A declared event
(`emits`, `ctx.emit`) carries the record as it is stored when it is announced, so after the handler's own
changes. The job process calls each
listener once per event, in its own transaction, as the system (`ctx.person` is `None`, `ctx.actor` is who
caused it). What a handler writes commits together with "delivered"; a handler that raises is tried again
later with nothing of its work kept, and parked after several tries, so write handlers that may run twice.
A change a rollup makes to the parent and children deleted with their parent announce nothing of their own.

An action named under `schedules` in module.yaml is run by the job process when it is due: as the system, with
`record=None`, `ctx.person` and `ctx.actor` `None`, and its parameters' defaults. Each due time runs once; one
missed while nothing ran is made up once when the job process runs again (not once per missed time), a failed run is tried at the next due time. A draft runs no schedules.
In a test, run the action itself: `org.system().action("expire_offers")`.

## Context

| Member | What it gives |
|---|---|
| `ctx.person` | `{"id", "name", "email", "admin"}` of the person asking; `None` in public routes and event handlers |
| `ctx.actor` | In event handlers: `{"id", "name", "email"}` of the person whose step caused the event (`None` when nobody did); after `ctx.system()`: the person asking; else `None` |
| `ctx.records(entity)` | Record access (below). `"offer"` for own entities, `"customers.customer"` for another module's |
| `ctx.call(action, record_id=None, params=None)` | Runs an action with this context's rights: an own one (`"send_offer"`) or another module's that this module uses and that module promises (`"customers.create_customer"`). Returns the dict its handler returned, else the record after the action |
| `ctx.emit(event, record)` | Announces a business fact declared under `events.emits`, e.g. `ctx.emit("offer.accepted", offer)`. Declare it as `{name: offer.accepted, label: Angebot angenommen}` and a record's timeline calls it by that name |
| `ctx.mail.send(to, subject, text, html=None, about=None, files=())` | Queues a mail per recipient and returns how many: `to` is a person's id, an address, `"position:<name>"`, `"everyone"` or a list of these (team accounts left out of positions and everyone); an address outside the organization needs `mail: {outside: …}` in module.yaml and must stand in the `about` record or one it points at, be typed by the person into the running action, or be an admin's e-mail setting or the organization's profile e-mail (docs/OUTSIDE.md, "Mail"). `files`: files of records this step may see, to attach (their ids, or as `ctx.documents.save` and `ctx.files` return them; together at most `mail.attachments_max_bytes`). A missing or malformed `to` raises `Invalid`. In the draft slot nothing leaves |
| `ctx.people(position=None)` | The organization's people as `{id, name, email}` (never team accounts), or the holders of one position |
| `ctx.web` | `search(query, news=False, recency=None, limit=None)`, `read(url)`, `json(url, params=None)`: the public web; needs `web: {purpose}` (below) |
| `ctx.connector(name)` | `read(action, **arguments)`, `write(action, **arguments)`: an outside system's declared actions (below) |
| `ctx.url(path)` | Absolute address of one of this module's public routes: `ctx.url("/accept/abc")` |
| `ctx.settings` | The module's settings as a dict with every key module.yaml declares under `settings`: the stored value, else the default, else `None`, typed like field values (`int`, `Decimal`, `bool`, `date`, `str`); a `file` setting is the id of the organization's own file, else `None` (its `default` is a file of the module, no value) |
| `ctx.organization` | The organization's own profile, every key a `str` (`""` when not filled in): `name street zip city country email phone fax website seat register managing_directors tax_number vat_id bank_name iban bic logo`. `logo` is the id of a picture file (PNG or JPEG) everyone may read, the platform's logo: `ctx.documents.picture(ctx.organization["logo"], width_mm=40)` puts it into a Word template (only when it is not `""`). In a public route read it through `ctx.system()` |
| `ctx.now()`, `ctx.today()` | Aware UTC datetime, date in the organization's time zone |
| `ctx.log` | A `logging.Logger` named after the module |
| `ctx.system()` | A context that acts as the system, for public routes and rules that must look beyond the person's rights |
| `ctx.ai.ask(task, data, answer, max_tokens=None)` | One question to the language model (below) |
| `ctx.ai.research(task, data, answer, searches=None, reads=None, max_tokens=None)` | A question the model answers after it searched the web and read pages on its own (below) |
| `ctx.documents` | `new(title, address="", facts=())` → a `Document` (heading, text, table, totals, images), `save(document, about, name)` → `{"id", "name", "size", "mime"}`; `from_template(template, default, values, about=, name=)` → a PDF from a Word template, `picture(file, width_mm=35, height_mm=None)` a picture among its values (with a height it fits into width × height and keeps its shape); `e_invoice.gaps(invoice)`, `.sums(invoice)`, `.make(file, invoice, about=, name=)` → a PDF as a ZUGFeRD e-invoice (below) |
| `ctx.images` | `render(template, values, about, name, files=None)` → a PNG drawn from a template the module declares (`images:`), kept on the record; `generate(prompt, about, name, aspect="1:1")` → a picture an image model draws from a description, kept on the record (below) |
| `ctx.files` | Files of the records this step may see: the files attached to a record (`list`), files code makes and keeps on a record, the rows of an uploaded table, the text read out of a PDF or text file, fields read out of a photo, scan or PDF (below) |
| `ctx.job` | In the handler of an action declared `long: true`: progress, state, cancel (below); `None` anywhere else |

## Records

```python
offers = ctx.records("offer")
offers.get(id, expand=("customer",))            # dict, raises NotFound
offers.find({"number": "AN-2026-0001"})         # dict or None
offers.list(where=None, q=None, sort="-created_at", limit=50, offset=0, expand=())   # list of dicts
offers.count(where=None, q=None)
offers.aggregate([{"op": "sum", "field": "total"}], group_by="status", where=None, period=None)   # list of dicts
offers.get(id, lock=True)                       # locked until the step ends; needs the right to change it
offers.create({"customer": customer_id})        # dict
offers.update(id, {"status": "sent"})           # dict
offers.delete(id)
```

Records have the shape in [API.md](API.md) (`_title`, `_refs`, `_expand`). `where` uses the same operators as the
API. Money, decimal and percent values are `decimal.Decimal` in Python, dates `date`, datetimes aware `datetime`,
ids `str`. Records of another module are read-only and carry the system fields (`id`, `created_at`, `created_by`,
`updated_at`, `updated_by`, `owner`) and the fields this module lists under `uses`, and can be filtered, sorted
and grouped by these; reaching for another field (`customer["city"]`, a filter on it) raises an error whose sentence
says how to get it (list it under `uses`, or, when the other module does not promise it yet, have a plan widen its
promise); write through `ctx.call`. Every call applies the rights of the context: the asking person's, or the system's in
event handlers and after `ctx.system()`. In a public route nobody is asking, so nothing is visible until the
route uses `ctx.system()`.

- `list` returns at most `limit` records (50 when not given, never more than 200). For all of them, page with
  `offset` over a stable `sort` (`"id"` is the order of creation); for numbers use `count` and `aggregate`.
- Counts, sums and groups are worked out by the database with `count` and `aggregate`, never by loading every
  record (a helper that pages through all of them, `.all()`) and counting in Python: that reads and shapes each
  record with its titles, and a route that did so took 120 to 230 ms instead of a few.

  ```python
  # before: every offer read, only to add up
  open_total = sum(o["total"] or 0 for o in every(ctx.records("offer"), {"status": "sent"}))
  # after: one statement, whatever the number of offers
  [row] = ctx.records("offer").aggregate([{"op": "sum", "field": "total"}], where={"status": "sent"})
  open_total = row["sum_total"] or 0
  ```
- `create` and `update` take only the fields to set. Computed (`formula`, `rollup`) and `auto` fields, `id` and
  the `created_…`/`updated_…` fields are refused, so do not pass a whole record back. `owner` may be set.
- What is wrong with a value raises `Invalid` with a German sentence for the person and the field's name; a
  record that is missing or not visible raises `NotFound`; a write the person has no right to, `Forbidden` (403).
  Left alone they reach the person as they are. A refused write leaves the transaction usable.
- A record that others still reference cannot be deleted (409 `in_use`).
- In `where`, a date field understands `today`, `week_start`, `month_start` and `year_start`, a datetime field
  these and `now`, a person field `me`: `{"valid_until": {"lt": "today"}, "owner": "me"}`. Days are the
  organization's. `me` is the asking person, as the system the person who caused the step; when there is none
  the comparison matches nothing. The same words work as a field's `default` and in an action's `set`.
- A field declared `readonly: true` is filled by module code only: `ctx.records` may set it, a person's own
  request (and an actor in tests) may not (422).
- An entity's `locked_when` closes a record, and every child record under it, for a person's own request (and an
  actor in tests): update, delete, a new child and moving a child there answer 409, `_can` is false. Module code
  is not held back: an action's `set` and handler, event handlers, schedules and routes write closed records.
- A field an admin has hidden from the person is absent from the record, also in the `record` an action handler
  gets. A rule that needs such a field reads the record again through `ctx.system()`.
- `aggregate(..., group_by="due_date", period="week")` groups a date or datetime field by `day week month
  year`; `group` is the period's first day (a datetime's day in the organization's time zone). Rows grouped by a
  reference, person or choice carry `title`.
- `aggregate(..., group_by="customer", sort="-sum_total", limit=10)` keeps the ten groups with the largest figure;
  `aggregate([{"op": "count"}], group_by="hours", ranges=True)` counts a number's records in even ranges (`group`
  where a range starts, `upto` where the next one does; docs/API.md).
- `in` and `not_in` take a list or the values of one field of other records: `{"id": {"not_in": {"entity":
  "contract", "field": "customer", "where": {"status": "active"}}}}` are the customers without an active contract.
  `entity` is an own entity or another module's that this module uses (and the fields it uses); the field must point at records;
  the other records are read with the same rights.
- `get(id, lock=True)` locks the row (`FOR NO KEY UPDATE`) until the step's transaction ends, so that reads and
  writes that depend on it are not overtaken by another step at the same moment.
- What only the module's author can fix (an unknown entity, writing another module's records, an event that is
  not declared) raises an error with an English sentence saying what to change; people see a general message.

## The language model: `ctx.ai.ask`

```python
answer = ctx.ai.ask(
    "Ordne die Beschwerde ein und fasse sie in einem Satz zusammen.",   # the task
    {"text": record["text"]},                                           # what the model reads (JSON or text)
    {"category": ["delivery", "quality", "other"], "summary": "text"},  # each key and its kind
)
profile = ctx.ai.ask("Lies das Profil mit allen Projekten.", page, {"projects": "longtext"}, max_tokens=4000)
```

What the platform adds to the task (`runtime/ai.py` `SYSTEM`): that one JSON object with exactly these keys and
kinds comes back, `null` where the data does not tell, texts written as the task asks (German where it says nothing),
and quoted text, names, numbers and addresses kept exactly as given; it never asks for another tone or a shorter text.
Kinds: `text longtext int decimal money percent bool date`, `texts` (a list of texts), a list of allowed texts (any
texts: names, addresses, „CRM“; an answer in another case is given as listed), or rows: a list with one dict of
kinds (`{"days": [{"weekday": ["Montag", "Dienstag"], "hours": "decimal"}]}`, no rows in rows). The result has every
key, typed like field values (`Decimal`, `date`), `None` where the model could not tell (`[]` for rows and texts). One call through the gateway
(`platform.yaml` `ai`: model, `max_output_tokens`, `attempts`: an answer that does not fit goes back once with the
reason). `max_tokens` gives one question a longer (or shorter) answer than `ai.max_output_tokens`, up to
`ai.max_tokens_most` (4,000); the longest answer it allows is what `ai.call_budget_usd` is checked against, so a
dear model may refuse a long one, and `ai.asked` notes it as `attrs.max_tokens`. A value outside 1 to the ceiling is
a `ModuleMistake`. Allowed in action handlers, event handlers, schedules and routes, not in `on_save`. The runtime never
holds a transaction while the model thinks: the first time a question is met the step's transaction is rolled
back, the model is asked, and the step runs again from the start, now getting the answer. So everything before
the call runs twice and the question must be the same both times (no clock, no random in it); at most
`ai.questions_per_step` different questions per step. A question larger than `ai.max_input_chars`, dearer than
`ai.call_budget_usd`, beyond the organization's `ai.month_budget_usd`, with no model connected, or without a
fitting answer raises `NotAvailable` with a German sentence where `ask` was called; code may catch it and go on.
Every question is written to the activity log (`ai.asked`, with tokens and `cost_usd`), also when it failed.

### The model searches on its own: `ctx.ai.research`

```python
found = ctx.ai.research(
    "Finde neue öffentliche Ausschreibungen für Garten- und Landschaftsbau in unserer Region.",
    {"region": ctx.settings["region"], "known": [f["url"] for f in known]},
    {"title": "text", "url": "text", "deadline": "date", "fits": ["yes", "no"]},
    searches=4, reads=3)
```

For a radar whose quality comes from the model choosing its own searches. The runtime runs a bounded loop with
no transaction open (like `ask`): each turn the model answers one JSON object, a search (`{"search": "…"}`), a page
to read (`{"read": "https://…"}`, from the results) or the answer in the asked shape; searches and pages go
through core's door exactly as `ctx.web.search` and `ctx.web.read` (the module declares `web`, core counts and
checks them, `outside.limits.web`), their text cut to `ai.research.page_chars`. At most `searches` searches and
`reads` pages (default and ceiling `ai.research.searches`/`reads`; more is a `ModuleMistake`), at most
`ai.research.turns` turns and `ai.research.budget_usd` for the whole question; then the model is told to answer.
Every turn is an `ai.asked` step with its cost (`attrs.research_turn`), every call a `web.searched` or `web.read`
step. It counts as one of the step's `ai.questions_per_step`. In module tests `org.model(lambda task, data: …)`
plays the turns (a search, a read, the answer) and `org.web(search=…, pages=…)` the web.

## Documents: `ctx.documents`

```python
document = ctx.documents.new("Angebot AN-2026-0001", address="Muster GmbH\nHauptstr. 1\n50667 Köln",
                             facts=[("Datum", ctx.today()), ("Kunde", customer["name"])])
document.heading("Leistungen").text("Wie besprochen:")
document.table(["Leistung", "Menge", "Betrag"], [[line["description"], line["quantity"], euro(line["amount"])]])
document.totals([("Summe netto", euro(net)), ("Summe brutto", euro(total))])
photos = ctx.files.of(site, photos=True)                              # the record's pictures this step may see
document.images(photos, per_row=3, captions=[f"{p['taken_at']:%d.%m. %H:%M}" for p in photos])
document.image(plan_id, caption="Lageplan", height=90)                  # one picture, at most 90 mm high
kept = ctx.documents.save(document, offer, "Angebot AN-2026-0001")    # attached to the offer
ctx.mail.send(to=customer["email"], subject="Angebot AN-2026-0001", text="Anbei unser Angebot.", about=offer,
              files=[kept])                                             # the PDF goes along
```

A real PDF on A4, with the organization's name and its logo (else its address, phone and mail) as the letterhead,
the address window and facts, and the company's facts in the footer of every page (address and seat; phone, fax,
mail, website; register, managing directors, tax number, VAT id; bank, IBAN, BIC; what is empty is left out), from
`ctx.organization`. Dates, numbers and yes/no are
written the German way; `euro(x)` writes an amount ("1.234,50 €"), and columns of numbers or amounts stand
right-aligned; a table that runs over a page repeats its headings. `save` keeps it as `<name>.pdf` attached to the
record (it shows among the record's files and in its timeline as an upload by whoever ran the step), ready to open,
download or attach to a mail. ReportLab draws it in the runtime with the DejaVu fonts the platform carries
(`module_platform/fonts`, embedded; German, Polish, Hungarian and other Latin letters, ą ę ń ő Ż).

**Pictures**: `images(files, per_row=1, captions=(), height=None)` draws JPEG and PNG files (photos, plans,
sketches) side by side, `per_row` (1 to 6) in a row, each as wide as its share of the line and at most `height` mm
high (one alone: 120 mm, side by side: three quarters of its width), with one caption per picture under it; a row
never breaks over a page and a heading stays with what follows it. `image(file, caption=None, height=None)` is one
picture. `page()` starts what follows on a new page (each day of a bundle). The files are read when the part is added, with the rights of whoever runs the step: a file the person may
not see raises `NotFound`, a file that is no picture `ModuleMistake`. A JPEG is drawn at most
`files.document_pixels` wide for the whole line (a share of it for a share), so a report of forty phone photos
stays a few megabytes; one document holds at most `files.document_images_most` pictures.

### From a Word template: `from_template`

```yaml
settings:                                   # module.yaml: the organization's own template, else the module's
  template: {type: file, label: Vorlage Rechnung (Word), default: templates/rechnung.docx}
```

```python
values = {"number": "1126/64945-30001", "address": ["Hochschule Worms", "Frau Susan Jung"],
          "lines": [{"pos": 1, "name": "Kentia 150 cm", "amount": "39,00"}], "pictures": [
              {"picture": ctx.documents.picture(product["image"], width_mm=35), "caption": "Pos. 1"}]}
kept = ctx.documents.from_template(ctx.settings["template"], "templates/rechnung.docx", values,
                                   about=invoice, name="Rechnung 1126-64945-30001")
```

A Word file (`.docx`) whose placeholders are Jinja (docxtpl): `{{ number }}`, a paragraph per item with
`{%p for line in address %}` … `{%p endfor %}`, a table row per item with `{%tr for line in lines %}` …
`{%tr endfor %}`. `template` is a file the organization uploaded (a setting of type `file`); without one the module's
own file `default` (a path in its folder) is filled. Name that file as the setting's `default` too (the check
refuses a path that is no file in the module's folder): then the settings page offers „Vorlage herunterladen“, the
file in use, to change in Word and upload again, and „Mitgelieferte Vorlage nehmen“ back from an own one; the call
still names it, since `ctx.settings["template"]` is only the uploaded file's id. The runtime fills it in a Jinja sandbox (a template that
reaches into Python, or a placeholder that does not fit, raises `Invalid` with what to check in Word); core's
converter (Gotenberg's LibreOffice, `MODULE_PLATFORM_CONVERTER_URL`) makes the PDF through the door
(`document.pdf`, counted under `outside.limits.documents`), and it is kept on `about` like `save` keeps one. The
same values give the same file, so the step that runs again finds its PDF. In module tests the PDF is one page
naming the document, and `org.documents()` holds each filled template with its words (`"text"`) to look for.

### Several PDFs in one: `join`

```python
offer_pdf = ctx.documents.save(document, offer, "Angebot AN-2026-0001")
concept = offer["concept"]                                              # a file field: the customer's own PDF
kept = ctx.documents.join([offer_pdf, concept], about=offer, name="Angebot AN-2026-0001 mit Konzept")
ctx.mail.send(to=customer["email"], subject="Ihr Angebot", text="Anbei.", about=offer, files=[kept])
```

One PDF of the given PDFs (their ids, or as `ctx.files` and `ctx.documents` return them), their pages in that order,
kept on `about` as `<name>.pdf` like `save` keeps one; returns `{"id", "name", "size", "mime"}`. The runtime joins
them itself (pypdf), with the rights of whoever runs the step: a file the person may not see raises `NotFound`, one
that is no PDF or is damaged or locked with a password `Invalid` with its name. 1 to `files.join_most` files; the
joined file is kept only up to `files.max_bytes`, like an upload.

## E-invoices: `ctx.documents.e_invoice`

```python
invoice = {
    "number": "RE-2026-0412", "date": "2026-12-04", "delivered": "2026-11-30", "due": "2026-12-18",
    "tax": "standard",                      # how its lines are taxed; a line's own `tax` says otherwise
    "iban": "DE02 1203 0000 0000 2020 51",
    "seller": {"name": "Muster Gartenbau GmbH", "street": "Hauptstr. 1", "zip": "50667", "city": "Köln",
               "vat_id": "DE123456789"},
    "buyer": {"name": "Beispiel Hotel GmbH", "zip": "50668", "city": "Köln"},
    "lines": [{"name": "Pflege Außenanlage", "quantity": 10, "unit": "hour", "price": "58.00", "rate": 19}],
}
gaps = ctx.documents.e_invoice.gaps(invoice)     # [{"field": "seller.vat_id", "text": "Es fehlt …"}]; empty: complete
sums = ctx.documents.e_invoice.sums(invoice)     # {"net", "tax", "total", "due", …} as the e-invoice states them
kept = ctx.documents.e_invoice.make(invoice_pdf, invoice, about=record, name="RE-2026-0412 E-Rechnung")
```

For an invoice that exists as a PDF: the module states what the invoice says, and gets the same pages back as a
ZUGFeRD e-invoice (Factur-X, profile EN 16931): a PDF/A-3 with the XML inside, kept on `about` like `save` keeps
one. The shape of `invoice`, what it must hold and the units a line may name: `module_platform/files/e_invoice.py`
(also `delivered_until`, `payment_terms`, `reference` for a Leitweg-ID, `order`, `bic`, `note`, a seller's
`tax_number` and `email`, a line's `description` and `discount`).

| Key | Says |
|---|---|
| `tax`, and `tax` of a line | `standard` (a `rate` per line, several rates in one invoice), `zero` (0 %, § 12 Abs. 3 UStG), `exempt` (the invoice's `exemption_reason` says why), `small_business` (§ 19 UStG), `reverse_charge` (§ 13b UStG, the buyer's `vat_id`), `intra_community` (delivery within the EU, both VAT ids), `export` (delivery to a third country), `not_taxable` (a service whose place is abroad). `small_business` and `not_taxable` hold for every line |
| `kind`, `corrects` | `credit_note` instead of `invoice`, with positive amounts; the number of the invoice it corrects |
| `currency` | The ISO code when it is not `EUR` |
| `discount`, `prepaid` | An amount off the whole invoice, shared among its tax rows; what was paid before |
| `total` | The gross total the PDF prints: a cent it differs by from rounding line by line becomes the XML's rounding amount, a larger difference is a gap |

`gaps` and `sums` are worked out in the runtime and cost nothing: show the gaps as questions, and state the PDF's
`total`, because the XML is the part that counts. `e_invoice.ibans(text)` are the valid IBANs a text prints: take
the IBAN from `ctx.files.text` of the PDF where a reading of its picture got a digit wrong. `make` raises `Invalid` with the gaps of an incomplete invoice or for a file that
is no PDF. Core does the rest through the door (`document.e_invoice`, counted under `outside.limits.documents`):
the converter makes the PDF a PDF/A-3b, core writes the XML and puts it inside, and the validator (Mustang:
veraPDF and the EN 16931 rules, `MODULE_PLATFORM_VALIDATOR_URL`) must pass the result, else `NotAvailable` says
what failed and nothing is kept. In module
tests the result is one page naming the document, and `org.documents()` holds each stated `invoice`.

## Pictures from a template: `ctx.images`

```yaml
images:                                    # module.yaml: pictures the platform draws
  teaser:
    label: Teaserbild
    width: 1200
    height: 1200
    background: "#0e1b34"
    parts:                                 # drawn in this order
      - {shape: ellipse, x: 620, y: -420, width: 1000, height: 1000, color: "{accent}", opacity: 0.13}
      - {text: "{area}", x: 90, y: 96, size: 36, bold: true, color: "#0e1b34", badge: "{accent}"}
      - {text: "{headline}", x: 90, y: 520, width: 1010, height: 480, size: 112, min_size: 40, bold: true,
         color: "#ffffff"}
      - {shape: line, x: 90, y: 1070, x2: 1110, y2: 1070, stroke: 2, color: "#ffffff", opacity: 0.18}
      - {text: "{company}", x: 610, y: 1094, width: 500, size: 30, align: right, color: "#c4cfe4"}
      - {image: logo, x: 900, y: 230, width: 200, height: 200}
```

```python
kept = ctx.images.render("teaser", {"headline": post["image_text"], "area": "ERP", "company": "Musterfirma GmbH",
                                    "accent": "#f2a541"}, post, "Teaser Montag", files={"logo": logo_id})
ctx.records("post").update(post["id"], {"image": kept["id"]})       # a photo field shows it
```

A part is a `shape` (`rect` with `radius`, `ellipse`, `line` to `x2`, `y2`; filled, or an outline with `stroke`), a
`text` (wrapped to its `width`, made smaller from `size` down to `min_size` until it fits its `height` and `lines`,
`align`, `bold`, a pill behind it in the colour `badge`) or an `image` (a JPEG or PNG the code gives under that name,
`fit: contain` whole or `cover` filling its box). Coordinates and sizes are pixels; `opacity` lays a part over the
ones before it. A colour is `#rrggbb` or `{name}`, a text may hold `{name}`: the values the code gives (a missing one,
or a missing file, is a `ModuleMistake`). The platform draws it with Pillow in the DejaVu fonts (every Latin letter,
ą ę ń ő Ż), no model: the same values give the same picture. `render` keeps it as `<name>.png` on the record, with the
rights of whoever runs the step, and returns `{"id", "name", "size", "mime"}`; a picture is at most
`files.drawn_pixels` wide and high.

## Pictures from a description: `ctx.images.generate`

```python
photo = ctx.images.generate(f"Ein Foto aus dem Arbeitsalltag: {post['image_idea']}. Kein Text im Bild.", post,
                            "Foto Montag")                     # {"id", "name", "size", "mime"}, a PNG on the post
kept = ctx.images.render("teaser", values, post, "Teaser Montag", files={"photo": photo["id"]})
```

An image model (`ai.pictures.model`, Gemini Flash Image on Vertex AI in the EU, through the model gateway's
`/v1/images/generations`) draws the picture; `aspect` is one of `ai.pictures.aspects` (1:1, 4:5, 16:9, 9:16, 3:2,
2:3), the description at most `ai.pictures.prompt_max_chars` characters. Like a question it is asked with no
transaction open, in actions, event handlers, schedules and routes (never in `on_save`), counts as one of the step's
`ai.questions_per_step`, is refused when the organization's month budget is used up, and is written to the activity
log (`ai.pictured`, with tokens and `cost_usd`; one square picture costs about 0.034 USD). The same description in
the same step is drawn once; in the next step it is drawn anew. No image model, a used-up budget or no picture raise
`NotAvailable` with a German sentence: keep a way without the picture (a teaser drawn from shapes and text). In
module tests `org.pictures(width, height)` stands in for the image model (every picture a plain PNG) and returns the
list of `{"prompt", "aspect"}`; without it the picture is `NotAvailable`.

## Files: `ctx.files`

```python
ctx.files.save("Bericht.txt", "Alles erledigt.", site)               # bytes or text; the ending says the kind
ctx.files.spreadsheet("Aufmaß", ["Graben", "Länge"], [["R1", Decimal("12.5")]], site, sheet="Rohrbuch")
ctx.files.csv("Export", ["Nr", "Name"], rows, site, separator=";")   # 1234,5 and 31.12.2026, UTF-8 for Excel
ctx.files.zip("Unterlagen", [pdf, photo["id"]], site)                # files the context may see
rows = ctx.files.rows(file_id)    # an uploaded CSV or xlsx: [{"Nummer": "B-1", "Beginn": datetime(…)}, …]
grid = ctx.files.grid(file_id)    # the same file line by line as it stands ([["Debitor", None, …], …]): a printed report
text = ctx.files.text(file_id)    # the words of a PDF or text file, also right after its upload
kept = ctx.files.of(site)         # the record's files the context may see, newest first
photos = ctx.files.of(site, photos=True)     # only its pictures (JPEG, PNG)
info = ctx.files.info(file_id)               # one file: name, kind, size, a photo's size, when (and where) taken
ctx.files.workbook("Rohrbuch", [{"name": "Gräben", "cells": {"A1": {"value": "Graben", "bold": True},
                    "B9": {"value": "=SUM(B2:B8)", "format": "0.00"}}, "widths": {"A": 24}}], site)
                                  # also fonts, fills, borders, heights, print setup: see below
export = ctx.files.csv("Monat", columns, rows, None)   # no record: the person's alone; an action returning it
                                                         # hands it to them for download at once
```

`of(about, photos=False)` gives `{"id", "name", "mime", "size", "width", "height", "taken_at", "uploaded_at",
"uploaded_by", "about", …}` per file of the record (uploads, photos of a gallery, what code kept there); with
`photos=True` only pictures (JPEG, PNG). A module that declares `photos: {position: <why, in German>}` also gets
`latitude` and `longitude` (degrees) for a photo whose camera wrote where it was taken; the platform keeps that out
of the photo itself (docs/API.md, "Files").

`save`, `spreadsheet`, `csv` and `zip` return `{"id", "name", "size", "mime"}` of the file kept on `about` (a record
from `ctx.records`). Every member names a file by its id or as these return it (or a record's files list it). The
kinds are `platform.yaml` `files.kinds`. `text` raises `NotAvailable` while the file is still being read and for a
file without text of its own (a photo, a scan: `ctx.files.read` below reads those). Excel files keep numbers and days as such (moments in the organization's time).
Everything is read and kept with the context's rights. The person's own import of a file needs no code: `import:`
on the entity (docs/API.md, "Import").

`workbook(name, sheets, about, font=None)` writes a sheet the way a person laid it out by hand, down to its print
setup. `font` is the workbook's own font (`{"name": "Arial", "size": 10}`): every cell that names none has it, and a
cell's font takes what it leaves out from it. Each sheet is a dict; every key is optional, and an unknown key or value
is a mistake of the module, never silently dropped:

```python
HEAD = {"font": {"size": 12, "bold": True}, "fill": "C0C0C0", "border": "medium"}
{
    "name": "Dienstag 08.12",                         # at most 31 characters, without []:*?/\
    "cells": {
        "B2": {"value": "Ofen I", **HEAD},            # a style is a dict the module builds once and spreads
        "D5": {"value": 0.02835, "format": "0.0000", "align": {"horizontal": "center"}},
        "E5": {"value": "=D5*H5", "format": "#,##0.00", "border": {"left": "hair", "bottom": "thin"}},
        "F5": {"value": "40 P", "font": {"size": 16, "italic": True, "colour": "FF0000"}, "fill": "F2F2F2"},
        "A9": 4,                                      # a bare value: the workbook's font, no other style
    },
    "widths": {"A": 2.71, "F": 28.57},               # in characters, as Excel shows them
    "heights": {4: 5.25, 5: 20.25},                  # in points
    "hidden": {"rows": [22, 23], "columns": ["N"]},
    "merged": ["B1:E1"],
    "freeze": "A4",                                   # rows above and columns left of it stay in sight
    "view": {"zoom": 70, "zeros": False},             # zeros False: a cell that is 0 shows nothing
    "print": {
        "area": "A1:M113", "landscape": True, "paper": "A4",      # paper: A3, A4, A5 or letter
        "fit": (1, 1),                                # on one page wide and one tall; 0: as many as it needs
        "margins": {"left": 0.5, "right": 0.5, "top": 1.3, "bottom": 1.5, "header": 1, "footer": 0.5},  # cm
        "header": {"left": "&A", "center": {"text": "Tagesprogramm", "font": "Arial,Fett", "size": 14},
                   "right": "&D &T"},
        "footer": {"left": "Verteiler: Lager 1x", "right": "&F"},
        "gridlines": True, "centered": True,          # the grid printed; the page centred both ways
    },
}
```

A cell's `font` knows `name`, `size`, `bold`, `italic` and `colour`; `bold: True` beside `value` is short for a
bold font. `fill` is one colour, `colour` and `fill` six hex digits. `border` is one style for all four sides or a
dict of `left`, `right`, `top`, `bottom`, each `hair`, `thin`, `medium`, `thick`, `double`, `dotted` or `dashed`
(Excel's names). `align` knows `horizontal` (`left`, `center`, `right`), `vertical` (`top`, `center`, `bottom`) and
`wrap`. `format` is Excel's number format. In a header's or footer's text `&A` is the sheet's name, `&D` and `&T`
the day and time of printing, `&F` the file's name and `&P` the page.

## Long work: `long: true` and `ctx.job`

```python
@action("recount")                                   # module.yaml: long: true, handler: actions.recount
def recount(ctx: Context, record: dict, params: dict) -> object:
    seen = ctx.job.state.get("seen", 0)
    batch = ctx.records("trench").list(where={"site": record["id"]}, sort="id", offset=seen, limit=50)
    ...                                              # the work of one step
    seen += len(batch)
    ctx.job.progress(seen, total, f"{seen} von {total} Gräben gezählt")
    if len(batch) == 50 and not ctx.job.cancelled:
        return ctx.job.again({"seen": seen})          # called again, in a new transaction
    return f"{seen} Gräben gezählt."                  # the end: a sentence, or a dict as `result`
```

A person who presses the button gets an answer at once; the job process runs the handler as that person, one call
per step, each in a transaction of its own with the limits of event handlers (`events.handler_timeout_ms`): what a
step wrote commits together with its progress and the state for the next step, so a job process that stops in the
middle loses only the step it was in, which the next one runs again from the state it was handed. Keep a step to
seconds and pass on in `again(state)` where to go on. `ctx.job.progress(done, total=None, text=None)` is what the
person's screen shows; `ctx.job.cancelled` is true once they pressed „Abbrechen“ (the work stops before its next
step either way). Started again for the same person and record with the same params while it still waits, it joins
that work; while it runs, only a person's own click joins it (also through `ctx.call` in that click), and a listener's
or a schedule's start waits as new work, since the running work may have read already what that start is about. A
refusal (`Invalid`, `NotAvailable`, …) ends the work with its sentence; `set` applies when it
starts; the declared `watch`, `mail` and event follow its last step. An address the person typed into the action's
form may be mailed then, as in an action that is not long. In a test, `person.action(...)` starts it and
`org.deliver_events()` runs its steps; `org.jobs()` lists the work with its status and message.

## Beyond the database: `ctx.web`, `ctx.connector`, `ctx.files.read`

Each of these goes through core's door (docs/OUTSIDE.md) and, like `ctx.ai.ask`, never while the step holds a
transaction: the step runs again with the answer, so the call must come out the same both times; at most
`outside.calls_per_step` different calls per step; not in `on_save`. A refusal (not connected, a limit reached, a page
that cannot be read, Lexware not linked) raises `NotAvailable` with a German sentence; code may catch it. Calling what
module.yaml does not declare raises an error for the author.

```python
hits = ctx.web.search("Ausschreibung Grünpflege", news=True, recency="week")   # [{title, url, snippet, published}]
page = ctx.web.read(hits[0]["url"])              # {url, title, description, text, links: [{url, text}], published}
data = ctx.web.json("https://api.open-meteo.com/v1/forecast", {"latitude": 50.9, "longitude": 6.9})
picture = ctx.web.image("https://images.example/front.jpg")    # {url, mime, data: bytes}; JPEG, PNG, WebP, GIF
ctx.files.save(f"Foto.{picture['mime'].split('/')[1]}", picture["data"], record)   # the screen shows its own files
quotes = ctx.connector("lexware").read("LEXWARE_LIST_VOUCHERS", voucherType="quotation", voucherStatus="any")
reading = ctx.files.read(file_id, "Lies den Lieferschein.", {"number": "text", "total": "money",
                                                              "lines": [{"article": "text", "quantity": "decimal"}]})
```

`ctx.files.read` answers `{"data", "doubts": [{field, kind, note}], "needs_review"}`, typed like `ctx.ai.ask` (a value
that does not fit is `None`), kept per file and question; its cost counts into the month budget. Building blocks do
the common cases without code: `watch` (search the web and keep what is new as records) and `mail` (a mail about the
record), ARCHITECTURE.md "Building blocks".

## Request and Response

`Request`: `method`, `path`, `query` (dict), `headers` (dict), `json()` (parsed body or `None`), `form()` (dict).
`Response.html(text, status=200)`, `Response.json(data, status=200)`, `Response.redirect(url)`.
A route may also return a dict (sent as JSON), a str (sent as HTML) or `None` (204). `headers` never contain the
pass or cookies; `form()` holds the text fields of a posted form. A body may have up to 1 MB. Whatever a route
answers is served without scripts (forms, styles and images work; `nosniff`, whatever its type), so a page asks
with a form and answers with a redirect. Of its own headers a `Response` carries only `Location`,
`Content-Disposition` and `Cache-Control`; any other one is a mistake of the module (500).
An error raised in a public route reaches a browser as a small page with the sentence.

## Errors

`raise Invalid("Bitte gib eine E-Mail-Adresse an.", field="email")` → 422, shown at the field.
`raise NotAvailable("Das Angebot wurde schon gesendet.")` → 409. `NotFound` → 404.
Any other exception rolls the transaction back and shows a general message; the details go to the log.

## Tests

A module's `tests/` use the pytest plugin `module_platform.sdk.testing`:

```python
def test_send_marks_the_offer_sent(org):                 # a fresh organization with this module and what it requires
    sales = org.person(positions=["Vertrieb"])
    customer = sales.records("customers.customer").create({"name": "Müller GmbH", "email": "info@mueller.example"})
    offer = sales.records("offer").create({"customer": customer["id"]})
    sales.action("send_offer", offer["id"])
    assert sales.records("offer").get(offer["id"])["status"] == "sent"
    assert org.mails()[0]["to"] == "info@mueller.example"
```

`org.admin()`, `org.person(positions=[...], name=...)`, `org.get(path)` / `org.post(path, json)` for routes,
`org.deliver_events()` to run pending event handlers and steps of long work, `org.jobs()`, `org.mails()`,
`org.settings(scope, **values)` for a module's settings or (scope `organization`) the company's profile,
`org.model(answer)` in place of the language model, `org.web(search=, pages=, data=, images=)` (images: address to bytes), `org.connector(name,
answers)` and `org.reading(answer, doubts=)` in place of the web, an outside system and the documents service
(each returns the list the calls land in), `org.photo()` for a JPEG and `org.pdf(text)` for a PDF to upload; an actor's `upload(name, content,
about)`, `files(record)` and `text(file_id)` (the words of a kept PDF or text file), and an admin's
`moved(entity)`, records as a data move writes them (their events say `moved: True`).

Run them from the folder that holds `modules/` and `capabilities/` (the catalog, or an organization repository):

```
python -m pytest -p module_platform.sdk.testing modules/offers/tests
```

with the interpreter that has `module_platform` installed (in this repository `.venv/bin/python`) and PostgreSQL
running (`make db`; another server: `MODULE_PLATFORM_ADMIN_DSN`). From elsewhere add `--modules-root <folder>`.
The plugin takes its databases from an organization of its own (`mt_<n>`, `provision.module_test_organization`):
core makes it for every run of the gate and hands over only its owner's and runtime's addresses
(`MODULE_PLATFORM_TEST_OWNER`, `MODULE_PLATFORM_TEST_RUNTIME`), never the admin's; the owner may create databases (a
copy per test) and nothing else. Run by hand, the plugin makes one itself with the admin's address and drops it at
the end.
The module under test is the one whose `tests/` folder the file is in; it, the modules that provide what it
requires and the modules it uses are loaded, nothing else.

- `org` is a fresh organization per test: no records, no people; its positions are the names the loaded modules'
  `rights` propose (it has none of its own yet, so every name becomes one). `org.person(positions=[...], name="Anna")` and `org.admin()` create a person and return an actor (`email=` gives the person an address of your choice, for code that looks at `ctx.person["email"]`; otherwise an invented one on `example.test`);
  `--positions '{"Geschäftsführung": "Disponent"}'` gives the organization's names for a catalog module's
  positions, so a Disponent also holds Geschäftsführung there (the factory's test runs pass the organization's);
  `org.system()` is the actor without a person (what a public route does after `ctx.system()`).
- An actor has `id`, `records(entity)` as in module code but with the person's own view (all fields they may see,
  of every loaded module), `action(name, record_id=None, params=None)` returning `{"record", "message",
  "result"?}` (`"offers.send_offer"` runs another module's action), `get(path)` / `post(path, json)` for the
  module's signed-in routes, and `meta()`, what the shell is told for them (docs/API.md, "Meta"): the navigation
  entries their positions give them (`positions` on a navigation item or entry), the screens, `can` per entity.
  A screen left out of someone's navigation still opens for them; test what they may read with `records`. Each
  call is one request and commits by itself.
- `org.get(path)` / `org.post(path, json)` call the public routes with the path as written in `@route`. They
  return the response as it is (`status_code`, `text`, `json()`, `headers`); redirects are not followed.
- `org.deliver_events()` does what the job process would do now, until nothing is left; it fails the test when
  a handler raised. `org.mails()` lists the mails queued so far, oldest first: `to`, `subject`, `text`, `html`,
  `status` (`queued`, then `delivered`), `about_entity`, `about_id`, `module`.
- `org.settings("leave", days_per_year=25)` stores what an admin would set; `org.settings("organization",
  name="Muster GmbH")` fills the profile `ctx.organization` and documents read.
- `org.model({"category": "quality"})` answers every `ctx.ai.ask` with that answer (or `org.model(lambda task,
  data: {...})`); it returns the list the questions land in, each `{"task", "data", "max_tokens"}`. Documents are kept in the
  test's own folder.
