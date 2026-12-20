# One style for every part

Every part of `@inferdopt/ui` (figure, chart, plan, board, table, banner, record, form) is drawn from the same few
primitives in `style.ts` („The one format“) and `Card.tsx`. A part never brings its own padding, radius, shadow, title
size, tone or empty text. When a part needs something new, it goes into `style.ts` first and the part takes it from there.
Density values are approved (app-density): page gap 12, page padding 16, card padding 20/16, figure 32 px in a 100 px
card, chart card at least 250 px, table rows 40.

## Card

- `CARD`: white (`--ui-card`), a 1 px hairline (`--ui-line`), 12 px corners (`rounded-card`), **no shadow**, padding
  20 px to the sides and 16 px above and below (16/12 below 720 px). It rises in once.
- Every part stands in exactly one card. Lists, tables and boards run their rows from edge to edge inside it
  (the head keeps the padding). Never a card inside a card, never a border inside a card around a picture.
- Cards in one row are equally tall. Content starts under the head: a chart fills the rest, while rows (ranking,
  legend, work list, plan lines) stay at their own pitch from the top and the room under them stays white.
- Only what floats over the page has a shadow (`shadow-floating`): side sheet, record, dialog, popover.

## Part header

One layout, left to right: **Title** · **count** · (i) … **one action** on the right.

- Title `TITLE`: 14 px, 600, ink, one line, one to four words. No subtitle.
- Count `COUNT`: 12 px grey tabular numerals, right after the title („Warten auf dich 3“, `Card count`).
- The line under the title `LINE`: 12 px grey, the one statement the part makes („Dez 2026: **29.600 €**“, the
  figure that matters in `STRONG`). On a board column it is the column's sum, labelled („Tage: 17“).
- (i) `Info`: 16 px icon, muted. It holds every explanation (source, what a colour means, how to move a bar).
- Action: at most one, 32 px high in the head (`InHead`). It can be a quiet link („Alle ansehen →“), a secondary button,
  or a comparison badge (figure). The page's one primary button lives in the `CreateBanner`, never in a part's head.
- 12 px between the head and the picture (`mt-3`). Rows that run edge to edge start under a hairline.

## Type scale (parts only)

| Step | Size / weight | For |
|---|---|---|
| `figure` | 32 / 600, −0.04em | the large number of a `BigNumber`, nothing else |
| `title` (`OVERLAY_TITLE`) | 18 / 600 | what floats: record, side sheet, dialog, the empty banner |
| `body` | 14 / 400–600 | part titles (600), row values, a row's name (500) |
| `small` | 13 / 400–500 | axis-free labels, legends, plan names, `VALUE` (500) beside a mark, foot text |
| `meta` | 12 / 400–500 | `LINE`, `COUNT`, badges, table headings (12.5) |
| `axis` | 11.5 / 400 | words along an axis, a plan's weeks and days |

Figures always use tabular numerals. Ink for what matters, `--ui-text` for names, `--ui-muted` for everything around them.

## Tones

- **Data** is one blue ramp (`--ui-ramp-1…5`): the current or largest value strong (`ramp-4`), the rest pale
  (`ramp-2`), the hovered one a step stronger (`ramp-3`), „Sonstige“ and anything that is not data grey (`--ui-rest`).
  Six `series-*` colours only for equal series, in their order, never cycled. Density uses `heat-1…5`.
- **Judgements** use the status scheme, always with a word: good (green), warn (amber), bad (red). Money in/out may be
  green and red (`tones="sign"`).
- **Badges** (`BADGE` + `TINTS`): 24 px, 6 px corners, 12 px 500 on a soft tint. `grey` is a state without a judgement,
  `blue` is under way or a change, `good` done or approved, `warn` tight, `bad` rejected or over. A choice value is
  always this badge, in a table, a record's head and fields, and a board column's head. Its tone comes from the option's
  `tone`, otherwise from its word (`wordTone`: genehmigt/erledigt green, abgelehnt/storniert red, in Arbeit blue,
  everything else grey). The dot with a word (`StatusMark`) is only for a part's own legend.
- People are initials on a grey circle (`Avatar`, table `FACE`), never colours per person.
- Inside apps buttons are **ink**, never brand blue. Icons are never blue. The only blue surfaces are data, a
  `blue` badge, the drop target of a file, and the focus ring.

## Icons

Lucide line icons, stroke 1.75 (`ICON`, `ICON_STROKE`): 14 px in a badge, a table heading or a small line; 16 px beside
words, in buttons and the (i); 20 px only as a part's own round mark (`MARK`: grey circle, ink icon, the banner's „+“).
An icon never stands alone as the only meaning.

