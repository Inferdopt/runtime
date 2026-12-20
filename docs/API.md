# Runtime API shapes

The routes are listed in [ARCHITECTURE.md](../ARCHITECTURE.md). This file pins the JSON the shell and the runtime
agree on. In the browser every runtime route sits under `/o/{org}/` (live slot) or `/o/{org}/draft/` (draft slot);
core forwards it to the right runtime, which itself serves the routes from `/`. Module routes are
`/api/m/{module}/...` (signed-in) and `/public/{module}/...` (open); see [CORE.md](CORE.md) for the address table.

## Meta

`GET /api/meta`

```json
{
  "organization": {"slug": "sandbox", "name": "Sandbox GmbH"},
  "me": {"id": "…", "name": "Eric", "email": "…", "admin": true, "positions": ["Vertrieb"], "view_as": null},
  "slot": {"name": "a", "role": "live", "package": "3f9a…"},
  "navigation": [
    {"group": "Vertrieb", "items": [{"module": "offers", "screen": "overview", "label": "Übersicht"}]}
  ],
  "modules": {
    "offers": {
      "title": "Angebote", "description": "…", "version": "1.0.0", "state": "ok",
      "entities": {
        "offer": {
          "label": {"one": "Angebot", "many": "Angebote"},
          "parent": null,
          "list_screen": "offers", "record_screen": "offer", "titled_by": ["number"],
          "can": {"read": true, "create": true, "update": true},
          "fields": {
            "number": {"type": "text", "label": "Nummer", "required": true, "readonly": true},
            "customer": {"type": "ref", "label": "Kunde", "required": true, "to": "customers.customer"},
            "status": {"type": "choice", "label": "Status", "default": "draft",
                       "options": [{"value": "draft", "label": "Entwurf"}]}
          }
        }
      },
      "actions": {
        "send_offer": {"label": "Angebot senden", "entity": "offer", "confirm": "…",
                       "params": {"message": {"type": "longtext", "label": "Nachricht"}},
                       "set": {"status": "sent"}}
      },
      "screens": {"offers": {"kind": "list", "entity": "offer", "title": "Angebote", "columns": ["number"]}},
      "settings": false, "has_records": true
    }
  }
}
```

- Everyone signed in gets every module, entity and screen: opening is not reading (ARCHITECTURE.md, "Rights"). A
  module an admin closed to the person (`GET /api/admin/modules`) comes `closed: true`, without navigation and with
  `list_screen`/`record_screen` null, so references into it show as text; its routes answer 403 with a sentence.
  The navigation is cut to the person (below); a screen left out of it still opens. `can.read` says whether the person may read any record of the entity; where it is
  false, lists are empty, counts zero and a record is not found (404), never refused, and the shell shows „Hier
  gibt es für dich noch nichts zu sehen. Wenn du hier etwas brauchst, frag einen Admin.“ in place of the screen.
  `can.create` is false then too, and false wherever the person's rules let them add nothing (`create`,
  ARCHITECTURE.md "Rights"); `can.update` is whether their rules let them change any record of the entity (which
  ones, `_can` of each record says). Hidden fields are left out, as are columns and tiles that use one. A module carries its
  `icon`, `accent` (its own colour, `null` for the platform's) and `settings` (whether this person may change its
  settings: an admin, a manager of its app) and `has_records` (whether the person reads at least one record of one of
  its top-level entities; the shell shows examples where it is false, without asking each list first); a navigation
  item its `icon` and, for a further entry of its module (`navigation.more`), `entry` (that entry's title); a choice
  option its `tone` when the manifest gives one (docs/SCREENS.md, "The look").
- `readonly` is true for `auto`, `formula` and `rollup` fields and for fields declared `readonly: true` (module
  code fills those; writing one by hand answers 422). System fields (`id created_at created_by updated_at
  updated_by owner`) are always in records and never in `fields`.
- `state` is `ok` or `unavailable` (the module failed to load; its screens show a notice). An unavailable module
  has empty `entities`, `actions` and `screens`, keeps its declared navigation items, and is shown to everyone;
  admins also get `reason` (one English line for whoever repairs it). Its data, action
  and module routes answer 503 `unavailable`.
- Screens are the manifest's screens with defaults filled in: a list or board without `title` gets the entity's
  plural, a dashboard the module's title, a record screen always carries `title` (the entity's singular). Every
  top-level entity without a list or record screen gets a derived one, named `<entity>_list` and
  `<entity>_record` (all fields, one section per child entity). Columns, filters, sections and tiles that use a
  field hidden from the person are left out.
- `navigation` is what the manifests declare, groups of the same name merged (a module without a group under `null`), as the person gets it: an item, or a
  further entry (`navigation.more`), that names `positions` only for who holds one of them or a position such a
  name stands for, for admins and for the app's managers (the same rule as an action's `positions`); an item only
  while its screen is in `screens` and reads something the person may read (its entity's `can.read`, or for a
  dashboard any of its parts' entities; a table or custom screen always). Items never carry `positions`. A module
  without `navigation` has no entry there; a module whose navigation leaves the person no item carries
  `unlisted: true` and has no place in the sidebar (the shell lists a module without navigation by its screens, so
  it must know the difference). An unavailable module keeps the declared items its `positions` give the person.
- An entity's `titled_by` names the fields its title is made of (`title: "{number}"`) that the person sees: a list
  that cannot show every column keeps these, so a row always says what it is.
- A field always carries `type` and `label`; `required`, `readonly`, `to` (always `module.entity`), `default`,
  `options`, `help`, `sensitivity`, `images` (a file field that holds a photo), a ref's `where` (what its picker
  offers) and `dates` (a readonly text that shows two date fields as one span; the shell picks the span in one
  calendar and writes both days) only when set. A record screen's
  section carries `photos: true` for a gallery of the record's photos; a board's `card` may name an `image`.
- `me.view_as` is `null`, or the id of the admin who is looking through this person's eyes: `me` is then the
  viewed person, `me.admin` is false and nothing can be written (`_can` and `can.create` are false; a write
  answers 403 "Du siehst gerade nur zu. Ändern kannst du hier nichts.").
- `organization.name` is the name in the organization's profile as it is now (the name the runtime was started
  with until the profile has one), so a rename shows without a restart.
- Actions declared `internal: true` are for other modules and code only: they are not in `actions`, not in a
  record's `_actions`, and `POST /api/actions/…` answers 404 `not_found` for a person who asks for one.
- An action carries its declared `set` (constant values only, `now` left out; `{}` when it has none). The board
  needs it: dragging a card to a column runs the action whose `set` gives the column's value, so its rules and mail
  apply; only a value no action sets is written directly.
- An entity with `parent` lists the link to its parent among its `fields` (type `ref`, named like the parent
  entity). The shell lists children with `where={"<parent>": id}` and creates them with that field set.
- A dashboard carries `charts` beside `tiles` and `lists`:
  `{"title", "entity", "kind": "bar"|"line", "metric", "field"?, "by", "period"?: "day"|"week"|"month"|"year",
  "where"}`; the shell asks `aggregate` with `group_by: by` and `period`. A chart whose fields the person may not
  see is left out (its `split`, a cashflow's `income` and `expense` and a combo's `line` counted). The kinds of
  round one carry `stack`, `limit` and `line` (`{"label", "metric", "field"?, "where"}`), `null` where not set
  (docs/SCREENS.md); a tile carries `look`. Its `create` names entities whose „… anlegen“ the shell draws in its bar where the entity's `can.create`
  holds, before its `actions`, module-level actions drawn as buttons there; the shell draws those the module's
  `actions` hold for the person.
