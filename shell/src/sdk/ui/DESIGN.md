# How a workshop's page looks

A page is one file `<Component>.tsx` with `export default function <Component>()`, importing only `@inferdopt/ui`,
`react`, `lucide-react` and `date-fns`. find_parts gives the props and a short example of a part whose props you do not have yet.

## The frame

What follows is how a page is built until the person asks otherwise; what they ask for is built as asked.

- A page is a `PageGrid` of `PagePart`s (`span` 3 to 12 of 12 columns), nothing around them. The page does not
  scroll: the part with `fill` (a list, in the last row) takes the rest and scrolls inside. A height (`PagePart`
  `height` in px) only where the person asks for one.
- Each part has a fixed `id` and a German `label`, and holds one thing: a figure, a chart, a list. Parts draw their
  own frame and title, so none stands in a `Card` or a border. A `title` is one to three words; more goes behind `info`.
- The first page is what the person does most often with the app, and shows its core at a glance: two or three
  figures, one chart of its core flow (due dates per month, costs per supplier) and the `WorkList` of what waits,
  then the list. Each page has one kind of record or one job, named by it in the person's words: a second kind of
  record gets a page of its own, and more pages beat a crowded one, up to about six.
- A page fills the screen with its job and nothing of another page's. A chart takes at least 6 columns, a donut 4, a
  figure 3 or 4; the parts of a row are about as high as each other.
- A record opens by itself from a list, with its fields, its actions and its history: no record view of your own.
  Its steps are the app's actions (edit_data), shown as buttons where they apply; a status is set by its step.
- A new record comes in through `CreateBanner`, the page's one main button; input fields stand in a `Dialog` or
  `SideSheet`. Records stand in the lists and tables below, which sort, filter and keep the rights.
- Where there is nothing to show, a part says so in one quiet line or stays away.

## Parts

find_parts finds the parts for what a page needs. Say it as the person would, in a sentence per need ("Prüftermine,
die in den nächsten Wochen fällig sind", "Kosten je Wartungsfirma"), all of a page's needs in one call, or give names
from the index at the end. It answers each part's props and a short example.

## Data and look

- Data only through the hooks, with the person's rights; a row's values have no type (`String(row.name ?? "")`,
  `Number(row.betrag ?? 0)`). No rows, amounts or days of your own in the code. Money and days through `format`.
- Until the person says otherwise: calm, few words, data blue, the rest grey, one primary button per page, no
  headline, explanations behind `info`. A look of their own goes in `look` on `PageGrid` or `PagePart`: `card`,
  `ground`, `text`, `line`, `data` (charts and big figures) and `action` (the buttons) as any CSS colour, `font`, `corners` (`square`, `small`,
  `round`) and `size` (`small`, `large`). The colour of a step or status is its option's `tone` (edit_data: `gray`, `blue`, `green`, `yellow`,
  `orange`, `red` or `purple`), never code.

## Parts first, own code where they end

Every app can be built: the parts are the start, not the limit.

1. A part with its props and `look` does what the person asks: use it. Words at the pointer of a chart are its
   `tip`: `tip={(row) => `${row.count} Meldungen`}` (the rows can carry more than the chart draws).
2. A part does most of it: keep the part and write what it lacks beside or over it in the same `PagePart` (a line
   or a mark over a chart, a sum under a list, your own tooltip or legend, a row of buttons above). Its data through
   the hooks.
3. No part does it: write this part yourself with the hooks and the small parts (`Card`, `Row`, `Text`, `Badge`,
   `Button`, …), in its own `PagePart`, and leave the other parts as they are.

Change one part by editing it; never remove or rewrite a whole page for it.
