# Beyond the organization's database

What module code reaches outside its organization's database, how, and what holds it: the public web, connectors
(Lexware first), reading uploaded files and scans, mail that leaves, the organization's own model. Module code is
written by a model, so assume it careless and sometimes hostile.

## The door

There is one way out of a runtime: **core's door**, `POST /core/outside/{kind}` (`core/outside.py`). Core starts every
slot with `RUNTIME_CORE_URL` and `RUNTIME_OUTSIDE_TOKEN` (a pod gets the token as the secret file `outside-token`):
`<slug>.<role>.<package>.<hmac>`, signed with the organization's secret, so the door knows the organization, whether
the slot is live or the draft, and the package set it runs. For every call the door

1. checks the token (401 otherwise) and that the package set's module declares the use (`mistake`, 422, English,
   raised in module code as `ModuleMistake`);
2. counts the organization's calls (`outside_call` in core's database) against `platform.yaml` `outside.limits` per
   hour and day, and refuses beyond them with a German sentence;
3. asks the service that holds the keys, with core's own token, never handing a key, an address inside a network or
   another organization's data to the runtime;
4. answers `{"answer": …}`, or `{"error": {code, message}}` with a German sentence the person can act on.

Inside the runtime every call is made like a question to the model (`ctx.ai.ask`): the SDK raises `Needed`, the step's
transaction is rolled back, `runtime/outside.py` `answering` asks the door with no transaction open, and the step runs
again and finds the answer. Everything before the call runs twice; a call must come out the same on the second run;
one step makes at most `outside.calls_per_step` different calls (more work fans out: one event or record per item).
Every call is a step of the activity log (`web.searched`, `web.read`, `web.image`, `connector.called`, `file.read`), also a refused
one. A runtime without the door (module tests without fakes, a runtime on its own) refuses every call with a sentence
("… ist hier nicht angeschlossen.") and keeps mail as delivered.

