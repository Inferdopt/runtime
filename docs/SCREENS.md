# Screens a module draws itself

For a screen the standard kinds (`list record board dashboard calendar table grid tree map`) do not cover, the factory writes
React in TypeScript, and that code is checked and tested before anyone sees it. This file is the contract: the
manifest, the folder, the UI SDK, the allow-list, the build, how the bundle reaches the browser, and the checks.
How builders are taught: the module-authoring skill's `references/custom-screens.md`.

## In a module

```
modules/dispatch/
  module.yaml
  ui/WeekBoard.tsx          default export: the component
  ui/WeekBoard.test.tsx     its test (vitest); a component without one is refused
  ui/plan.ts                helpers of the module's own, imported as ./plan
```

```yaml
screens:
  board: {kind: custom, title: Wochenplan, component: WeekBoard}
  job:
    kind: record
    entity: job
    sections:
      - {title: Auftrag, fields: [subject, hours]}
      - {title: Strecke, component: RouteMap}     # a custom panel on a standard record screen
```

`component` is PascalCase (`manifest/models.py` `Component`) and names `ui/<component>.tsx`; `Manifest.components`
lists every one by where it is drawn. Validation (`manifest/validate.py` `_components`, with the code root) wants
the file and `ui/<component>.test.tsx`. A custom screen is reached through the navigation like a list; a panel is a
tab of its record screen (it gets the record's id; drawn anew, reading again, when an action changes the record). A
custom screen with the name of a standard screen of the module replaces it (a catalog module the organization took is
its own copy; the brief must plan it, below).

## The UI SDK (`shell/src/sdk/`)

A screen imports only `@inferdopt/ui` (`shell/src/sdk/index.ts`). The bundle's import of it, and of `react`,
`react-dom` and `react/jsx-runtime`, is the shell's own copy at run time, so a screen brings no second React and
draws with the shell's parts.

| Export | What |
|---|---|
| `useList(entity, {where, sort, limit, offset, q})` | records the person may see; `entity` is one of the module's own or `module.entity` |
| `useAll(entity, {where, sort, q}, most = 5000)` | every such record, page after page: one page holds at most `max_limit` (200), the rest is cut off without a word |
| `useRecord(entity, id)`, `useRecordId()` | one record; the id the screen or panel was opened for |
| `useRelated(entity, id)` | what points at a record, as its record screen lists it, from every module, also those this module does not use (below) |
| `useAggregate(entity, {metrics, group_by, period, where, sort, limit, ranges})` | the data API's aggregate rows; `sort: "-count"` and `limit` for the largest groups first, `ranges: true` for a number's even ranges (docs/API.md) |
| `useRoute<T>(path)` | what a signed-in GET route of the module answers |
| `useWrite()` → `create`, `update`, `remove`, `run(action, {record, params})` | writes with the person's rights; every read loads again after a write (`host.tsx` counts writes). The shell keeps no step to take back for them: the screen says its own (`useUndo`) |
| `useUndo()` → `push(label, back)`, `clear()` | the screen's own steps the person takes back with Ctrl+Z (Cmd+Z on a Mac), below |
| `useFiles(entity, id)`, `useUpload()` → `upload(file, entity, id)` | a record's files (photos with size and when they were taken, and where, `latitude` and `longitude`, when the module declares `photos: {position: …}`); keeping a file, a photo from `<input type="file" accept="image/*" capture="environment">`, on a record; `upload(file)` without a record keeps it for the person alone until its id is put into a file field of the record made next, which then owns it |
| `useLink(path)`, `downloads.file(id, "see" \| "save" \| "thumbnail" \| "original")`, `downloads.zip`, `downloads.list`, `downloads.layout` | a link for an `<img src>` or `<a href>` (docs/API.md, "Links"), taken again before it runs out; `null` until it is there |
| `FileImage` | a photo as a small picture that opens large, paged with the others given |
| `FilePages` | a kept PDF drawn page under page, as wide as its room (`file`: the file's id, `label`): a document beside what was read out of it |
| `useNavigate()` → `toScreen(screen, id?)`, `toRecord(entity, id)`, `toList(entity, where?, label?)` | the shell's navigation; `toList` opens an entity's list with what a `where` finds (a figure's records) |
| `usePerson()` | `{id, name, admin, positions}` as `/api/meta` gives them |
| `usePeople(q?)` | the organization's people for a picker (`/api/people`, team accounts left out) |
| `useJobs(about?)` | the module's long work the person started (with `{entity, id}` that record's, with `{module}` another module's whose action the screen runs), asked again every 2 s while some still runs |
| `useRoomBelow(ref, least?)` | the height from where the element of `ref` starts down to the bottom of the screen (at least `least`, 200), measured again when the window changes: give a list under a picture that height, and it scrolls inside while the page stays still |
| `copyText(text)` | puts a text on the clipboard, `false` when the browser or the platform's frame does not allow it (the frame's `<iframe>` needs `allow="clipboard-write"`: the platform's to set) |
| `useToast()` | `toast({message, tone?: "success" \| "danger", undo?})`: the short message the standard screens give after a step; `undo` (what `push` gave back) adds „Rückgängig“, which only the newest message keeps |
| `useWidth()` | `{width, narrow}`: the width of the screen's area in px, and whether the frame lays out for one column (below 720 px, a phone) |
| `useEntity(entity)` | the entity as `/api/meta` describes it to the person (labels, fields, options) |
| `format.money/number/whole/percent/date/value`, `parseNumber`, `messageOf` | values and refusals as the standard screens show them |
| `WhenLoaded`, `Loading`, `Failed`, `Notice` | loading, error and empty states |
| `Choice` | one of a few options in the shell's own list (`label`, `value`, `options`, `onChange(value)`); `Select` is the browser's own list, for forms a test drives with `selectOptions` |
| `Button`, `Input`, `Textarea`, `Switch`, `Select`, `Labeled`, `Table`, `Chart`, `Figures`, `Dialog`, `ConfirmDialog`, `Tabs`, `Badge`, `SectionHead` | the shell's parts |
| `DateInput` | a day as the standard screens take one: typed as TT.MM.JJJJ or picked from the month behind its calendar; `value` and `onChange(iso)` hold `2026-12-15`, `null` when emptied. Never a bare `Input` for a day |
| `Sheet` | a table that works like a spreadsheet: `columns` (`key`, `label`, `width`, `align`, `computed`, `suggest(typed, row)`, `show(row)`), `groups` (`key`, `title`, `aside`, `rows`), `onChange(row, key, value)`, `onCreate(group, key, value, before)`, `onDelete(row)`, `onSelect(row)`; arrows, Enter, Tab, Escape and typing as in Excel, an empty row at the end of each group, „+“ between rows. It writes nothing itself |
| `Donut`, `Funnel`, `Heatmap`, `Ranking`, `Treemap`, `ProgressRing` | the start page's pictures (below) for a screen's own figures: `Donut({parts})` (the first four and the rest), `Funnel({stages})` (how many reached each), `Heatmap({days: [{day, value}]})`, `Ranking({items, limit})` (largest first, 10 by default), `Treemap({parts})` (the twelve largest and the rest), `ProgressRing({value, goal})`; a part is `{label, value, tone?}`, `unit` a field type for the figures (`money`; a count by default), `className` sets the height |
| `Place({id, component, props, data, height})` | a catalog part wired to its records as a canvas place (`data` as there: `source`, `fields`, `filter`, `metric`, …), drawn and wired by the canvas's own code with the person's rights; `height` for a part that fills (a table) |
| `DownloadButton({entity, format, label, where})` | the records of an entity as the person may see them as a file (`xlsx` by default, or `csv`), read with their session through the runtime's export (`downloads.list`) and saved; in `/live` the mock answers CSV |
| `colours` on `BarChart`, `ComboChart`, `Donut` | colours by their names in the design (`Tone`): `blue` the data, `grey` the rest, `green`/`red` good and bad, `category-1` … `category-6` equal series; never colour values |
| `Mindmap`, `Chain` | how things hang together, drawn instead of listed: `Mindmap({nodes, links, focus, onFocus, selected?, legend?, height?, limit?, branch?})` puts `focus` in the middle, what links to it on an inner ring (grouped by a node's `group`, the group named beside its arc) and what links to those on an outer ring beside them; a click calls `onFocus(id)`, and the screen sets that node as `focus` (the map moves there). `Chain({stages, nodes, flows, focus?, selected?, onSelect?, unit?})` draws a process from left to right: numbered `stages` on top, each node in its `stage`'s column, a flow as a band as wide as its `value`, the `focus` node dark (a firm between what comes in and what goes out). A node is `{id, label, note?, group?/stage, tone?, certainty?, icon?}`, in a chain also `badge?` (a short word on the box) and `inert?` (no link), a link or flow `{from, to, label?, certainty?, weight?/value?}`; `certainty` `proven` (solid), `guess` (dashed, to check) or `chance` (blue, moving) |
| `Hover` | `Hover({tip, children, className?})`: while the pointer rests on `children` (or they have the focus), `tip` stands in a dark box above them, below near the top of the window, drawn over everything, so that no scrolling list cuts it (every value behind a small chart) |
| `TileMap` | many things at a glance, such as a whole product range: `TileMap({tiles, onSelect?, format?, legend?, sized?, height?})` draws one box per `group` as large as its tiles together and in it a tile per `MapTile` `{id, label, group, value, note?, tone?, strong?}` as large as its `value`, tinted by `tone` (`strong`: filled). Tiles too small to read gather in „+n weitere“; a click on it or on a group's name zooms into the group, a click on a tile calls `onSelect(id)`. `legend` `[{label, tone, strong?}]` explains the colours, `sized` what the size stands for |
| `palette` | `series`: the six colours of series and groups without a tone, in order (the module's accent first, never cycled), `rest`: the grey of „Sonstige“ |
| `tokens` | the design tokens as CSS values |

Every read is a call of the runtime API (`docs/API.md`) through the shell's client, which adds the person's
session; the screen never holds it. Row security in PostgreSQL decides what comes back, as for every screen. The
client keeps what was read in the page's memory for five minutes (`shell/src/lib/cache.ts`, emptied by every write):
a screen opened again shows it at once, `loading` false, and reads again behind it; the reads of one moment go to the
runtime together. What a screen read on its last visit is read again when the person is about to open it once more
(the pointer rests on a link to it), so its reads only read.

**What points at a record.** `useRelated(entity, id)` asks what the platform's record screen asks (`GET
/api/records/{module}/{entity}/{id}/related`, `data/records.py` `related`), so a module low in the order of the work
lists what modules above it, which it cannot `use`, keep about its record (a part's articles, its lines in the plan).
It gives `RelatedGroup[]`, one group per entity and reference field that points at the record's entity, from every
module whose entity the person may read, empty ones too: `{module, entity, via, label, total, items}` (`via`: the
reference field, `label`: the entity's plural label, `total`: how many point here, `items`: the newest
`data.related_limit` of them, 5, by `created_at`). Left out: an entity's own lines (the reference to its `parent`),
references hidden from the person, entities they may not read. An item is the record as the data API gives it to the
person, whatever this module uses: every field they may see with its stored value (a hidden one is missing), the
system fields (`id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `owner`), `_title`, `_refs` (per
reference, person and file field `{entity, id, title}`, `null` where the target is gone or not seen), `_can`,
`_actions`, `_mark`, `_locked`. A reference is readable by `_refs[field].title`; a choice comes by its value only
(`"open"`), its label by `useEntity("module.entity")` and `format.value`; amounts, numbers and days as stored
(`format.money`, `format.date`). More than the newest few: `useList("module.entity", {where: {[via]: id}})`. Like every
read it loads again after a write and after a step taken back, and gives `[]` without an id.

```tsx
const related = useRelated("part", useRecordId());
const articles = related.data?.find((group) => group.module === "articles" && group.entity === "article");
const status = useEntity("articles.article")?.fields.status;
// articles?.items.map((article) => `${article._title} · ${status ? format.value(status, article.status) : ""}`),
// and „alle ${articles.total}“ where articles.total > articles.items.length
```

**Taking a step back.** Ctrl+Z (Cmd+Z on a Mac) takes back the last step done in the open app and says „Rückgängig:
<label>“; then every read of the page loads again (`shell/src/undo/`). It does nothing while the person types in a
field (the browser's own undo of the text), while a dialog asks something, and when nothing is left. The standard
screens' changes, new records and deletions make their steps by themselves; a deletion only where the record comes
back as it was (no children, no number the module gave, nothing but changes in its timeline). Any other write (that
deletion, an action, a series, an import, a note, a file) clears the steps before it. A module's own screen says its
steps, with the inverse it knows: after a write that can be taken back, `const back = undo.push("Posten gelöscht",
() => create("plan_line", values))` (the label is said after „Rückgängig:“), and `toast({message: "Posten
gelöscht.", undo: back})` offers it in the message too. Its writes through `useWrite` keep the screen's own steps
and drop the rest, so Ctrl+Z never reaches past them to an older step; `clear()` after a write the screen cannot
take back. What `back` writes adds and clears nothing. At most 20 steps, in the memory of the browser tab. A screen
that handles Ctrl+Z itself (`preventDefault`) keeps it.

**Tests** import `@inferdopt/ui/testing` (`shell/src/sdk/testing.tsx`): `renderScreen(element, {records, routes,
recordId, person})` draws the component inside the SDK's host against a fake runtime (the dev mock's store,
`shell/mock/`), which knows every manifest of the organization (`SCREEN_MODULES`) and holds only the sample
records given, by `module.entity` for another module's (`useRelated` finds those that point at the screen's record:
`{"articles.article": [{part: "p1", …}]}`); `routes` say what the module's routes answer. It returns testing-library's result with
`records(entity)` (what is stored now) and `navigated` (where the screen went), and re-exports `screen`, `within`,
`waitFor`, `fireEvent`, `act` and `userEvent`. `renderScreen(…, {width: 390})` draws it as on a phone (`useWidth()`
says `narrow`).

## Width

A screen works from 360 px up: the shell's frame lays out for one column below 720 px (`shell/src/ui/width.ts`
`NARROW_PX`, the stylesheet's `narrow:` variant), and on a phone a custom screen has the whole width. The rule:

- Nothing is wider than the area: no fixed widths or `min-w-[…]` over 320 px, no table that only fits wide. What
  stands side by side stands under each other when narrow: Tailwind's `narrow:` (`grid-cols-3 narrow:grid-cols-1`),
  or `useWidth()` where the layout itself changes (a week as an agenda of days, a table as rows of label and value).
  A plan that truly needs width (a timeline of many days) scrolls inside its own `overflow-x-auto`.
- A finger is not a mouse (`touch:` variant, `(pointer: coarse)`): every target is at least 44 px in both
  directions (the SDK's `Button`, `Input`, `Select` and `Switch` are), nothing is shown only on hover (a `title`
  is not read on a phone: say it in the text, or show it on a tap), and dragging has a way without dragging: a
  `@dnd-kit` `TouchSensor` with a press delay, or a button per item that offers where it can go (as the board does).
- Padding is `px-6`, `narrow:px-4`, like the standard screens. Text is never cut where nothing opens it whole.
- Amounts are typed with `inputMode="decimal"` (the phone's keyboard with the comma), days with `type="date"`.

## The look of the standard screens

What a module declares about how its standard screens look, small and checked like the rest of the manifest
(`manifest/models.py`, `validate.py` `_screens`), drawn by the shell at desktop and phone width:

| Declared | Where | What the shell draws |
|---|---|---|
| `tone: gray blue green yellow orange red purple` on a choice option | the field's `options` | the option's dot in lists, on cards, on a board's column and on the record; its tint on a calendar (`color_by`). Without a tone the shell keeps its calm marks (a ring for the first option, green and red only for plain won and lost) |
| `accent: blue navy teal green yellow orange red pink violet gray` | the manifest's root | the module's own colour while one of its screens shows: its primary buttons, selected tabs, links, focus rings and the first series of its charts (`index.css` `[data-accent]`: fixed steps, text in the accent and white on it at 5:1 or more on paper). Without it the platform's blue and ink buttons as before; the tones of options stay the same in every module |
| `look: ring` on a tile with `goal` | a dashboard's `tiles` | how far the figure got as a ring beside it with the share in its middle, „Ziel …“ under the figure; `bar` (or none) the bar under it |
| `icon` on a navigation item | `navigation.items[]`, `navigation.more[].items[]` | a lucide icon before the page's label (tab, list beside the screen), and in the phone's place menu (`ui/NamedIcon.tsx`, loaded when drawn; an unknown name keeps its room empty) |
| `navigation.more: [{group, title, items}]` | `navigation` | further pages of the same module (its administration): they count among the module's pages and come after its main items; listed beside the screen, they stand under the entry's group („Verwaltung“); a screen stands in one place only |
| `positions: [Koordination]` on a navigation item or a further entry | `navigation.items[]`, `navigation.more[]`, `navigation.more[].items[]` | the entry or tab only for who holds one of them, admins and the app's managers (meta leaves it out for the others, ARCHITECTURE.md "Navigation for some positions"); a module that leaves a person no entry has no place in their sidebar (`unlisted`) |
| `sections: [{title?, tiles, charts, lists}]` | a dashboard | the parts in the order listed, one section under the other, the screen scrolling; without `sections` the dashboard fits its panel as before |
| `create: [<entity>]` | a dashboard | „<Eintrag> anlegen“ per entity of the module at the top right of the screen's bar, before its `actions`, the first as its primary action, for whoever may create it; it opens the same page (or dialog) as a list's „anlegen“, and narrow it moves to the bottom strip like a list's |
| `actions: [<module-level action>]` | a dashboard | a button per action at the top right of the screen's bar, the first (after `create`) as its primary action, for whoever may run it; an action of the whole module that no dashboard names sits only in the bar's quiet menu „…“ |
| `empty` | a list screen, a dashboard's list | the sentence while the list has no records („Noch keine Baustelle angelegt.“) |
| `totals: [<number field>]` | a list screen | a line under the list with the sums over every record its filters hold (the data API's aggregate), not only the page; while a search is typed it says that it has none |
| `header: {badge, fields}` | a record screen | the band at the top: the title, a choice field as a badge beside it, up to six key facts under it, those the columns below show already left out. A reference on a record leads to its record (the value itself where it cannot be changed, else a sign beside it). The documents the record's actions make (an action that a file setting names as `print`) stand at the band's end: the first as a button with the action's label, which shows the document (download and print there), the others behind „…“. Of the record's actions the first and one more are buttons, the rest stand behind „…“ |
| `feed: true` | a calendar screen | „Abonnieren“: a link of the person's own for their calendar app, made, copied and revoked in a dialog (docs/API.md, "Calendar subscriptions") |
| `related: [{entity, via?, title?, columns?, create?, when?}]` | a record screen | the columns (and the tab's title) of the records of `entity` that point here (without `columns` those of its list); another module's columns only among the fields it uses; `create: true` puts „<Eintrag> anlegen“ on the record, a new one for this record, with `when` (a condition on the record, `rental_lines > 0`) only while it holds, and while it does not hold an empty tab is left out; `header: true` names the first two of them in the band as links too (an offer's order, an order's invoices). Every entity that points here gets a tab, those declared first in their order; an entity declared with `via` shows through that reference only. `others: false` on the record screen leaves out the tabs of what is not declared (a component that draws them already) |

The „anlegen“ page asks what the record shows in its columns, what must be filled and its files (an article's picture,
in the section the record shows it in). An action that made another record and gave it back (a copy, a credit note)
opens that record; one whose listeners make a record that points here (the order of an accepted offer, the invoice of
an order) keeps its button busy until that record is there, a few seconds at most, and opens it.
A formula field the record screen shows is worked out in the „anlegen“ form while the person types
(`lib/formula.ts`, the same arithmetic as the manifest's formulas; the database's generated column stays what
counts), so a measurement's width or a line's amount is there before saving; `meta` carries the field's `formula`.
The icon of a module (`icon`) is drawn in the sidebar as well. The settings of a module (`settings`) have a page of
their own (`/m/<module>/_settings`, `screens/SettingsScreen.tsx`), reached from the module's menu („…“ →
„Einstellungen“) by admins and whoever manages the app that brought the module: each setting as a field of its
kind with what holds when it is left empty, checked by the runtime (`PUT /api/admin/settings/{module}`), in
effect from the next step and written to the activity log (`settings.changed`). The `file` settings (a Word template)
come first, each saved at once: one line says which file is in use („Ihr nutzt die mitgelieferte Vorlage.“ / „Ihr
nutzt eure eigene Vorlage „…“.“), „Vorlage herunterladen“ gets that file (`GET
/api/admin/settings/{module}/{key}/file`), „Datei hochladen“ (or „Andere Datei hochladen“) puts the organization's
own in its place, „Mitgelieferte Vorlage nehmen“ empties the setting when the module brings one (`default`).
The company's profile has no page here: its admins keep it in the platform (Einstellungen → Firma, docs/JOIN.md,
"Access"), where the logo is the platform's own.

## Allow-list

`platform.yaml` `ui.packages`: what a screen may import besides `@inferdopt/ui` and its own files (tests also
`@inferdopt/ui/testing` and `vitest`). Each is a dependency in `shell/package.json` (`tests/test_module_screens.py` holds
that).

| Package | Why | At run time |
|---|---|---|
| `react` | hooks and JSX | the shell's |
| `lucide-react` | the shell's icons | built into the bundle (only the icons used) |
| `@dnd-kit/core`, `@dnd-kit/utilities` | drag and drop (planning boards, plans) | built into the bundle |
| `date-fns` | days, weeks, periods | built into the bundle (only the functions used) |

Charts are the shell's own (`Chart`, `Donut`, `Funnel`, `Heatmap`, `Ranking`, `Treemap` and `ProgressRing` in the
SDK), so no chart library is on the list. A build that imports
anything else fails with "`recharts` darf nicht eingebunden werden. Eigene Ansichten binden nur @inferdopt/ui,
eigene Dateien (./…) und diese Pakete ein: react, lucide-react, …".

## Build, package set, runtime, shell

`module_platform/screens.py` runs `shell/scripts/module-ui.mjs` and vitest (`shell/scripts/module-ui.config.mjs`)
with `ui.node`, on a copy of the module's `ui/` in a temporary folder whose `node_modules` links to
`shell/node_modules`, in a process of its own with the clean environment of module tests
(`module_platform/environment.py`) and the time limits `ui.build_seconds`, `ui.test_seconds`.

`module-ui.mjs` (its logic in `module-ui-build.mjs`, shared with the workshop's check below), in this order: **rules** (TypeScript's parser and checker: imports from the allow-list only; the
page's and the machine's globals that lead past the SDK, resolved by the checker so a variable of the screen's own
with such a name is fine: `window document globalThis fetch XMLHttpRequest WebSocket localStorage location
navigator eval Function process require …`; members such as `.ownerDocument`, `.cookie`, `.innerHTML`;
`constructor`, `__proto__`, `prototype`; `import()`; `dangerouslySetInnerHTML`), the **typecheck** (strict, against
the SDK's source), the **bundle** (esbuild 0.28.2, pinned in `shell/package.json`: one ES module whose named exports
are the components the manifest names and `styles`, the Tailwind utilities the screens use compiled with the
shell's theme from `shell/src/index.css`; minified; at most `ui.bundle_kib`).

- **Package set:** `core/repository.py` `export` builds every module's bundle from the `ui/` of the same export
  into `bundles/<module>.js` (`screens.build_all`, no typecheck: the gate did it), and the digest covers
  `bundles/` with `modules/` and `capabilities/`. So the bundle a runtime serves comes from the source of the
  same change, and the preview, the checks and the publish run the same file.
- **Runtime:** `GET /api/ui/{module}` (signed in, else 401) answers `bundles/<module>.js` of its package set.
- **Shell:** `lib/customScreen.ts` reads the bundle with the shell's API client (the bearer session goes with it,
  so it works in the platform's app frame), imports it from a blob, puts its `styles` into the page once and
  takes the named component; `screens/ModulePart.tsx` draws it inside the SDK's host and the screen's error
  boundary; `screens/CustomScreen.tsx` gives it the area under the module's bar (`data-custom-screen`),
  `RecordScreen` a tab for a panel.
- **The page's wall:** core serves the shell with a Content-Security-Policy (`core/app.py` `shell_policy`):
  scripts from the shell's own address and blobs, `connect-src 'self'` and the platform's analytics relay. A
  screen's code can reach nothing but core, the runtimes behind it and the platform's PostHog, whatever it is
  written to do. A map screen adds the street map's host (`MAP_TILES`, see "Groups, steps, checklists, trees and
  maps"), which serves map data and nothing else.

## The checks

1. **Typecheck and build** (`screens.check` → `build`): rules, types, bundle, size. In the builder's `check` tool
   and in the gate they run inside a module's tests (`gate.module_tests`: the Python tests first, then the
   screens), so every delivery and every preview has them. Sentences: "modules/dispatch/ui/WeekBoard.tsx,
   Zeile 40: Typfehler: Type 'number' is not assignable to type 'string'."
2. **The screen tests** (`screens.tested`, vitest with jsdom), one sentence per failing test: "Modul dispatch:
   Der Test „marks a day that is too full“ (ui/WeekBoard.test.tsx) schlägt fehl: Error: Unable to find an element
   with the text: …". A component without a test is refused by validation before.
3. **The browser look** (`core/inspection.py`, `shell/scripts/look.mjs`), in the check's runtime on the preview's
   package set with the examples' records: every screen of the app the change touched (docs/FACTORY.md, "When
   they run") is opened, at the sizes of
   `factory.look.sizes`: errors in the console, failed requests, things running out of the window or lying on each
   other; at a size with `touch` (the phone, 390 px, a finger instead of a mouse) also targets under 44 px (`small`),
   controls that only show on hover (`hover`) and text cut short where no tap opens it whole (`cut`), every press a
   tap; on a custom screen every button pressed, every field typed into, every select changed
   (`dead`, `stuck`), everything a `@dnd-kit` draggable dragged and put back (`drag`), and the screen not blank while
   the app holds records (`empty`). A custom screen's findings are the builder's, never "ours".

What fails goes back to the builder as sentences: inside the delivery's repair rounds for 1 and 2, as the one
repair delivery after the preview for 3, which may change the screen's TSX within the same allow-list. A screen that still fails is rolled back like any part and shown as
missing (`parts`, `missing`, `retry`).

## Canvas: pages of @inferdopt/ui parts

A screen `kind: canvas` is a page put together from the library's parts
(`shell/src/sdk/ui`): `{kind: canvas, title, places: [{id, component, size, props, data}]}`. `component` is an id of
`shell/src/sdk/ui/catalog.json` (written by `npm run catalog` from the catalog and the parts' prop types; a test keeps it
current). `size` is `small` (a third), `large` (two thirds) or `wide`, as the entry's `sizes` allow; on a phone every
place is wide. A part's `height` (its `meta`) is the rows of 68 px a place of it takes, or `fill`: the rest of the page.
A workshop writes no canvas pages: its pages are code ("The workshop's pages"), where the
SDK's `Place` draws a part wired like a place. `props` are the part's own (texts, formats);
`data` `{source, fields, filter, sort, metric: {op, field, running}, group_by, line, split}` names the module's entity
it shows (`running: true`: a balance, each month's count or sum added to the ones before; only over a date). A chart
that draws `y2` and `line` (the combo) may add over a date `line` (a second figure of the same records, the balance when
`running`) and `split` its columns in two: `sign` (a sum's amounts in and out, `<metric>_plus`, `<metric>_minus`) or a
choice of two options (`<metric>_<option>`); the shell asks one aggregate per series and joins them per period. A
`FileImport` place brings a file's rows into its source, which needs `import: {}`. Core's check
refuses an unknown part, size or prop, a prop the platform wires itself (rows, columns, ghost, rights, height,
callbacks), a field that is not there, `data` on a part without records and a missing required prop. Meta keeps of a
place only what the person may see: a place whose source, filter or figure they do not get is not there.

The shell draws it (`shell/src/canvas/`): the app's name on top, two or three pages as tabs beside it as a classic
app's bar has them (`MOST_TABS`), more pages beside the page (tabs under the name on a phone), the places in twelve
columns. Where a frame around names the app already (the workshop, the platform's app frame), the bar holds the pages
alone; so does a classic app's bar with tabs (`FramedName`). No page scrolls: the last part whose `height` is `fill`
(a table) takes the rest of the height and scrolls inside; a page without one is full all the same, its last row taking
the rest of the height (not on a phone, where the page scrolls). The places of a row are as tall as the row, a chart
drawing into all of it, a figure keeping its number under its title. Each kind of part reads through the SDK's hooks (`useList`, `useAggregate`,
`useWrite`): `rows` (charts, plans) its records or, with a `metric` or `group_by`, their sums by group (a plan's bars
run between the first two dates and move by dragging), `figure` one count or sum, `table` the records to type into
with the person's rights, `form` a new record (its required fields; a required choice starts at its first step, a
required person is whoever fills it in), `plain` its props alone.

## Live: the app while a workshop draws it

`{public}/live` is the shell without a runtime: core serves the same page as for an app (its CSP, the platform's
origins in `inferdopt-frame-origins`), and the shell answers its own API in the browser from what the platform posts
(`shell/src/live/`, the mock store of `shell/mock/` that the screen tests use too). One module, its manifest as core
reads it (checked and read with `POST /service/manifests/check`, docs/JOIN.md), the person's rows, and the modules of
apps built before that it points at; nothing stored. The platform frames it and posts to the frame's window; the shell
listens only to its parent at an origin core names (on the shell's own dev server: any page of this machine).

It draws the app as it forms (after the study „Ruhig“): before the first page one grey mass
breathes and divides by itself, 1 → 2 → 4, the app's name and pages as grey ghosts. Then it draws the pages written as
code (`kind: custom`, below) and no other kind of screen, the first one open; a part `changed` names blooms light blue
once. A post and a turn to another page are played as a morph: the open page's mark glides by transform (FLIP). Only
transform and opacity move; with reduced motion every change is a short fade. Who sees what the platform shows by
its „Ansicht als“ under the preview: it posts `team`, `viewer` and `position`, and the app is drawn with those eyes.

| Message | Way | Meaning |
|---|---|---|
| `{type: "inferdopt:live", manifest, rows: {<entity>: Row[]}, changed: [id], position, code, screen?, me?, positions?, team?, viewer?, others?}` | platform → shell | The app as it stands; each replaces the one before. `code` `{version, js, draft?}`: the bundle of the pages written as code (`kind: custom`), as `POST /service/screens/check` built it, a new `version` per change; null without them. `draft: true`: a page still being written, built without its typecheck; if it fails to draw, the last version that drew stays. `manifest`: the app built so far (null before the first). `changed`: the parts (`data-part` ids) this post built or changed; they bloom only in a post that brings `code`. Rows: `{id?, <field>: value}`, a ref holds the other row's `id`, a person field a name. `others` `[{manifest, rows}]`: modules of apps built before that this one uses, each its manifest as core reads it and its rows. The team owns the rows: the people the person fields name and made-up ones, each position (`positions`, and those the manifest names) with people of its own. `position` shows the app as someone holding it sees it, as core's meta would; with `me` the rows that name no `owner` are that person's. `team` `[{name, position}]`: who works with the app as the workshop named them; then the rows that name nobody are the team's in turn, and `me` in a row stays the person in the workshop. `viewer`: one of `team`, whose eyes the app is seen with (in `position`); without it the person's own. `screen` opens that page, once per post that names another one than the post before. |
| `{type: "inferdopt:pick", on}` | platform → shell | The person shows a part instead of describing it: while `on`, every part answers the pointer and a click picks the part it lands in instead of using the app. |
| `{type: "inferdopt:picked", page, part, label, text, x, y}` | shell → platform | The part a click picked: the open page's name, its `data-part` and `data-label`, its visible words (at most 300 characters), where the click was in % of the page. Words the person selects, in either mode, are picked the same way: `text` is then the selected words, `x`, `y` below their middle. |
| `{type: "inferdopt:pick-end"}` | shell → platform | Esc while picking: the person is done showing; the platform leaves the mode, the pins stay. |
| `{type: "inferdopt:live-ready"}` | shell → platform | The live app listens: post the state (again). |
| `{type: "inferdopt:screen", screen}` | shell → platform | A page opened, by the person or by a post. |
| `{type: "inferdopt:seen", counts: {<entity>: {seen, total}}, position}` | shell → platform | After each post: how many of the module's own records (its top entities; a child follows its parent) the viewer sees under `position`, and that `position` (null: everything), so the platform pairs the counts with the view it asked for. The workshop shows from them what a role sees differently („sieht 4 von 81 Urlaubsanträgen“). |
| `{type: "inferdopt:read", id, name, mime, content, module, entity, sheet?}` | shell → platform | An import page of the live app was given an Excel or PDF file (`live/reading.ts`): the platform has core read it (`POST /service/imports/read`, the bytes in base64 with the app's manifest; a PDF goes to the model gateway) and answers `{type: "inferdopt:read-done", id, reading}` (`reading`: `{kind, sheets, sheet, header, rows: [[line, cells]], spots}`, each cell as a person types it) or `{…, id, error}`. The check itself runs in the page (`mock/imports.ts`), as core's. |
| `{type: "inferdopt:import-checked", entity, name, kind, sheet, rows, counts, columns: [{header, field}], reasons}` | shell → platform | What the check of a sample file found, for the workshop's agent: the columns and where each goes, the counts, up to five reasons of refused rows with the value left out; never a row. |
| `{type: "inferdopt:look", page, width, height, places: [{id, x, y, w, h, cut, raw}], errors, image, counts}` | shell → platform | Once the open page stood still about a second after a post or a drawn code version (`live/look.ts`): `page` its id, `width` and `height` the visible size of the page's area, `places` each part (`data-part` element) in px from the area's top left (one below `height` is hidden), `cut` up to three texts ended with an ellipsis, `raw` up to three values shown as they are stored (a day as `2026-12-13`, `undefined`, `NaN`, `Invalid Date`, `[object Object]`, `null`), `errors` what broke the open page written as code (its bundle not imported, its drawing failed), at most three of at most 300 characters, `image` the canvas as a JPEG data URL at most 1024 px wide (null where the browser cannot draw it), `counts` as in `inferdopt:seen` (numbers only, so the agent checks a role without reading a value). The platform hands it to the workshop's agent for its tool `look`. |

A page written as code (`kind: custom` in the manifest, its navigation and tabs as a canvas page's) is the named
component of `code`, imported from a blob once per version (`lib/customScreen.ts` `codeBundle`, its `styles` in place
of the version's before) and drawn in the SDK's host of the live app, so its hooks read the posted rows with the
rights of `position`, inside an error boundary (`live/CodePage.tsx`). It fills the page's area and lays itself out;
what it holds beyond scrolls inside. Its `data-part` elements bloom when `changed` names them and wear the ring
pointed at.

The start page draws its dashboard with the parts of the platform's view library (the platform's frontend,
`overview-library.tsx`), here and in the real app (`screens/DashboardParts.tsx`, chosen in `lib/charts.ts`), from the
manifest's tiles, charts and lists alone:

| Declared | Drawn as |
| --- | --- |
| a tile whose records span three weeks or more | its figure, the change against the week before, its last eight weeks (none before the first record) as a quiet line |
| a tile that counts one choice's records | its figure with the whole beside it („2 von 5“); without such weeks also its share as a thin bar, the percentage at the pointer |
| a chart by a `period` | every period from the first to the last with records (one without them counts 0 for a count or a sum); one period alone as its figure, up to eight as columns (the past pale, the current period strong with its figure above, each 60 % of its band, 12–40 px), more than eight as a line |
| a chart by a `period`, `kind: line` | from three periods on: one line over a pale area, a dot at its end or at the pointer |
| a chart `kind: cashflow` (a sum of money by a `period`; in and out by the amount's sign, or by `income` and `expense`) | the balance so far as the figure with the current period's net beside it; above, the balance as a line; below, each period's money in (green, up) and out (red, down) on the same time axis, two charts and never two scales in one; periods after the current one pale; it takes a row of its own |
| a chart by a `period` with `split` (a choice, reference or person) | the five largest groups as rows and the rest as one, each with its periods as small columns on one shared scale and its sum at the end; the period and group at the pointer |
| … with `stack: true` / `stack: false` (`kind: bar`) | one picture: each period's five largest groups and „Sonstige“ stacked in its column, or side by side; each group in the palette's colour, named in the legend with its figure for the period at the pointer (else the current one), all of them together above; a row of its own |
| a chart `kind: area` (by a date, with `period`) | as `line`: one line over a pale area; with `split` the groups as stacked areas in the palette's colours with the legend above, a row of its own |
| a chart `kind: combo` (by a date, with `period` and `line: {label, metric, field, where}`) | columns of the chart's figure per period and the line's figure (kept to the chart's `where` and its own) over them on a scale of its own at the right; each scale's top at its side, both named in the legend with their figures for the period at the pointer (the columns by their field's label, a count as „Anzahl“) |
| a chart `kind: ranking` (by a choice, reference, person or text) | the `limit` (10) largest groups from the largest down as lying bars in the accent, each figure at its bar's end, no „Sonstige“ |
| a chart `kind: histogram` (`by` a number, `metric: count`) | how many records fall into each of 5 to 12 even ranges (a round step, 1, 2, 2,5 or 5 times a power of ten, at least 1 for whole numbers) as touching columns, the boundaries under them, the range with the most above (any other at the pointer) |
| a chart `kind: treemap` (by a choice, reference or person; a count or a sum) | the twelve largest parts and the rest of the whole („Sonstige“) as rectangles by their size, the largest top left, darker the larger (steps of the accent, of a declared tone, „Sonstige“ light grey; white or ink text at 4.5:1), with its name and figure inside where at least six letters of the name fit; a part's name, figure and share at the pointer or a tap |
| a chart by a choice whose options all carry a tone | status counts: one thin bar in the colours of what each status means, each status with its count, all of them together |
| a chart counting a status-like choice (`status`, `stage`, `Stand` …) with three or more options | a funnel: a record counts for its stage and every one before it |
| any other chart by groups | a breakdown: the four largest groups and the rest as one |
| a chart `kind: donut` (by a choice, reference, person or yes/no) | the parts of a whole as a ring: the four largest and the rest, each in its tone, else in the palette's colours (the rest grey), the whole in the middle and each part's share beside it; a part at the pointer stands out |
| a chart `kind: funnel` (by a choice) | the funnel above, whatever the choice is called |
| a chart `kind: heatmap` (by a date) | one cell per day of the last weeks, as many as fill the chart's width (18 to 53), a column per week and a row per weekday, five steps of the accent from none to the busiest day; the day and its figure at the pointer |
| a tile with `goal` | its figure and a bar of how far it got, green once reached, „62 % vom Ziel …“ under it; with `look: ring` a ring beside the figure with the share in its middle |
| a list sorted by a date, ascending, unless its `where` keeps that date before a day (overdue) | what comes next, from today, day by day (Heute, Morgen, weekday and date) |
| a list sorted by a figure, descending | a top list, each figure over its bar |
| any other list | a table |

Data is in the module's accent (the platform's blue without one), the rest grey. Series and groups without a tone of
their own (a split, a combo, a ring's parts) take the categorical palette (`index.css` `--color-category-*`): six
colours colour-blind readers tell apart (from Okabe-Ito, tuned to the paper; checked with the dataviz skill's
validator for every accent: neighbours at least ΔE 9 apart for red-green colour blindness; two of them stay under 3:1
against the paper, so every series is named in its legend), the accent first, in this order and never cycled,
„Sonstige“ always grey. An option of a choice with at most six options keeps its place in the palette in every
chart of the choice; other groups take it by their size in the chart. A status keeps the tones its options declare, each its own (yellow and orange
apart), the same in every module. Below zero a hairline marks zero, in a table's and the SDK's `Chart` too.
A figure with a sign reads by it wherever it stands (tiles, lists, records, captions): a negative amount red, a positive
one green where its field runs both ways (`signed: true`) and for a change of money against the week before; counts
stay ink. A chart whose figures are all below zero (money out) draws their size, upwards, and keeps them red. More
than eight periods with a quarter or more of them empty are drawn as columns of coarser periods (days as weeks, weeks
as months, months as years); only a dense series becomes a line.
Only the current value stands on the screen; every other figure, share or day ahead shows at the pointer, and nothing
counts up or bounces. Every part carries the path of what it shows (`<entity>.<field>`, else `<entity>`), so it can turn
solid, glow or stay a ghost for a role that does not see its field.

## The workshop's pages

The workshop's agent writes each page of an app as one file `<Component>.tsx` (`export default function`), the
manifest still holding entities, rights, roles and `screens: {<id>: {kind: custom, title, component}}` with the
navigation. `POST /service/screens/check` (docs/JOIN.md) checks and builds them with `module-ui-build.mjs`, the same
rules, typecheck and bundle as a module's screens, plus the workshop's own (`workshop: true`):

- **Colours from the design only:** no `#hex`, `rgb(`, `rgba(`, `hsl(`, `oklch(` in a text of the code (a hex of
  digits only where a colour, `fill`, `style` or `className` is said), no CSS colour name where CSS takes a colour
  (`color: "purple"`), no `<style>`, no Tailwind arbitrary colour (`bg-[#…]`) and no class of Tailwind's palette
  (`text-slate-500`); the shell's token classes (`text-ink`, `bg-surface`), `tokens` and the parts' `colours` are fine.
- **Parts:** every block is a `PagePart` with a fixed `id` (lowercase letters, digits, `-`, `_`), unique on the page,
  and a fixed `label`; each page has one at least. It draws the element with `data-part` and `data-label` that the
  live preview blooms, points at and measures. The answer lists the parts per page with their source, so the
  platform sees which parts a version changed.
- **The frame:** a page returns exactly one `PageGrid` (`shell/src/sdk/PageGrid.tsx`), its parts in twelve
  columns: `span` 3, 4, 6, 8, 9 or 12 (the default), and the parts written straight into the grid fill every row to
  12 (a grid holding a block that is worked out is not counted). `data-part` on an element of the page's own is
  refused. The grid follows its own width, not the screen's: wide, the page does not scroll and the row of the part
  with `fill` (else the last) takes the rest of the height; narrower, small parts stand two by two and the others
  take the whole width, on a phone every part does, and the page scrolls. A `DataTable` in the part with `fill`
  takes its height, in any other it is as tall as its rows.
- **One frame each:** what draws a frame and a title of its own (figures, charts, `DataTable`, `Place`) stands in no
  `Card` and in none of its kind; a title too long for its card is refused.

Beside its problems the check gives `notes`: what a page may keep but reads better otherwise, one German line each,
said to the agent with the page (never a refusal). Given the app's `entities` and example `rows`, `coherence.py` adds
whether they and the figures hold together: a status of one step; a where on a field the entity lacks, on `""`
(nothing at run time; blank is `{null: true}`) or on a value no row holds; a figure (`BigNumber`, a chart) counted or
summed from a `useList`, which loads 50 or `limit` at most (one line per page: `useAggregate` with the same where);
a chart key its `useAggregate` rows do not carry; money without `format="money"`; a figure that finds nothing in the
examples; a comparison with a value never stored. `shell/scripts/page-reads.mjs` gives it each page's reads, what
each part draws from which, and the values compared. Contradictions only the example generator can mend (a status
against its days, a crowded step) are counted (`example_findings`) and not said; `ui.coherence` holds their limits.

Installed, the app's pages are custom screens under the module's bar: up to three as its tabs, more beside the page.
While the person sees none of its records, its pages show the workshop's example rows (`frame/preview.tsx`): they read
through the SDK alone, so the examples answer them; the bundle still comes from the runtime. A line above them says
they are examples, with one button to the first real record: „Datei hochladen“ (the import's check, then take, as the
module itself) where a page places `Place component="import"`, else the create page of the main entity (the first top
entity no other points at). A `form` or `import` place among the examples stands unfaded and works for real; its first
write ends the examples. A module that also has screens of other kinds keeps its custom screens without examples.

`shell/scripts/screens-worker.mjs` answers a JSON line per check on stdin; core (`screens.pages`) starts it once,
asks one check at a time and starts it again when it died or ran past `ui.build_seconds`. It keeps the parsed SDK,
libraries and types between checks; the typecheck reads only the pages' own files. `shell/src/sdk/ui/DESIGN.md`
(served at `GET /service/ui/design`) is how the pages look, for the agent; `shell/src/sdk/ui/parts.json` (`npm run
catalog`, from the library's `meta.ts` and `sdk/workshop-parts.tsx`) the parts it finds with find_parts:
`GET /service/ui/parts` their index, with `q` (what the page should show) and `name` the parts named and the best
matches, three at most, with props and an example of at most six lines without sample rows (`ui_parts.py`),
`GET /service/ui/parts/<name>` one. DESIGN.md names the catalog's groups, not its parts, so the prompt stays the same
size however many parts there are.

## Where it runs

Locally Node runs on core's machine, like the module tests' Python: `ui.node` (`node` on the `PATH`, ≥ 22) with
`shell/node_modules` (`npm ci` in `shell/`). The bundle is built at the gate and at export; a runtime only serves
the file, so the runtime image needs no Node.

In production the screens' tests run where the modules' Python tests run: in the container `sandbox` of core's pod,
under another user than core, on a copy (`module_platform/sandbox.py`; docs/PRODUCTION.md, "Model-written code in
core's pod"). The typecheck and the build only parse the module's code and stay in core. A Job in a sandboxed
namespace (the real fix there) needs an image with Node and `shell/node_modules` (about 300 MB) and a writable
`/tmp`.

## Limits

- The rules are a static check, like the Python gate's: they stop mistakes and simple misuse, not hostile code. In
  the browser the shell's policy is the wall; in the tests (Node in core's sandbox, clean environment, no secrets)
  the wall is the sandbox's user and what it may reach (docs/PRODUCTION.md, "Model-written code in core's pod"), as
  for module tests.
- No model judges how a screen looks (DeepSeek reads no images); the look measures.
- The look presses no file input and no control hidden for screen readers; what opens a file picker is the
  button or label in front of it, which it presses.
- The look presses what it can name and leaves buttons with words like „löschen“, „speichern“, „senden“ alone, so
  that the screens after it still see the examples' records; their effect is for the screen's tests.
- Only `@dnd-kit` draggables are dragged; the browser's own drag and drop is not checked. A drag counts when the
  thing follows the pointer (its box moves, or a copy is drawn under the pointer).
- The platform's own screens are checked at the phone size once over the catalog's modules by `make phone`
  (`scripts/phone_check.py`: a core of its own with every catalog module as one app and the catalog's demo data,
  the look at the touch sizes, everything it made removed afterwards), independent of whether the look of a
  preview still opens the standard screens. It fails on the platform's own screens only; what a module's own screen
  shows is printed for its builder.
- "Not blank while records exist" can only bite when the check's runtime holds records: there each run starts
  empty and the person's examples make the records, so a change without examples that make records is not checked
  for it.

## Galleries and timelines

A list with `card` draws its records as cards in a grid instead of rows (a gallery: products, vehicles, rooms,
people): the photo of `card.image` on top, else the record's initials on the light blue, under it the title with the
`value` beside it and the `subtitle`; as many cards as fill the area, search, filters, sort and pages as in a list. A
role that does not see the card's title sees rows.

A calendar with `timeline: true` draws each record as a bar from its `start` to its `end` over thirteen weeks from the
week before today (a project plan, construction phases, holidays): months and calendar weeks above, today as a blue
line, one row per record named by it, or rows per `group_by` with the records' titles in their bars; „Früher“ and
„Später“ move a month. A child's calendar may group by its parent's name (`group_by: site` on a phase of a site):
one row per site, its phases in it.

## Groups, steps, checklists, trees and maps

What most firms' apps have, drawn by the shell from a few keys (`manifest/models.py`, checked by
`manifest/validate.py`; tests `tests/test_screen_parts.py`, `shell/src/screens/SiteScreens.test.tsx`).

| Key | On | Draws |
|---|---|---|
| `group_by: <field>` | a list without `card` | its rows under a heading per value of a choice, yes/no, reference or person (a choice's in the options' order, with its dot), each with its count, those without a value last; a group that goes on over the next page has its heading there again. While a search is typed the rows stand ungrouped |
| `side: true` | a list | on a wide screen (1024 px and more) a row opens its record beside the list (`?open=<id>`), the list keeps its place and marks the open row; narrower the record opens in its place |
| `view: week` | a calendar, `start` a datetime | the hours of a week, Monday to Sunday: entries at their hours, overlapping ones side by side, those over more than one day as bars above; an entry without `end` lasts an hour. On a phone one day, its tabs the week's days |
| `view: year` | a calendar | the year as a planner: a row per month, the days 1 to 31 as columns, each record a bar over its days with its title (stacked where they overlap), weekends shaded, today marked; „Früher“ and „Später“ move a year. Fairs, holidays, seasons: what one plans a year ahead. No `timeline`, no `group_by` |
| `stages: <choice>` | a record's `header` | the choice's options as the steps the record goes through (inquiry, offer, order, invoice, paid): those behind it ticked, where it stands marked, the next ones open. Whoever may change the record moves it by a click on a step, through the record's change with its checks |
| `check: <bool field>` | a `children` section | the children as a checklist: „3 von 7 erledigt“ over a bar, a tick saved at once through the child's change; the rest of a row opens it. Whoever may not change it sees the ticks without changing them |

`kind: tree` (`entity`, `parent`, `columns`, `where`) hangs records under others of the same entity: `parent` is a
reference of the entity to itself (a bill of materials, cost centres, folders). Those without a parent stand on top,
each with how many hang from it, and fold open to them, one level at a time. A search shows what it finds with the
way to it opened.

`kind: map` (`entity`, `lat`, `lng` two decimal fields, `label`, `color_by` a choice, `fields` at most three,
`where`) puts records with a position on a gray street map of Germany as pins in their option's tone; pins close
together stand as one circle with their count until one zooms in. A pin opens a card with its `label` (else the
record's title), its fields and „Öffnen“. Records without a position stand beside it under „Noch ohne Ort“; whoever
may change one sets it with „Auf der Karte setzen“ and a click on the map, through the record's change. Nothing is
looked up from an address. The map (MapLibre, `shell/src/screens/StreetMap.tsx`) is loaded only by a map screen;
its style, tiles, glyphs and sprites come from VersaTiles (`https://tiles.versatiles.org`, as the platform's own
map), which core's content security policy allows in `connect-src` and nothing else; its worker comes from the
shell's own address. The credit „Karte © OpenStreetMap-Mitwirkende, ESA WorldCover, VersaTiles“ stays on it.

A person shows with their initials on a light circle of one of the seven tones, the same tone for the same person
everywhere (`shell/src/ui/Avatar.tsx`): in lists, on records, on a calendar's entries.

## Stars and bars

A field's `look` draws a number another way wherever it is shown: `stars` an int from 1 to 5 as five stars, picked by
a star in a form (the star it has takes it back); `bar` a percent as a thin bar beside its figure, green at 100 %.

## Marks

An entity's `marks` (at most three, each `when`, `label`, `tone`) mark a record whose rule holds: stock below its
minimum (`stock < minimum`, red), overdue (`due < today and status != 'done'`, orange). A list's row and a gallery's
card show the first mark that holds as its label on the pale tone, beside the record's name. A mark that reads a field
hidden from the person is not shown to them.