## Charts

- Palette order: strong blue for the one value that matters, pale ramp for the rest, grey for rest. Series split by a
  group: the three largest in the ramp, the rest „Sonstige“ grey.
- Axes: periods under the picture in `axis` grey, the current one 600 ink. A value scale only on the main chart. No
  grid lines, no gradients, no 3D. A zero line only where values go below zero.
- Legend: one line above the picture, a dot (or a short line for a line series) and the name, the figure at the pointer.
  Charts of one series have no legend; the statement names the value.
- Value labels: charts over time show values only at the pointer and in the statement. Charts of parts (ranking, donut
  legend, funnel, treemap) write each figure beside its mark as `VALUE`.
- Money: `formatFigure` writes whole euros from 1.000 € on, and cents below that. Percent is „82 %“, minus is „−“. Always
  de-DE. Never `toFixed` or `toLocaleString` in a part.
- Plans (`GanttChart`) are a resource calendar. The window is four to eight weeks from a Monday around today, with week
  dates, day numbers where a day is at least 18 px wide, grey weekends, and today as a 1 px ink line under an ink mark.
  There is one 30 px line per lane (32 px on a phone). The name column is at most 10rem (5.5rem on a phone), cut, with
  the whole name in a tip. A bar is grey when it is over, strong blue while it runs, and pale blue while it is still to
  come. Its name sits inside it, beside it, or in a tip. Lines fill the card before „+N weitere“. A narrow card scrolls
  sideways.

## Tables (the „Anträge“ table, `DataTable`, `List`, `WorkList`, `Place component="table"`)

- The title and the step switch sit **inside** the card. The switch is the grey `TRACK`, and each step carries its count
  („Alle 14 · Beantragt 3 …“).
- Headings: a 36 px row, 12.5 px 500 grey, each with its type's 14 px icon (text, person, date, number, status, link,
  money).
- Rows: 40 px between soft hairlines (`--ui-line-soft`), no vertical lines. The first column names the row (500 ink) and
  opens it. Numbers sit right-aligned with tabular numerals.
- Cells: a choice is a tone badge, a person is initials and a name, a reference is a grey chip with a link icon, and
  money and amounts are right-aligned.
- Row actions: at most two quiet buttons with a hairline ring at the row's end, only those the record allows now.
- Foot (`FOOT`): 40 px under a soft hairline. On the left, „**14** Anträge“. Under its column, the sum of each money
  or amount column (600 ink), Ø for rates.
- A work list is the same table, short: title, count, „Alle ansehen →“ in the head, and no foot.

## Steps (`Overview`, a list's switch, a board's columns)

One job per part: `Overview` counts where the records stand (an app's start), a `List`'s switch filters a page of
records, a `Board` moves them between steps. All three count with the same read (`screens/reads.ts` `stepReads`), name
a step with its `ChoiceBadge` and write a sum as the board's column does („Tage: 17“).

- The overview's row: the entity's name and count as the part header, then one cell per step: badge, the count at the
  `figure` size, the sum as `LINE` beside it. The picked step has a 2 px ink line under it. What waits stands under the
  row as a `WorkList`.
- Over a `List` of the same records on one page (`PageGrid`) the row is that list's step filter (the address's `f.<field>`)
  and the list draws no switch of its own. Beside a `Board` of the same records the row is left out.

## Empty

One quiet sentence (`EMPTY`: 13 px grey) where the content would be, centred in a picture's room or in a list's first
row. No illustration, no button, no grey box: the way to the first entry is the page's banner. Charts keep their height
when empty (`EmptyPicture`).

## Foot

Only under rows (tables, board columns, a long ranking): `FOOT`, 40 px, a soft hairline. How many is on the left, sums
are on the right under their column, and a „+N weitere“ is a quiet 13 px 500 grey link. Charts have no foot.

## Actions

- **One primary ink button per page**. On a page of records it is the banner's „Anlegen“. Everything else is
  `secondary` (hairline) or `quiet`.
- A record's steps are named verbs („Genehmigen“). The first is primary inside the record panel, the rest secondary,
  more under „…“.
- No grey disabled dead ends: a button that cannot do anything yet does not stand there (the note's „Speichern“
  appears once there is text).
- No keyboard hints on screen. No sentences that explain the screen: they go behind the (i).

## Overlays

Side sheet and record slide in from the right (640 px, the whole phone). A dialog is centred, up to 480 px. Each has an
`OVERLAY_TITLE` (18 px), an optional 13 px grey line, and a close X of 32 px. The fields of a form: label above, 36 px
controls, the buttons at the end, „Abbrechen“ secondary and the one primary in ink.