| Kind | SDK | Declared in module.yaml | Behind the door | Key held by |
|---|---|---|---|---|
| `web.search` | `ctx.web.search(q, news=, recency=, limit=)` | `web: {purpose}` | the factory's research `POST /modules/research/search` (own SearXNG) | factory service |
| `web.read` | `ctx.web.read(url)` | `web` | research `POST /modules/research/pages` | — |
| `web.json` | `ctx.web.json(url, params)` | `web` | research `POST /modules/research/data` (JSON only, robots.txt not asked) | — |
| `web.image` | `ctx.web.image(url)` | `web` | research `POST /modules/research/images` (JPEG, PNG, WebP, GIF up to the research service's `max_image_bytes`) | — |
| `connector` | `ctx.connector(name).read(action, **args)`, `.write(…)` | `connectors: {name: {operations, access, purpose}}` | the factory's connector service `POST /v1/linked-accounts/{name}/actions/{action}` | connector service |
| `file.read` | `ctx.files.read(file, task, answer)` | — (the person's rights on the file) | the factory's documents `POST /modules/documents/read` | factory service (model) |
| `mail` | `ctx.mail.send(...)` (queued; the job process hands it on) | `mail: {outside: {purpose}}` for addresses outside the organization | core's mail provider: `capture` or Cloudflare Email Sending | core (`CLOUDFLARE_EMAIL_TOKEN`) |

`ctx.files.text(file)` needs no door: it is the text the job process already read out of a PDF or text file.

**Addresses.** The research service resolves every host, pins the address it connects to and refuses private,
loopback, link-local and metadata networks, also after a redirect (`connectors/destinations.py`); core sends it every
address. Module code imports no network module (`factory/gate.py`).

**Against hostile code** the door is the wall for keys, other organizations, the limits and the declarations of the
package set (a module cannot reach a connector or the web no module of the organization declared). Inside one
organization it is not: module code runs in the runtime's process and can call the door as any of the organization's
modules, and the web is a way to carry out what the runtime may read (a page address can hold data). The hard wall
stays the organization (ARCHITECTURE.md, "Pass").

## Public web

```yaml
web: {purpose: Neue Ausschreibungen im Internet finden}
actions:
  find_tenders:                     # a declared watch: no code
    label: Ausschreibungen suchen
    watch: {setting: terms, news: true, recency: day, entity: finding,
            fields: {title: title, url: url, published: published}, match: url}
schedules:
  - {action: find_tenders, every: day, at: "06:00"}
settings:
  terms: {type: longtext, label: Suchbegriffe}
```

`watch` searches each line of the setting (or the texts under `search`) and keeps every hit whose `match` is not stored
yet as a record; a hit's value that does not fit its field is left out. In code:

```python
hits = ctx.web.search("Ausschreibung Grünpflege Köln", news=True, recency="week")  # [{title, url, snippet, published}]
page = ctx.web.read(hits[0]["url"])                       # {url, title, description, text, links: [{url, text}], published}
weather = ctx.web.json("https://api.open-meteo.com/v1/forecast", {"latitude": 50.94, "longitude": 6.96})
picture = ctx.web.image("https://images.openfoodfacts.org/images/products/400/000/000/0017/front_de.3.200.jpg")
ctx.files.save(f"Foto.{picture['mime'].split('/')[1]}", picture["data"], record)  # {url, mime, data: bytes}
```

The page allows pictures only from its own address (`img-src 'self' data: blob:`): a picture of the web reaches a
screen as a file of a record, kept with `ctx.files.save` and shown with `useFiles` and `FileImage`. Files take JPEG and
PNG (`files.kinds`), so a WebP or GIF picture is fetched but cannot be kept yet. A page's text is cut at `outside.page_chars`; a search answers at most `outside.search_results` hits. The draft reads
the web like the live slot. Pages drawn by JavaScript return little (no rendering reader; Marktradar's price pages stay
out of reach).

## Connectors

```yaml
connectors:
  lexware: {operations: [LEXWARE_LIST_VOUCHERS, LEXWARE_GET_QUOTATION], access: read,
            purpose: Angebote aus Lexware übernehmen}
```

```python
vouchers = ctx.connector("lexware").read("LEXWARE_LIST_VOUCHERS", voucherType="quotation", voucherStatus="any")
```

`operations` are the connector service's own actions (for Lexware its `service.yaml` in the
factory, typed, paged by the service: a paged list comes whole, up to its `max_items`). The SDK
refuses an action the manifest does not list and `.write` without `access: write`; the door refuses the same against
the package set, asks the service which access each action needs (`GET /v1/linked-accounts/services/{name}/actions`,
factory token) and runs only `read` actions with `.read` and `write` actions with `.write`, never a destructive or
unclassified one. **Linking:** the connector service keeps keys per person and links a person's account to a consumer
under a slug. For a module the consumer is the app the module came with (`app-<the app id without dashes>`, read from
`platform.module_app`) and the slug is the connector's name; the door signs that consumer's token itself with the
service's app key and runs the action with one link, as "Who sees what" below says. The platform learns what to offer for linking from the service API (`connectors` of an app in `GET …/apps` and of a change), so it links under the same consumer and slug from the build's preview on. Not linked, switched off, a refused key,
a vanished record, too many records: a German sentence ("Lexware Office ist nicht verbunden. Verbinde es unter
„Verbindungen“."). **The preview** reads (its data is real and only read) and holds every write: `.write` answers „In der
Vorschau schreibt die App nichts nach Lexware Office. Nach der Freigabe klappt das.“ A write outside the draft is made
once per step (the rerun takes its answer), but a handler that is tried again writes again: keep the returned id and
check it first. Lexware's own service is read only.

### Who sees what

A connector is linked either for the whole organization or by one person for themself.

- **For the organization:** the platform keeps the key with the organization as its owner (the connector service's
  person id is the organization's platform id) and links it for the app. Calls run with that link for the system (the
  app's schedules, a sync) and for the people the organization lets use the connector: its admins always, besides
  them whom its admins list (`platform.connector_person`, set with `GET`/`PUT /api/admin/connectors/{name}/people`,
  through the service as `…/access/connectors/{name}/people`). Anyone else gets „Lexware Office ist für eure Firma
  verbunden, aber du bist dafür nicht freigeschaltet. …“.
- **By one person:** calls run with that person's own link and nobody else's; the system has none to use.
- **Records:** `connectors.<name>.fills` names the module's top entities whose records come from the connector. Their
  row policies add `auth.may_use_connector(<name>)` to every rule (the system, admins, the listed people), so whoever
  may not use the connector neither sees nor writes those records, nor their children, in the app, the chat, MCP or an
  export. A view through someone's eyes answers for that person.

## Reading files and scans

```python
reading = ctx.files.read(file_id, "Lies diesen Lieferschein: Nummer, Summe und jede Zeile.",
                         {"number": "text", "total": "money", "lines": [{"article": "text", "quantity": "decimal"}]})
reading["data"], reading["doubts"], reading["needs_review"]      # typed like field values; doubts name the field
text = ctx.files.text(file_id)                                   # the text the job process read (PDF, txt, md, csv)
```

The file must be visible to whoever the step runs for (its audience and the records it is attached to); the bytes go
to the documents service, which reads with the organization's model (it asks the factory for it by the
organization's id). A reading is kept per file and question (`platform.file_reading`), so asking again costs nothing;
its cost counts into the organization's month budget with the model questions. `mode`: `fast`, `standard`, `verified`.
Office files are refused by the documents service; `ctx.files.text` says when a file has no text to read.

## Mail

```python
ctx.mail.send(to="position:Vertrieb", subject="Neue Chance", text="…", about=chance)      # the holders of a position
ctx.mail.send(to=["everyone"], subject=…, text=…)                                          # everyone, never team accounts
ctx.mail.send(to=record["owner"], …)                                                       # a person by id (also a team account)
ctx.mail.send(to=customer["email"], subject=…, text=…, about=offer, files=[kept])          # outside: declared, from the record
ctx.people("Vertrieb")                                                                     # [{id, name, email}] for code
```

and declared on a record action:

```yaml
actions:
  send_note:
    label: Lieferschein schicken
    entity: note
    mail: {to: supplier.email, subject: "Lieferschein {number}", text: "Hallo {supplier}, …", files: true}
```

**From the person's own mailbox.** `mail: {outside: {purpose, sender: person}}` sends every mail of the module to an
address outside the organization from the mailbox of the person who acts (an offer, an invoice to a customer), not
from the platform's address. The person links Outlook or Gmail once under „Verbindungen“ (the connector service,
Composio; core lists both as the app's connectors); `ctx.mail.send` asks the door (`mailbox`) first and stops the
step with „Verbinde zuerst dein Postfach …“ when none is linked; a mail only to invented addresses (below) needs
none, since core keeps it unsent, so a demo's seed runs without a mailbox. Core hands the mail to the connector service as
`OUTLOOK_SEND_EMAIL` or `GMAIL_SEND_EMAIL` with the files as `attachment` (the service uploads them where the
mailbox reads them); the mail carries no link into the platform and ends with „Erstellt mit inferdopt.“. With
`MODULE_PLATFORM_MAIL=capture` it is captured with the sender (`from_person`) like any other.

**Who may receive what (decided):**

- **The organization's people** need no declaration: a person's id, their address, `position:<name>`, `everyone`.
  Positions and everyone leave out team accounts and people switched off. At sending, core checks once more that the
  person still belongs to the organization and, for a mail about a record, may see it (read with their pass, so row
  security decides); otherwise the mail fails with the reason. The mail carries a link into the platform's app frame
  (`{platform}/{language}/apps/{app}?page=/m/{module}/{record screen}/{id}`).
- **Addresses outside the organization** only when the module declares `mail: {outside: {purpose}}` and the address is
  one a person decided on: it stands in an e-mail field of the record the mail is about or of a record it points at
  (read anew with the rights of the step), the person typed it into the action that runs, or an admin set it in one
  of the module's e-mail settings or in the organization's profile (`ctx.organization["email"]`). An address module
  code makes up is refused („An … schickt die App nichts …“).
  Why: the old platform mailed only its people and confirmed list members; the catalog's offers and invoices must
  reach a customer. Tying the address to a record, a person's input or an admin's setting keeps careless code from
  mailing strangers, and every outside mail is counted separately (`outside.limits.mail_outside`, 20 an hour and 100 a
  day per organization), so even hostile code cannot use the platform's sending domain for spam beyond that.
- **Every mail** is one row per recipient in `platform.mail` with the record it is about and, as the timeline shows it,
  its step in the activity log; the sender's name is the organization's, answers go to the person who caused it (else
  the organization's profile e-mail), files go along that the step may see (a PDF `ctx.documents.save` made, a ZIP
  of `ctx.files.zip`, uploads; together at most `mail.attachments_max_bytes`), at most
  `mail.max_recipients` recipients per call. **The preview never sends**: a draft keeps every mail as `held`.
- **Invented addresses** (RFC 2606's domains, as the platform's backend knows them: `.example`, `.test`,
  `.invalid`, `.localhost`, and `example.com`, `example.org`, `example.net` with their subdomains): core hands nothing
  to the mail service and answers so, and the row is kept with status `invented` and the reason („Nicht verschickt:
  Die Adresse ist erfunden, …“). The module's call succeeded: a demo or the Sandbox's seed mails its invented
  customers without failing, and nothing reaches anyone. Such a mail is not counted against the limits.
- **A demo organization** (one with a baseline, `org baseline`: the Sandbox) follows the same rules as every
  other: its seed and its reset write only to invented addresses, which are never sent, and mail to its people goes
  out. Core checks in this order before anything is counted (`core/mail.py` `held`): an invented address is kept as
  `invented` (the call succeeded); else, with outside mail switched off, an address that is no active person's of
  the organization fails with the switch's sentence (the runtime refused it before it was queued). An address a
  person types into an action that is the address of a person of the organization (the presenter's own, a team
  account there) is mail to that person, not outside mail, so it goes out with the switch off too.
- **Switched off** (`platform.yaml` `mail.outside: false`; production's `components/core/platform-config.yaml` sets
  `mail: {outside: false}` for now): mail reaches only the organization's people. A send to any other address is
  refused when it is queued, so the module's step fails with the sentence the person reads („An … geht keine
  E-Mail: An Adressen außerhalb der Firma kann die App noch nichts schicken. …“) and nothing is queued; core refuses
  it once more at the door for any address that is no active person's of the organization (a mail queued before
  the switch fails with that sentence). Mail to people, positions and `everyone` is untouched, and invented addresses
  keep their own way (kept, not sent) whichever way it stands. Core writes the switch into every database it starts
  a slot on (`platform.setting` `mail_outside`), so a change of core's configuration (which restarts core) reaches
  every runtime at once. The architect's map says it is off and a brief that plans `outside.mail` goes back.
  `mail.outside_also` names organizations (core's slug) that mail outside all the same, one by one, before every
  organization may: core writes `true` into theirs and lets their mail through its door.
- **Delivery:** the job process hands each mail to the door; core refusing it fails it with the reason, core or the
  provider not reachable keeps it queued and tries again after `mail.retry_seconds`, then fails it. Core's provider
  (`MODULE_PLATFORM_MAIL`): `capture` writes each mail as a line of `data/orgs/<slug>/mail/sent.jsonl` (development,
  tests), `cloudflare` sends through Cloudflare Email Sending as the platform's backend does,
  from `MODULE_PLATFORM_MAIL_FROM` with the organization's name, `reply_to`, attachments.

## The organization's model and budget

The factory names the model an organization's work uses (since 2026-11-30 the same for every organization) and sends
it with every `PUT /service/organizations/{id}` (`model`, optionally `month_budget_usd`); core refuses a model without a price
(422 at `model`), keeps both on the organization and writes them into its databases (`platform.setting`, scope
`platform`), where `ctx.ai.ask` reads them for every question; until then `platform.yaml` `ai.model` and
`ai.month_budget_usd` hold. The documents service reads with the same choice through the factory. **Accounting:** every
call is priced by the model that answered as the gateway names it (`x-litellm-model-name`, e.g. `vertex_ai/gemini-3.8-flash`
when an `inferdopt-deepseek` call fell back to Gemini), not by the name asked for; a model without a price counts as the
dearest. The activity log keeps both (`model`, `asked_model`). The month budget sums `ai.asked`, `ai.pictured` and `file.read`.

## Team accounts

inferdopt's own people sit silently in customer organizations. `platform.person.team` comes from the platform:
`team: true` on a member of the launch token (for whoever launches) and `team` in `PUT …/people/{person}`. The
people picker (`GET /api/people`), `ctx.people`, `position:` and `everyone` leave them out; they see themselves in the
picker and work in the app like anyone; named by id they are mailed.

## Configuration

Core's environment: `MODULES_SERVICE_URL`, `MODULES_SERVICE_TOKEN` (the factory service's modules), `CONNECTORS_URL`,
`CONNECTORS_APP_KEY`, `CONNECTORS_FACTORY_TOKEN` (the connector service), `MODULE_PLATFORM_MAIL` (`capture` |
`cloudflare`), `MODULE_PLATFORM_MAIL_FROM`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_EMAIL_TOKEN`, `MODULE_PLATFORM_CONVERTER_URL`
(Gotenberg, for `ctx.documents.from_template` and e-invoices), `MODULE_PLATFORM_VALIDATOR_URL` (Mustang behind one
route, `deploy/validator.Dockerfile`; e-invoices are handed out only after it passed them), and `PLATFORM_ISSUER`
for links into the app frame. Each one unset answers that the part is not connected. Tunables: `platform.yaml`
`outside`, `mail`, `ai`, `ai.prices_usd_per_million_tokens`.