- A calendar screen (`kind: calendar`): `{"entity", "title", "start", "end"?, "group_by"?, "color_by"?, "where"}`.
  The shell lists the records whose `start` is on or before the last shown day and whose `end` (or `start`) is
  on or after the first, beside the screen's `where`: a month of weeks, or with `group_by` two weeks with one row
  per value of that field. `group_by` and `color_by` are `null` when the person may not see the field.
- A table screen (`kind: table`): `{"title", "route", "columns": [{"key", "label", "type"}], "chart"?: {"kind",
  "x", "y": [key]}}`. Its rows are `GET /api/m/{module}{route}` → `{"rows": [{key: value}]}`, values in the
  JSON form of records (amounts as strings, dates `YYYY-MM-DD`).
- A grid screen (`kind: grid`): `{"entity", "title", "rows", "date", "period": "week"|"month", "value": {"metric":
  "sum"|"count", "field"?}, "limit"?, "edit", "where"}`; left out when the person may not see `rows`, `date`, the
  value's field or a field of `where`. Its figures are `GET /api/grid/{module}/{screen}[?period=week|month&start=
  YYYY-MM-DD]` → `{"period": "week", "periods": ["2026-11-30", …], "rows": [{"key": "…", "title": "Clara
  Neumann", "limit": 40, "cells": [{"value": 32, "count": 2, "limit": 40}, …]}]}`: from the period `start` (today
  without it) falls in, `grid.weeks` or `grid.months` periods (their first days); one row per value of `rows`
  (a ref's records the person may read, also without records, at most `grid.rows`, by title; a choice's options;
  then every other value that has records, a missing one as „Ohne <Feld>“), each cell the sum or count of the
  records the person may read whose `date` lies in the period, beside the screen's `where`. `limit` is per week
  (`null` without one or where the row's record holds none); a cell's `limit` is that times the weeks that begin in
  the period. With `edit` the shell writes through the data API: a new record (`rows`, `date` = the period's first
  day, the value's field), or the only record of the cell changed or deleted.
- A custom screen (`kind: custom`): `{"title", "component"}`. A record screen's section carries `component`
  (`null` unless it is a custom panel). The component is a named export of the module's bundle, `GET
  /api/ui/{module}` (below); it draws with the shell's React and `@inferdopt/ui` (docs/SCREENS.md).

## Several reads at once

`POST /api/batch` with `{"requests": [{"path": "/data/offers/offer?limit=50"}, {"path": "/m/outreach/tags"}]}`:
paths under `/api`, each a `GET`, starting with `/`, never `/batch`, at most `runtime.batch_requests` (platform.yaml;
more, or a path that is none, answers 422 `invalid`). The runtime answers them one after another in its own process,
each exactly as if it came alone with the batch's `X-Pass`, `X-Screen`, `X-Session`, `X-Request-Id`, `X-Source` and
`Accept` (its own transaction and rights, a failure in the activity log), so a screen's reads no longer wait on each
other for the runtime's one process. The answer is `200`, `application/x-ndjson`, `Cache-Control: no-store`,
streamed: one line per read as soon as it is answered, in the order asked:

```
{"i": 0, "status": 200, "body": {"items": […], "total": 3}}
{"i": 1, "status": 404, "body": {"error": {"code": "not_found", "message": "Diese Adresse gibt es nicht."}}}
```

`body` is the read's JSON, `null` when it answered nothing (204). A read whose answer is no JSON (a module's
screens, a file) gets `415` and `{"error": {"code": "not_json", …}}`. Core forwards it like any request and sends it
again to a slot that restarts, as it does a `GET` (core/router.py `READS`).

Every JSON answer under `/api/` carries `Cache-Control: no-store` unless its route sets its own (`/api/ui/{module}`
with its package set is kept for a year).

## Start page

`GET /api/start[?week=<module>&rows=<n>]`: for the existing platform's start page (core asks it as the person
through the service, docs/JOIN.md), per module with a `start` block that the person may open (it shows in their
`meta`):

```json
{"stations": [{"module": "jobs",
               "figure": {"value": 6, "text": "6", "label": "geplant"},
               "hint": {"value": 1, "text": "1", "label": "überfällig", "attention": true}}],
 "week": {"module": "jobs", "title": "Einsatzplan", "path": "/m/jobs/plan",
          "days": ["2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"],
          "rows": [{"label": "Süd", "bars": [
                      {"label": "Zaun", "start": "2026-11-22", "end": "2026-11-22", "record": "01a1ffde-…", "path": "/m/jobs/job/01a1ffde-…", "tone": "planned"},
                      {"label": "Lager", "start": "2026-11-18", "end": "2026-11-22", "record": "01a1ffde-…", "path": "/m/jobs/job/01a1ffde-…", "tone": "planned"}]},
                   {"label": "Nord", "bars": [{"label": "Dach", "start": "2026-11-23", "end": "2026-11-24", "record": "01a1ffde-…", "path": "/m/jobs/job/01a1ffde-…", "tone": "planned"}]},
                   {"label": "Ohne Trupp", "bars": [{"label": "Halle", "start": "2026-11-26", "end": "2026-12-01", "record": "01a1ffde-…", "path": "/m/jobs/job/01a1ffde-…", "tone": "planned"}]}],
          "more": 0}}
```

- `figure` and `hint` are counted like the module's dashboard tiles (the same `aggregate`, the person's pass, so
  row security decides): `value` is a number (`null` for `avg min max` over nothing), `text` the value as a tile
  writes it (`12.500`, `1.234,50 €`, `19,5 %`, `–`), `label` the manifest's. A part whose fields the person may
  not see is `null`; a hint whose value is zero or none is `null`; `attention` is true when the manifest says so
  and the value is above zero.
- `week` is `null` without `week`, for a module that is not loaded, has no `calendar` screen or whose first
  calendar the person may not see (as `meta` leaves it out). Otherwise that calendar's records from today (the
  organization's day) for seven days: a record lies in the week when its `start` is on or before the last day
  and its `end` (or its `start`) on or after today, beside the screen's `where`. Rows: with `group_by` one per
  value (its title, the option's label, „Ohne <Feld>“ for none), else one per record (its title); first what
  starts earliest in the week, then what began before it and still runs; at most `rows` rows
  (`data.week_rows`, 4). `more` counts the records of the week that are not shown. A bar carries the record's
  own first and last day (the page cuts them to `days`), its id, its `path` (the record screen of the calendar's
  entity as `meta` names it for this person, `null` without one) and `tone`, the `color_by` value or `null`.
  The week's `path` opens the calendar inside the app.

## Records
## Records

```json
{
  "id": "0197…", "created_at": "2026-11-20T21:04:11Z", "created_by": "…", "updated_at": "…", "updated_by": "…",
  "owner": "…",
  "number": "AN-2026-0001", "customer": "0197…", "status": "draft", "total": "1250.00",
  "_title": "AN-2026-0001",
  "_refs": {"customer": {"entity": "customers.customer", "id": "0197…", "title": "Müller GmbH"},
            "owner": {"entity": "platform.person", "id": "…", "title": "Eric"}},
  "_actions": ["send_offer"],
  "_can": {"update": true, "delete": true}
}
```

- Money, decimal and percent are strings with fixed decimals; dates `YYYY-MM-DD`; datetimes ISO 8601 UTC.
  A percent holds the percentage itself: `"12.50"` is 12,5 %.
- `_refs` names every ref, person and file field's target (title only; a file's title is its name, its entity
  `platform.file`); a target the person may not see is `null`. Every such field has a key, the system fields
  `created_by`, `updated_by` and `owner` included; an empty field's entry is `null` too.
- `_actions` lists the record's actions whose `when` holds now, and only for someone who may change the record.
  `_can` asks the database's own update and delete policies for this row and is false for a record that is
  closed: its entity's `locked_when` holds, or its parent's. A closed record answers a `PATCH` or `DELETE`, and
  a new child under it, with 409 `not_available` ("Angebot ist abgeschlossen und lässt sich nicht mehr ändern.");
  its actions stay available.
- `_locked: true` marks a closed record and every child record under it, so the shell can say in one sentence
  why nothing can be changed; on every other record the key is absent. `_can` is unchanged by it: both are
  false on a closed record anyway, and a record that is not closed may still not be the person's to change.
- `_mark: {"label": "Unter Mindestbestand", "tone": "red"}` is the first of its entity's `marks` whose `when`
  holds, absent on every other record; a mark that reads a field hidden from the person is never given.
- `expand=customer` adds `"_expand": {"customer": {…full record…}}` (`null` when empty or not visible); several
  fields are separated by commas. Only ref fields expand.
- Fields hidden from the person are absent from the record and cannot be filtered, sorted, searched or summed.

`GET /api/data/{module}/{entity}` → `{"items": [record…], "total": 42}`. Query: `q` (text search over the screen's
search fields and the title), `where` (JSON), `sort` (`-created_at`), `limit` (≤ 200), `offset`, `expand`.
`q`: every word must appear in one of the fields, upper or lower case and with or without accents and umlauts
("muller" finds "Müller", as in the graph's search); a ref field among the search fields matches
through the title of the record it points to. `sort` takes several fields (`status,-created_at`). Without `limit`
50 records come back; more than 200 are cut to 200. `screen=<list screen>` adds that screen's own `where` to the
request: it holds together with the person's `where` (AND), also when both name the same field, which one
`where` map cannot say. A name that is not a list screen of this entity answers 422.

A value may be one of the words a manifest's `where` uses: `today`, `week_start`, `month_start`, `year_start`
for a date field, these and `now` for a datetime field, `me` for a person field; the runtime puts in what they
stand for in the organization's time zone, so a dashboard tile's or list's `where` can be sent as it is. `me`
without a person asking matches nothing.

`where` is a map field → value or field → `{op: value}` with `eq ne in not_in lt lte gt gte contains null`:
`{"status": {"in": ["draft", "sent"]}, "total": {"gte": 100}, "customer": "0197…"}`. Keys combine with AND, and
so do several operators on one field: `{"valid_until": {"gte": "2026-11-01", "lte": "2026-11-30"}}`. `in` and
`not_in` take a list, or the values of one field of other records the person may see: `{"id": {"not_in":
{"entity": "contracts.contract", "field": "customer", "where": {"status": "active"}}}}` (an entity of the same
module may be named without its module).

`POST /api/data/{module}/{entity}/series` `{values, field, until}` makes one record per week or month of the snapped
date field `field` (`snap`), from the period `values[field]` is in to the one `until` is in, the other values the
same, at most `data.max_periods`, and answers `{items}` (201). All are made or none: every period a rule refuses is
named with its reason in one 422 („KW 51 · 14.12.–20.12.: … Angelegt ist noch nichts.“).

Values are read leniently on every write and in filters: surrounding spaces go, a number takes a comma
(`"7,5"`), grouping dots and `€`/`%`, a day takes `2026-11-30` or `30.11.2026`, a choice its value or its label
(`"Geplant"`), and a snapped date field keeps the first day of the period given (any day of the week: its Monday).

`POST /api/data/{module}/{entity}/preview` `{values, id?}` answers the record as it would be saved (its defaults and what
the module's `on_save` code fills in, `_refs` for the references) without storing anything: a form shows it while
the person types (only what they typed is sent). What `on_save` refuses (`sdk.Invalid`) comes as `_refused`, its
message, beside the record as typed: a form says it only when it is saved.
`POST /api/actions/{module}/{action}/preview` `{record_id, params?}` runs an action's `preview` (an internal action of the
same record) with the person's rights and answers its result: the action's params filled in and the `file` it made,
shown beside the form before the action runs. Without a `file` param the answer's values alone are the check; a
`readonly` param shows as a plain value, never as an input. The preview gets what is typed so far for the params it
declares itself (they must be the action's own; meta names them `preview_with`), and the dialog asks it again a
moment after one of them changes: the facts follow the month picked.

`POST /api/data/{module}/{entity}` (201) and `PATCH …/{id}` take plain field values and return the record;
`DELETE …/{id}` answers 204. Send only the fields to set: an unknown field, a computed (`formula`, `rollup`) or
`auto` field and every system field except `owner` are refused. Values are read leniently (`"12,50"` for a
number, `www.firma.de` for a url); `""` and `null` empty a field.
Validation failures: HTTP 422, `{"error": {"code": "invalid", "message": "Bitte fülle „Name“ aus.", "field": "name"}}`.
No right: 403 `forbidden`. Not found or not visible: 404 `not_found`. A record still referenced: 409 `in_use`.
A write that breaks a rule the module declares (`rules`) or that its `on_save` code refuses is a 422 `invalid`
with the module's sentence and the field it names.

Every error has this shape; `field` is there when one field is meant.

| Status | `code` | When |
|---|---|---|
| 401 | `unauthenticated` | no pass, or it is forged or expired |
| 403 | `forbidden` | the person sees the record or entity but may not do this; also a hidden field in a write |
| 404 | `not_found` | no such record, entity, action or address, or the person may not see it |
| 409 | `in_use` | deleting a record that others still reference |
| 409 | `not_available` | an action whose `when` does not hold, or that its handler refuses; a change to a closed record |
| 413 | `invalid` | a body for a module route larger than the runtime accepts |
| 422 | `invalid` | a value, a filter or the request itself is wrong |
| 500 | `error` | something broke; the message is general, the details are in the log |
| 503 | `unavailable` | the module did not load, or the database cannot be reached right now |
| 504 | `timeout` | the request ran longer than the runtime allows |

`POST /api/data/{module}/{entity}/aggregate` with
`{"metrics": [{"op": "count"}, {"op": "sum", "field": "total"}], "group_by": "status", "where": {}}` →
`{"rows": [{"group": "sent", "count": 3, "sum_total": "1200.00", "title": "Gesendet"}]}` (`group` absent without
`group_by`). `title` is there for a group by a reference or person (its title) or a choice (the option's label).
`"period": "day"|"week"|"month"|"year"` with a date or datetime `group_by` groups by the period it falls in;
`group` is then the period's first day (`"2026-11-23"` for the week from Monday 23 November).
`op` is `count` or `sum avg min max` with a field; the result's key is `<op>_<field>`. `count` with `id` counts every
record, with another field the records where it is filled, and stands as `count` too unless a plain `count` is asked.
`sum` and `avg` need a number field, `min` and `max` also take dates. Without rows `sum` is `null`. Rows come sorted by group.
`"running": true` on a `count` or `sum` adds each group's figure to all groups before it (a balance), under the key
`running_<op>_<field>` (`running_count`); it needs a date `group_by` with a `period` and takes no `sort`.
`"sort": "-count"` sorts the groups by one of the figures asked (`-`: the largest first; groups without a figure
last), `"limit": 10` keeps the first ones (never more than `max_groups`, platform.yaml). `"ranges": true` with a
number `group_by` (no `period`, no `sort`) counts in even ranges chosen from the lowest and the highest value: a
round step (1, 2, 2.5 or 5 times a power of ten, at least 1 for an `int`) for at most 12 ranges; each row's `group`
is where its range starts and `upto` where the next one does (the last one holds the highest value), every range
there also when empty (`count` 0, other figures `null`), records without a value left out, no rows when none has
one. Sorting, a limit or ranges without `group_by`, a sort by a figure not asked or ranges of anything but a number
answer 422.

## Actions

`POST /api/actions/{module}/{action}` with `{"record_id": "…", "params": {…}}` →
`{"record": {…}, "message": "Angebot gesendet."}`. An action not available now: 409 `not_available`.
`record` is the record after the action; `null` for an action without `entity` or when the action deleted it.
`message` is what the handler said, else `"Erledigt."`. A handler that returns data adds it as `result`.
A handler that returns another record of its module that it made or found and the person may see adds `opens`:
`{"entity": "offers.offer", "id": "…"}`. An action whose event has listeners adds `follows`: the transaction's time,
by the database's clock; what the listeners make is newer.
Running an action needs the right to change its record (403 otherwise); `params` are checked like fields (422).

## Related, timeline, notes, files

`GET /api/records/{module}/{entity}/{id}/related` →
`[{"module": "offers", "entity": "offer", "via": "customer", "label": "Angebote", "total": 3, "items": [record…]}]`
(up to 5 items each; the full list is `GET /api/data/offers/offer?where={"customer": id}`). An entity that could
reference the record but has no such rows yet is listed too, with `total: 0`, so the shell can offer the first one.

`GET /api/records/{module}/{entity}/{id}/timeline` →
`[{"id": "…", "time": "…", "type": "record.updated", "person": {"id": "…", "name": "Eric"} | null,
"text": "Eric hat „Status“ von Entwurf auf Gesendet gestellt"}]`, newest first (the newest 100). `text` is a whole
sentence, ready to show as it is: it names the person, so do not put the name in front again. Types:
`record.created record.updated record.deleted` (also of what belongs to the record: an offer's lines; and
`record.created` of records that point at it: a customer's new offer), `action.run`, `note.added` (`text` ends with
the note itself), `file.uploaded`, `mail.sent` (a mail about the record that left; its address only for whoever sent it and admins, since it may come
from a field hidden from the reader), `event.announced` (what a
module announced about the record, by the label the module declares for it). Only what the person may see:
changes to fields hidden from them, notes and files outside their audience and records they may not read are
left out. And only what the module shows: a change is told for fields that stand on one of the module's screens
(a key the platform writes for a link is not), so a change of nothing else gives no entry.

`POST /api/notes` `{"about": [{"entity": "offers.offer", "id": "…"}], "text": "…", "audience"?}` → 201
`{"id": "note:…", "text", "time", "person": {"id", "name"}, "about": [{"entity", "id"}]}`. `about` may be empty (a
note that belongs to no record). A note shows in the timeline of every record it is about and in search; records
its text names by their whole title are linked by themselves (`mentions`).
`POST /api/files` multipart (`file`, optional `about` JSON: `[{"entity": "offers.offer", "id": "…"}]`, optional
`audience` JSON) → 201 `{"id", "name", "size", "mime"}`. The kinds that may be uploaded and the largest size are in
`platform.yaml` (`files`); anything else is 422 `invalid` with a sentence. A photo (jpg, png) is turned upright
(phones store the turn beside the pixels) and, when its longer side is above `files.photos.max_pixels`, made smaller
(JPEG at `quality`); with `keep_original` the upload as it came is kept beside it. Where a photo was taken (the
camera's GPS data) is read and kept beside the file as `latitude` and `longitude`, and taken out of the kept photo
itself: a JPEG keeps its pixels, only its EXIF segment is written again without the GPS part, so what anyone
downloads, sends on or puts into a PDF never says where it was taken. A photo that cannot be read is
422. `GET /api/files/{id}` sends the file to see in the browser; `?download=1` to save under its name
(`Content-Disposition: attachment`); `?original=1` the photo as it was uploaded (the kept one when there is none,
and for everyone but its uploader and admins: the upload as it came still holds the camera's data). A
page, `text/html` (documents of older versions), comes with a sandbox policy: no scripts, apart from the platform's
own pages. `GET /api/files/{id}/thumbnail` is a photo's small picture (JPEG, `files.photos.thumbnail_pixels` on the
longer side, made once and kept; 404 for a file that is no photo). `GET /api/files/zip?ids=<id>,<id>&name=Fotos`
sends several files as one ZIP named `<name>.zip` (at most `files.zip_most`; same names become „Foto (2).jpg“); a
file the person may not see makes the whole ZIP 404. A record's files are `GET /api/documents?about=offers.offer:<id>`
(below), newest first.

## A data move

An admin (in their own view) may send `X-Move: 1` with `POST`/`PATCH /api/data/…`: read-only fields are then
written as given (a decided claim stays decided, a stamp keeps its day), with every rule and right otherwise; the
step in the activity log carries `attrs.moved` and the record's events `moved: true` (docs/SDK.md, "Events").
Nobody else may (403). `auto` numbers are not taken from a move:
they come from the number range, so moved records are numbered anew unless their number lives in another field.

## Calendar subscriptions

A calendar screen declared with `feed: true` may be subscribed to in a calendar app (Outlook, Google, an iPhone):

| Route | What |
|---|---|
| `POST /api/calendar/{module}/{screen}/feeds` | A subscription of the asking person → 201 `{id, module, screen, created_at, path}`; 404 for a screen without `feed` |
| `GET /api/calendar/feeds` | The person's subscriptions that stand, each with its `path` |
| `DELETE /api/calendar/feeds/{id}` | Revokes one (the person's own; admins anyone's) → 204; its link answers 404 from the next fetch on |
| `GET /api/calendar/{module}/{screen}[?feed=<id>]` | The screen's records the person may see, from `calendar.feed_days_back` days ago on, at most `calendar.feed_events`, as `text/calendar` (RFC 5545: a date field gives whole days, a time field moments in UTC, the record's title as the summary). With `feed` only while that subscription of this person stands |

The shell makes the subscription's link from `path` like every other link (below): core signs it for
`calendar.feed_link_days` and apart from the session it was made in, so the calendar app keeps it; whoever holds it
reads as that person, with their rights as they are at each fetch, and nothing once they are switched off or the
subscription is revoked. Looking through someone else's eyes makes no subscription link.

## Links

What the browser opens by a plain address (`<img src>`, `<a href>`, a new tab, a download) carries no bearer
token, and inside the platform's app frame there is no cookie either. So the shell asks core for a link:
`POST /o/{org}/links` (or `/o/{org}/draft/links`) with the session as for every call, `{"paths":
["/api/files/<id>?download=1", "/api/files/<id>/thumbnail"]}` (at most `core.links_at_once`) → `{"links": {"<path>":
"/o/{org}/api/files/<id>?download=1&link=<token>"}, "expires_at"}`. Only downloads get links: a file, its
thumbnail, a ZIP, a list as a file, a file in a declared layout, a file setting's file (`core/links.py` `DOWNLOADS`);
anything else is 422.

A link stands for the person who asked, in that slot, for that exact address and query, for `core.link_seconds`
(60). Core checks it when it is used, for `GET` and `HEAD` only: signed under a purpose of its own with the
organization's secret (never a pass), not run out, the session it came from not ended, the person still active
here. Then it signs an ordinary pass for the person and forwards the request without the `link` parameter, so the
runtime decides with the person's rights as they are now: a record taken out of their reach, or positions taken
away, answer 404 at once, whatever the link says. A link that ran out, was changed or is used for another address
answers 401 „Dieser Link gilt nicht mehr. Öffne die Datei noch einmal in der App.“. Anyone who holds a link can
use it for its minute (it lies in the browser's history); the shell asks for links when it shows something and
again shortly before they run out (`api.link`, `files/links.ts` `useLink`). Photos open large in the app; a PDF
opens in a new tab (`allow-popups-to-escape-sandbox`), since browsers show no PDF inside a sandboxed frame.

## Files as lists and lists as files

`GET /api/data/{module}/{entity}/export?format=xlsx|csv&screen=&q=&where=&sort=` (through a link) sends the list as
the person sees it: the records their rights and the filters keep (the list screen's own `where` with `screen`,
the person's `q` and `where`), in their order, with every field they see, the screen's columns first; fields hidden
from them are left out. Excel holds numbers as numbers (amounts `#,##0.00 €`, a percent as the share, `0.0%`),
days as days, moments in the organization's time, references by their title, choices by their label, yes and no as
words, with a frozen heading and a filter. CSV is written the German way: `;`, `1234,5`, `31.12.2026`, UTF-8 with
the mark Excel reads. More than `exchange.exports.max_rows` rows is 422 with a sentence asking for a filter. Each
export is a step `list.exported` in the activity log.

`GET /api/exports/{module}/{name}?record=<id>` (a layout with `by`) or `?screen=&q=&where=` (one without) sends a
file in a layout the module declares (`exports:` in module.yaml, ARCHITECTURE.md): exactly its columns, headings,
number and date forms, fixed cells and, for CSV, its separator, decimal mark and encoding. The record named by
`record` must be one the person sees (404 otherwise); a column of a field hidden from the person stays empty. `meta`
lists a module's layouts: `"exports": {"rohrbuch": {"label", "entity", "for": "site" | null, "format"}}` (`for`:
the entity whose record screen offers it).

**Import.** An entity declared with `import:` carries `"import": true` in `meta`. `POST
/api/imports/{module}/{entity}/preview` `{"file": <id of an uploaded CSV or xlsx>, "mapping"?: {"<column number>":
"<field>" | null}}` → `{"file": {"id", "name"}, "rows", "checked", "key": [field], "columns": [{"index", "header",
"samples", "field"}], "fields": [{"name", "label", "type", "required"}], "counts": {"created", "updated",
"unchanged", "refused"}, "lines": [{"line", "outcome", "reason", "field", "cells"}]}`. Without `mapping` the columns
are matched by their headings (a field's label or name, upper or lower case, umlauts and signs aside, „Nr.“ as
„Nummer“, or a heading that holds it); the fields offered are the declared ones, else every field people write, never one hidden from
the person. The first `exchange.imports.checked_rows` rows are written as the person inside the request and taken
back, so `counts` and every refusal say exactly what the import would do (rules, `on_save`, rights, unique values,
a key found twice); `lines` holds the first `shown_rows` and every refused one. Values are read like typed input:
`31.12.2026`, `31.12.26`, `2026-12-31` and Excel's days; `1.234,50 €`, `12,5 %`; `ja`/`nein`/`x`; a choice by its
value or label; a reference by the title of a record the person sees, its id, or a unique text field (a customer
number), refused when two records are called alike. A row with the declared `key` (`import: {key: [number]}`) that
finds a record changes what differs there (`unchanged` when nothing does); a row that leaves the key empty is
added (a new record without a number yet). `POST /api/imports/{module}/{entity}` with the same body starts the import as long work (below) and answers
201 with the job; the job writes `exchange.imports.rows_per_step` rows per step, and its `result` is `{"message",
"counts", "refused": [{"line", "reason", "field"}]}` (at most `refusals_kept`). Someone who may not create records
of the entity gets 403; a file is imported only by whoever may see it (the shell uploads it for its uploader
alone).

## Long work

An action declared `long: true` started by a person answers at once: `{"record", "message": "„Gräben zählen“ läuft. Du
kannst die Seite schließen.", "job": {…}}`. Core sends a pass for that work (`x-job-pass`, lives
`core.job_pass_hours`) with `POST /api/actions/…` and `POST /api/imports/…`; the job process runs the work with it
step by step, so it is done as the person and with their rights (an action called from code, or by the system,
runs as the system acting for the person who caused it). Started again for the same person and record with the same
params while that work still waits, it starts nothing and answers with the work under way: `{"record", "message":
"„Gräben zählen“ läuft schon.", "job": {…}}`; a person's own click (a double click) also joins it while it runs. An
action that is not long answers with `job` too when its code started long work (`ctx.call`), so the button follows it.

`GET /api/jobs?about=<entity>:<id>&module=&open=true` → the work the person started (admins: everyone's), newest
first, at most `events.jobs_listed`; `GET /api/jobs/{id}`; `POST /api/jobs/{id}/cancel` („Abbrechen“; 409 when it
is over). A job: `{"id", "kind": "action" | "import", "module", "name", "label", "about": {"entity", "id"} | null,
"status": "queued" | "running" | "done" | "failed" | "cancelled", "progress": {"done", "total", "text"},
"message", "result", "person": {"id", "name"}, "created_at", "started_at", "finished_at"}`. `message` is the
handler's sentence (or its result's `message`), the refusal's sentence when it failed, „Abgebrochen.“ when it was
stopped. Others' work answers 404. An import is a step `import.started` in the activity log; the end of any long
work a step `job.ended` with its message, on the record's timeline when it was about one.

Who sees a note or a file: when it is tied to records (`about`), whoever may see one of them; and always only its
`audience`: absent or `"everyone"` (everyone in the organization), `"me"` (only the author), or
`{"positions": ["Vertrieb"], "people": ["<person id>"]}`. Admins see everything. Someone who may not see a file
gets 404.

`GET /api/people?q=…&limit=…&offset=…` → `{"items": [{"id", "name", "email"}], "total": 7}`: the people a person
field may name, by name, a page at a time for the shell's people picker.

## Activity

The runtime writes down every data step itself (lists, searches, records viewed, created, changed, deleted,
actions, files, notes, graph questions, and requests that failed). So that a person's steps can be read as one
workflow later, the shell sends with **every** call to the runtime:

| Header | Value |
|---|---|
| `X-Screen` | Where the person is: `<module>/<screen>` (`offers/offer`). A call with this header counts as `ui`, one without as `api`. |
| `X-Session` | An id the shell makes up when it loads (one per browser tab), the same one it sends as `session` below. Without it the sign-in session of the pass is used. |
| `X-Request-Id` | Optional; made up by the runtime when absent. All steps of one call share it. |

An assistant acting for a person sends `X-Source: agent` instead of `X-Screen`.

`GET /api/activity/recent?limit=` → `[{"id", "time", "type", "person": {"id", "name"} | null, "text", "about":
{"entity", "id", "title"} | null}]`: what happened lately in the records the person may see, newest first, in the
sentences of a record's timeline (changes, actions, notes, files; at most `activity.recent_limit`, found among the newest
`activity.recent_scan` steps). Read like a timeline, so an entry about a record, a field, a note or a file the person
may not see is left out; `about` is the record it is about.

`POST /api/activity` `{"session": "…", "events": [{"type": "screen.opened", "time": "…", "module": "offers",
"screen": "offers", "objects": [{"entity": "offers.offer", "id": "…", "role": "subject"}], "attrs": {}}]}` → 204.
For what only the browser knows. Types: `session.started` (the shell loaded; send it with every load, the log
keeps the first of a sign-in), `screen.opened`, `nav.clicked`, `list.filtered` (`attrs`: the filter), `form.opened`, `form.cancelled`. Any other type, or more
than 200 events in one call, is 422 `invalid` and nothing of the call is kept. `time` (ISO 8601) is when it happened; absent,
in the future or older than two days counts as now. `module`, `screen`, `objects` (`role`: `subject` by
default, `parent`, `reference`, `result`) and `attrs` are optional.

## Connectors, module routes, health

`GET /api/connectors` → `[{"connector": "lexware", "definition": {"title": "Lexware Office", "api_version": "v1",
"rate_limit": {"requests": 2, "per_seconds": 1}, "skill": true} | null, "used_by": [{"module": "offers",
"operations": ["quotations.read"], "access": "read", "purpose": "Angebote mit Lexware abgleichen"}]}]`:
what the loaded modules declare, by connector. `definition` is `null` when the runtime knows no checkout of
the connectors or the checkout does not know the connector.

`/api/m/{module}/…` (signed-in) and `/public/{module}/…` (open, any pass ignored) run the module's routes. A route
answers JSON, HTML (served without scripts, apart from the platform's own pages), a redirect (303) or 204. Errors
have the usual shape; on a public route a browser that asks for HTML gets the message as a small page instead.
`GET /api/ui/{module}` (signed in) sends the module's own screens as the platform built them into the package
set (`bundles/<module>.js`, JavaScript; docs/SCREENS.md); 404 when the module has none.

`GET /healthz` (no pass) → `{"status": "ok", "organization": "sandbox", "slot": {"name": "a", "role": "live"},
"package": "3f9a…", "modules": {"offers": {"state": "ok"}, "visits": {"state": "unavailable", "reason": "…"}}}`.
It answers 503 when the database refuses the runtime's system pass (expired, wrong organization; `status` says
so) or cannot be reached (the usual error shape). `GET /healthz?ready=true` also answers 503 while any module is
not `ok`: it is the readiness probe of a runtime pod, which takes requests only once every module loaded.

Every answer of the runtime carries `X-Runtime-Slot: <a|b>`. Core tells by it the runtime's own answers from those
of anything in between (an Ingress without a ready pod answers 503 itself) and strips it before the browser.

## Knowledge graph

`GET /api/graph/search?q=…&kinds=document,record&limit=20` →
`{"results": [{"id": "passage:0197…:3", "kind": "passage", "layer": "knowledge", "label": "Rahmenvertrag Müller.pdf",
"snippet": "… Zahlungsziel <b>30 Tage</b> …", "score": 0.61,
"link": {"kind": "record", "module": "customers", "entity": "customer", "id": "0197…"} }]}`.
One search over everything the person may see: graph text (documents, passages, notes, conversations, structure
labels and meanings), records by their title and by what they say (their text fields, the titles of what they
link to and of what belongs to them: an offer is found by a line's text, a customer by its city), and people by
name (`kind: "person"`), best first. A word may be typed half
(`Zahlungsz`), accents do not matter in texts, and a label that only looks like what was typed (`Rahmenvertag`)
is found too, behind everything that holds the words. `kinds` are kinds of nodes; `document` covers passages, and a
document shows once (itself or its best passage). `snippet` is safe to put into the page as HTML: only `<b>`
around the found words is markup. `link` says where a click leads: a record, a file (`{"kind": "file", "id": …}`), a
screen (`{"kind": "screen", "module": …, "screen": …}`) or an entity's list
(`{"kind": "entity", "module": …, "entity": …}`, for entities, fields and actions of the structure); `null` when
nowhere. A record hit has the id `record:<module>.<entity>:<id>`, which `describe` takes.

`GET /api/graph/describe?id=…` → `{"node": {"id", "kind", "layer", "label", "text", "props", "curated"},
"out": [{"kind": "references", "node": {"id", "kind", "label", "text"?}}], "in": […]}`; `text` is the beginning of a
linked node's own text (a note, a passage, a description). For a record (`record:customers.customer:<id>`) this is
everything known about it in one call: `in` holds the files attached to it, the notes about it and the passages
and notes that name it, and the answer also carries `"record"` (the record as the data API gives it) and
`"related": [{"module", "entity", "via", "label", "total"}]`. Unknown or not visible: 404.
`GET /api/graph/neighbours?id=…&kinds=…&depth=1` (depth 1 to 3), `GET /api/graph/path?from=…&to=…` (the shortest
way, whatever the direction of the edges; empty when there is none), `GET /api/graph/impact?id=…` (for a node of
the structure: everything a change to it would touch: what it consists of, what depends on that, and so on; then
the entities and modules those sit in) → `{"nodes": [{"id", "kind", "label"}], "edges": [{"src", "dst", "kind"}]}`.

`GET /api/graph/map` → the structure layer for the admin's map:
`{"modules": [{"id": "module:offers", "label": "Angebote", "entities": [{"id": "entity:offers.offer",
"label": "Angebote", "fields": 9, "records": 14}]}], "links": [{"src": "entity:offers.offer",
"dst": "entity:customers.customer", "kind": "references", "label": "Kunde"}]}`. `links` are references
(`label`: the field) and what belongs to what (`kind: "owns"`, an offer's lines). Everyone gets the part their
rights cover; `records` only admins. The structure is there after the first publish.

`PATCH /api/graph/nodes/{id}` `{"curated": {"description": "…", "synonyms": ["Offerte"], "rules": ["…"]}}`
(admin) → the node as `describe` gives it: the meaning layer, for nodes of the structure. The three keys replace
what was there; search finds a node by its synonyms and description.
`GET /api/documents?about=<entity>:<id>` → uploaded files the person may see that are attached to the record or
name it in their text (without `about`: all, the newest 100),
`[{"id", "name", "size", "mime", "uploaded_at", "uploaded_by": {"id", "name"}, "width", "height", "taken_at", "original", "state", "about": [{"entity", "id", "title"}], "mentions": […]}]`;
with `about` a record of a module that declares `photos: {position: <why>}` (a plan of the site, a map), a photo
taken where the camera knew also carries `latitude` and `longitude` (degrees). Nowhere else is it told.
`state`: `pending` (its text is being read), `read`, `none` (a kind without text), `unreadable`. `mentions` are
the records its text names, in the shape of `about`.

## Administration (admins, and in part app managers)

Every route here answers 403 `forbidden` to someone who is no admin, and to an admin who is looking through
another person's eyes (`X-View-As`). The database decides the same way: such a pass cannot write the tables
behind these routes either. Someone who manages an app (ARCHITECTURE.md, "Managing an app is not ruling the
organization") may use the routes for people, positions, rules, selections, the rights model, open proposals
and the rights log, and sees and changes there only the entities of the modules their apps brought: other
entities are left out of the answers, and a change to one answers 403 "Die Rechte für Kunden bestimmt, wer die
App verwaltet, aus der sie kommen." Giving, taking, renaming or removing a position that grants something
elsewhere answers 403 with a sentence naming it; teams, the admin flag, switching someone off, mail, the
profile, settings and proposals stay with admins ("Das können nur Admins."). Who is an admin and who is switched off is kept with the organization's people
(`admin`, `active` below); core signs its passes from that and the database applies it at once.

| Route | Shape |
|---|---|
| `GET /api/admin/people` | `[{id, name, email, admin, active, positions: [name], teams: [name], manages: [app id], last_seen}]`, by name (`manages`: the apps the person manages; a manager who asks sees only their own). `last_seen`: when the person last did something that worked (the newest step in the activity log that did not fail; a refused request does not count), or `null` |
| `PATCH /api/admin/people/{id}` | `{positions?: [name], teams?: [name], admin?, active?, from_proposal?}` → the person. A list replaces what the person had; an unknown name is refused (422). `active: false` counts from the person's next request on (core answers 403 with a sentence). Nobody takes `admin` or `active` from themselves (422) |
| `GET /api/admin/positions` | `[{id, name, description, people: [{id, name}], rules: {"offers.offer": rule}}]`, by name |
| `POST /api/admin/positions` | `{name, description?, rules?: {"offers.offer": {read, write, hidden?}}, from_proposal?}` → 201, the position. Entities without a rule get `none`. A name that is taken (upper or lower case): 422 |
| `PATCH /api/admin/positions/{id}` | `{name?, description?}` → the position |
| `DELETE /api/admin/positions/{id}` | 204. While someone holds it: 409 `in_use`, the message names them |
| `PUT /api/admin/positions/{id}/rules/{module}.{entity}` | `{read, write, hidden?, from_proposal?}` → the rule |
| `GET /api/admin/modules` | `[{module, title, icon, group, positions: null \| [position id]}]`, in the order of the work: who opens each module. `null`: everyone (nothing stored); a list: admins, managers of its app and those roles only (`[]`: admins and managers alone). Whoever may not open a module gets 403 with a sentence on its routes and `closed` in `/api/meta`; `/api/data` keeps answering by the rules |
| `PUT /api/admin/modules/{module}` | Admins only. `{positions: null \| [position id]}` → the module as from `GET`, logged as `module.opened`. An unknown role: 422; an unknown module: 404 |
| `GET /api/admin/rights/model` | What can be granted, per module and entity (below) |
| `GET /api/admin/rights/open` | Rules a module proposed and no admin has decided yet, by position and module (below) |
| `POST /api/admin/rights/open/confirm` | `{rules: [{position: id, entity: "offers.offer"}]}` → what is still open, as from `GET`. Send a module's rules together and one step decides the whole module for that position. Changing a rule (`PUT` above) decides it too |
| `GET /api/admin/people/{id}/rights` | What the person may see and change, and where each grant comes from (below) |
| `PUT/DELETE /api/admin/people/{id}/rules/{module}.{entity}` | A rule for this person alone, `{read, write, hidden?}` → the person's rights as from `GET …/rights` |
| `PUT /api/admin/people/{id}/selection/{module}.{entity}` | `{ids: […]}` → `{records: [{id, title}]}`: the records picked for this person, replaced as a whole. The person reads them whatever their rules say; changing them takes a `selected` write rule |
| `PATCH /api/admin/people/{id}/selection/{module}.{entity}` | `{add?: [id], remove?: [id]}` → `{records: [{id, title}]}`: picks given or taken back one by one |
| `GET /api/admin/access` | Everyone's access at once: `{people: [<a person's rights, below>]}`, by name |
| `POST /api/admin/access/preview` | Admins only. `{person, positions?, teams?, active?, position_rules?: [{position: id, entity, read, write, hidden?}], rules?: [{entity, rule: {read, write, hidden?} \| null}], selections?: [{entity, ids}]}` → `{before, after}`, each a person's rights with `records` per entity: how many records the person sees, counted through their eyes by the database. The change is made inside the request's transaction and rolled back: nothing is kept and nothing is logged |
| `GET /api/admin/teams` | `[{id, name, members: [{id, name}]}]`, by name |
| `POST /api/admin/teams`, `PATCH/DELETE /api/admin/teams/{id}` | `{name, members?: [person id]}` → the team (201 for `POST`, 204 for `DELETE`); `members` replaces the list |
| `POST /api/admin/proposals/person` | `{job: "Vertriebsleiterin"}` → `{positions: ["Vertrieb"], new_position: null \| {name, description, rules}, reason}` (below): least access that fits, never applied without the admin |
| `GET /api/admin/rights/log?limit=&before=` | Who changed which right, before and after, newest first (below) |
| `GET /api/admin/activity?person=&type=&module=&before=&limit=&quiet=` | The activity log, newest first, as what people did; `quiet=true` adds what happened on the way (lists loading, clicks between pages, forms opened, looks into the graph, what module code read). `text` is a whole sentence without identifiers ("Anna hat Angebote gefiltert: Status Gesendet (3 Treffer)"). Rows: `[{id, time, type, person: {id, name} \| null, module, screen, source, status, text, objects: [{entity, id, title, role}]}]`. `before` is the `id` of the last entry of the page before; `limit` at most 500. `source`: `ui api agent system`; `status`: `ok failed`. `objects[].entity` is an entity, `platform.file` or `graph.node`; `title` is `null` for those and for records that are gone |
| `GET /api/admin/activity/ocel?since=&until=` | The log between two moments (ISO 8601) as an object-centric event log, OCEL 2.0 JSON: `{eventTypes, objectTypes, events, objects}` |
| `GET /api/admin/mail?limit=&before=` | Mails the organization sent, newest first: `[{id, created_at, module, to, subject, text, html, status, error, about_entity, about_id}]`. `status`: `queued delivered held failed`. `before` is the `id` of the last one shown, for the next page |
| `GET/PUT /api/admin/organization` | The organization's profile: `{settings: [{key, type, label, help, default, value}]}`; `PUT {city: "Köln", …}` sets the keys given, `""` empties one. The platform's admins keep it through core (docs/JOIN.md, "Access"), the platform's logo comes with `PUT /service/organizations/{id}/logo`. `logo` takes the id of a PNG or JPEG uploaded with `POST /api/files` for everyone and attached to no record (else 422 at `logo`); `{logo: ""}` takes it away |
| `GET /api/admin/settings` | Admins and the managers of apps. What the modules let them set (a manager: the modules of the apps they manage): `[{module, title, settings: [{key, type, label, help, default, options?, value, file_name?}]}]`; `value` is what holds now (the default while nothing is set); a `file` setting's `value` is the id of the organization's own file (`file_name` its name) or `null`, its `default` the path of the module's own file |
| `GET /api/admin/settings/{module}/{key}/file` | Through a link (see "Links"), for whoever may change the module's settings (else 403 as above): what a `file` setting uses now, as an attachment, to change and upload again: the organization's own file under its name, else the module's file the setting names as its `default`, named after the label without what it says in brackets („Vorlage Rechnung (Word)“ → `Vorlage Rechnung.docx`). 404 for a setting that is no file setting, or one with neither |
| `PUT /api/admin/settings/{module}` | `{validity_days: 14, …}` → that module's entry. Values are read like field values (`"12,5"`); `null` or `""` goes back to the default; a key the module does not declare is refused (422, `field` is the key); a module of an app the manager does not manage is 403 (the database holds the same: `platform.setting`'s policies). What changed is written to the activity log (`settings.changed`, `attrs.changes` with before and after) |

`GET /api/organization` (everyone signed in) → the profile as a plain map, `""` where nothing is kept:
`{"name", "street", "zip", "city", "country", "email", "phone", "fax", "website", "seat", "register",
"managing_directors", "tax_number", "vat_id", "bank_name", "iban", "bic", "logo"}` (`logo`: a file id, its picture at
`GET /api/files/{id}`).

"View as" needs no route of its own: a client of an admin sends `X-View-As: <person id>` on every call and core
signs a read-only pass for that person, so the admin sees exactly the person's modules, records and fields.

**A rule** in every answer:
`{"read": "follows:customer", "write": "own", "create": null, "delete": null, "hidden": ["margin"], "open": false, "text": "sehen: Angebote von Kunden, die man sehen darf · ändern: nur eigene · verborgen: Marge"}`.
`create` (adding records) and `delete` (deleting them) take the same rules as `write`; `null` (or left out of a
body) means as `write`, which is what every rule from before holds. Only where they differ does `text` say them:
`"sehen: alle · ändern: alle · anlegen: nichts · löschen: nur eigene"`. Adding or deleting needs seeing, like
changing. A child entity is added to and deleted by whoever may change its parent.
`text` is ready to show. `open` (position rules only) is true while the rule is a module's proposal that no admin
has confirmed or changed. A rule is checked against the model before it is kept; what does not fit is a 422 with
a sentence and `field` (`read`, `write`, `create`, `delete` or `hidden`): a rule the entity does not offer
("„status“ ist bei Angebote kein Verweis, nach dem sich Rechte richten können. Möglich ist: …"; for `named:`
"„city“ ist bei Kunden kein Feld, in dem eine Person eingetragen wird. Möglich ist: …"), `write` without
`read`, a field to hide that the entity does not have, an entity with a parent ("Positionen haben keine eigenen
Rechte: …"). `hidden` is dropped where `read` is `none`. Bodies may carry `text` and `open` back; they are ignored.

**The model** (`GET /api/admin/rights/model`): what the organization's modules declare, so that a dialog for
rights can be drawn from it.

```json
[{"module": "offers", "title": "Angebote", "entities": [
  {"entity": "offer", "label": {"one": "Angebot", "many": "Angebote"}, "parent": null,
   "rules": ["none", "own", "team", "selected", "follows:customer", "all"],
   "labels": {"none": "nichts", "own": "nur eigene", "team": "eigene und die des Teams",
              "selected": "nur ausgewählte", "follows:customer": "Angebote von Kunden, die man sehen darf",
              "all": "alle"},
   "write_labels": {"none": "nichts", "…": "…", "follows:customer": "Angebote von Kunden, die man ändern darf"},
   "create_labels": {"…": "…"}, "delete_labels": {"…": "…"},
   "sensitive": [{"field": "margin", "label": "Marge", "sensitivity": "financial"}]},
  {"entity": "offer_line", "label": {"one": "Position", "many": "Positionen"}, "parent": "offer",
   "rules": [], "labels": {}, "write_labels": {}, "sensitive": []}]}]
```

`rules` are in order from narrow to wide, one `named:<field>` for every person field („nur die, bei denen die Person als
„Monteur“ eingetragen ist“), one `assigned:<entity>.<field>` for every person field of an entity of the same
module that points here, as its child or with its one reference („nur die, bei denen die Person unter Einteilungen als
„Mitglied“ eingetragen ist“: the sites whose crew the person is in) and one `follows:<field>` for every reference that
can be followed. `labels` are the words for them under "sehen", `write_labels` under "ändern",
`create_labels` and `delete_labels` under "anlegen" and "löschen" (said like `write_labels`); they differ only for `follows:`
rules, which are said from the entity's and the target's names ("Angebote von Kunden, die man ändern darf"; the
field is added in brackets when two references lead to the same kind of record). An entity with `parent` has
no rules: it follows its parent. Any declared field may be hidden; `sensitive` lists the ones worth offering first.

**Open proposals** (`GET /api/admin/rights/open`): what the modules proposed and no admin has looked at yet,
one entry per position and in it one per module, so that an admin decides a whole module for a position at once.

```json
{"hint": "Diese Rechte haben die Module selbst vorgeschlagen, und sie gelten schon. Mit „Bestätigen“ sagst du: So soll es bleiben. Passt etwas nicht, ändere das Recht; auch dann ist es entschieden und steht nicht mehr hier.",
 "positions": [{"id": "…", "name": "Vertrieb", "modules": [
   {"module": "offers", "title": "Angebote", "rules": [
     {"entity": "offers.offer", "label": {"one": "Angebot", "many": "Angebote"},
      "read": "team", "write": "own", "hidden": [], "text": "sehen: eigene und die des Teams · ändern: nur eigene"}]}]}]}
```

`hint` is the sentence to show above the list. The rules already apply (a publish that brings rights wider than
`own` waits for an admin anyway); confirming changes no right, it records that an admin has seen it. A position
or module with nothing open is left out; with nothing open at all `positions` is `[]`.

**A person's rights** (`GET /api/admin/people/{id}/rights`):

```json
{"person": {"id": "…", "name": "Anna", "email": "…", "admin": false, "active": true,
            "positions": ["Buchhaltung", "Vertrieb"], "teams": ["Nord"], "last_seen": null},
 "entities": [{"entity": "offers.offer", "label": {"one": "Angebot", "many": "Angebote"},
   "read": ["team", "all"], "write": ["own"], "hidden": ["margin"],
   "text": "sehen: eigene und die des Teams und alle · ändern: nur eigene · verborgen: Marge",
   "sources": [
     {"from": "position", "name": "Buchhaltung", "read": "all", "write": "none", "hidden": ["margin"], "text": "…"},
     {"from": "position", "name": "Vertrieb", "read": "team", "write": "own", "hidden": ["margin", "notes"], "text": "…"}]}],
 "personal": {"offers.offer": {"read": "selected", "write": "none", "hidden": [], "text": "…"}},
 "selections": {"customers.customer": [{"id": "…", "title": "Müller GmbH"}]}}
```

One entry per entity that has rules, with its `module`. `read`, `write`, `create` and `delete` are everything the person holds
(nothing: `[]`), `hidden` what stays hidden: rules add up, so a field is hidden only while every rule that lets the
person read hides it (picked records open rows, not fields; an admin sees every field). `sources[].from` is
`admin` (sees and changes everything), `manager` (`name` is the app whose module it is: everything there),
`position` (`name` is the position), `personal`, or `selection` (read `selected`: the records in `selections`).
`person.manages` lists the apps they manage.

**A proposal** (`POST /api/admin/proposals/person`): the typed job, the positions with their rules and the model
above go to the language model; nothing about the person does, and nothing is looked up. It answers with
existing positions, or with one new position when none fits:

```json
{"positions": [], "reason": "Im Lager braucht sie Kunden und deren Angebote zum Nachlesen, aber keine Preise.",
 "new_position": {"name": "Lager", "description": "Packt Ware und verschickt sie.",
                  "rules": {"customers.customer": {"read": "all", "write": "none", "hidden": ["email"], "text": "…"}}}}
```

`new_position` carries a rule for every entity and can be sent to `POST /api/admin/positions` as it is; add
`from_proposal: true` there and on the `PATCH` that gives the person the positions, so the log says so. Without a
usable answer (no model connected, not reachable, two answers that break the rules) the route still answers 200:
`{"positions": [], "new_position": null, "reason": "Gerade kam kein brauchbarer Vorschlag zustande. …"}`.
An empty `job` is a 422.

Inviting someone: `POST /core/o/{org}/invitations` takes the positions (the proposal's or the admin's own
choice), creates the person and writes the positions into the rights log. Selections and personal rules are
set here afterwards; the person is found in `GET /api/admin/people` by e-mail.

**The rights log** (`GET /api/admin/rights/log`): one entry per change, written with the change.

```json
[{"id": "…", "time": "2026-11-20T21:04:11Z", "by": {"id": "…", "name": "Eric"},
  "title": "Rolle „Vertrieb“: Rechte für Kunden geändert",
  "before": "sehen: nur ausgewählte · ändern: nichts", "after": "sehen: alle · ändern: nichts",
  "what": "position.rule", "subject": {"kind": "position", "id": "…", "name": "Vertrieb"},
  "entity": "customers.customer", "proposal": false}]
```

`title`, `before` and `after` are ready to show (`null` where there was or is nothing). `proposal` is true when
the admin took the change from a proposal (`from_proposal`, or a confirmed one). `what`: `person.positions
person.teams person.admin person.active person.rule person.selection position.created position.renamed
position.described position.deleted position.rule team.created team.renamed team.members team.deleted`.
`subject.kind` is `person`, `position` or `team`. `limit` as for lists; `before` is the `id` of the last entry
shown. A change that changes nothing writes nothing.
