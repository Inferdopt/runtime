import type { Field, Period, Value } from "../../api";
import { groupLabel } from "../../lib/charts";
import { formatBrief, formatValue } from "../../lib/format";

// The library's standard look in one place (README.md, „Standardstil“): a white card with a title and one line that
// says the point, data in one blue ramp from strong to pale, the current value strong and everything else pale, rest
// in grey, big figures in Schibsted without grid lines or gradients. Components take their classes and colours from
// here, never their own, so every component looks the same and an app's author has nothing to style.

// Two text styles: the title, and everything else (the statement, labels, cells), in grey; ink where it matters.
export const TITLE = "text-body font-semibold tracking-[-0.01em] text-(--ui-ink)";
export const TEXT = "text-small text-(--ui-muted)";
// the words along a chart's axes (periods, scales): quiet, readable at 4.5 : 1
export const AXIS = "text-(--ui-axis)";
// a value that matters inside TEXT
export const STRONG = "font-medium text-(--ui-ink)";
// the large figure of a Kennzahl: the only other size, a data mark rather than text
// a figure takes the data colour of a look (PageGrid `look.data`), else the ink
export const FIGURE = "font-semibold tracking-[-0.04em] text-[var(--ui-figure,var(--ui-ink))] tabular-nums";

// The card (feat/app-ui-kit `ChartCard`): white, a hairline, 12 px corners, no shadow; it rises in once. 20 px to the
// sides and 16 px above and below (12 where the screen is narrow), so a page of parts stays dense and calm.
export const CARD = "rise flex h-full min-w-0 flex-col rounded-card border border-(--ui-line) bg-(--ui-card) px-5 py-4 narrow:px-4 narrow:py-3";

// A switch: a grey track, the picked step white with a hairline (designlinie 13). One look for `Segmented`, a table's
// filter by its status and a list's filter where it stands on a page.
export const TRACK = "inline-flex h-8 w-fit max-w-full min-w-0 gap-0.5 rounded-control bg-(--ui-tint) p-[3px] touch:h-11";
export const STEP = "inline-flex min-w-0 cursor-pointer items-center justify-center gap-1.5 truncate rounded-[5px] px-3 text-small whitespace-nowrap transition-colors duration-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--ui-ramp-4)";
export const STEP_ON = "bg-(--ui-card) font-medium text-(--ui-ink) shadow-[0_0_0_1px_var(--ui-line)]";
export const STEP_OFF = "text-(--ui-muted) hover:text-(--ui-ink)";

// The colours (tokens.css), for an SVG's fill or a computed style; classes write `bg-(--ui-ramp-2)`.
export const colour = {
  ink: "var(--ui-ink)",
  muted: "var(--ui-muted)",
  line: "var(--ui-line)",
  // the blue ramp by role: the rest of a series pale, under the pointer a step stronger, the current value strong
  faint: "var(--ui-ramp-1)",
  past: "var(--ui-ramp-2)",
  pointed: "var(--ui-ramp-3)",
  now: "var(--ui-ramp-4)",
  deep: "var(--ui-ramp-5)",
  rest: "var(--ui-rest)",
  good: "var(--ui-good)",
  bad: "var(--ui-bad)",
  warn: "var(--ui-warn)",
} as const;

// equal series in their order; what does not fit in six is rest
export const series = (index: number) => (index < 6 ? `var(--ui-series-${index + 1})` : colour.rest);

// A colour a chart is given (a chart's `colours`): by its name in the design, blue the data (the module's accent), grey
// the rest, green and red good and bad, the six categorical colours for equal series; or any CSS colour the person
// wished for (`#7c3aed`, `purple`): the design is a default.
type DesignTone = "blue" | "grey" | "green" | "red" | "category-1" | "category-2" | "category-3" | "category-4" | "category-5" | "category-6";
export type Tone = DesignTone | (string & {});
const TONES: Record<DesignTone, string> = {
  blue: colour.now,
  grey: colour.rest,
  green: colour.good,
  red: colour.bad,
  ...(Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`category-${n}`, series(n - 1)])) as Record<`category-${1 | 2 | 3 | 4 | 5 | 6}`, string>),
};
export const TONE_NAMES = Object.keys(TONES) as DesignTone[];
const CSS_COLOUR = /^(#[0-9a-f]{3,8}|(rgba?|hsla?|oklch|oklab|lab|lch|color)\(.+\)|[a-z]+)$/i;
// what is no colour at all (a model's guess, „dunkelblau“) keeps the chart's own colour
const isColour = (tone: string) => CSS_COLOUR.test(tone) && (typeof CSS === "undefined" || typeof CSS.supports !== "function" || CSS.supports("color", tone));
export const toneColour = (tone: Tone | undefined): string | undefined => (!tone ? undefined : Object.hasOwn(TONES, tone) ? TONES[tone as DesignTone] : isColour(tone.trim()) ? tone.trim() : undefined);

// How a figure is written. Money in euros as the data hooks sum it, `count` whole numbers, `percent` in points as a
// percent field holds it (82 is „82 %“; a share worked out in code is `Math.round((part / whole) * 100)`).
export type Format = "number" | "count" | "money" | "percent";

const FIELD: Record<Format, Field> = { number: { type: "decimal" }, count: { type: "int" }, money: { type: "money" }, percent: { type: "percent" } };

const MILLION = 1_000_000;

// Money in whole euros from a thousand on or when it has no cents („128.450 €“), else with cents.
export function formatFigure(format: Format, value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "–";
  if (format === "money" && Math.abs(value) < MILLION) return formatBrief(FIELD.money, value);
  return formatValue(FIELD[format], value) || "0";
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;
const ISO_MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;

// What a group is called: a day of a period as „Dez 2026“ or „KW 50“ (the period guessed when not given: the first
// days of months are months), anything else as it is.
export function labelOf(value: unknown, period?: Period, title?: unknown): string {
  const untitled = title === undefined || title === null || title === "";
  // a month as code groups rows by it („2026-12“) is that month
  if (typeof value === "string" && ISO_MONTH.test(value) && untitled) return groupLabel(value, undefined, "month");
  if (typeof value === "string" && ISO_DAY.test(value) && untitled) {
    return groupLabel(value, undefined, period ?? (value.slice(8, 10) === "01" ? "month" : "day"));
  }
  return groupLabel(value as Value | undefined, title as Value | undefined, null);
}

// A row as the data hooks give it: `useAggregate` rows (`group`, `title`, `count`, `sum_<field>`), `useList` items
// (fields by name, references' titles in `_refs`), or plain objects a screen made itself.
export type Row = Record<string, unknown>;

// What a row's field says in words: a reference by its title, a value as it is.
export function textOf(row: Row, key: string): string {
  const refs = row._refs as Record<string, { title?: string } | null> | undefined;
  const title = refs?.[key]?.title;
  if (title) return title;
  const value = row[key];
  return value === null || value === undefined ? "" : String(value);
}

// A value of a row as a number; text from the data API („1234.50“) too.
export function numberOf(value: unknown): number {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) ? number : 0;
}

// ---- The one format (STYLE.md) ------------------------------------------------------------------------------------
// What every part draws its head, words, marks, empty room and foot with, so a figure, a chart, a board and a table
// read as one family. Added after the rest so other branches' lines stay where they are.

// the quiet line under a title (a card's statement, a column's sum): 12 px, grey
export const LINE = "text-meta text-(--ui-muted)";
// how many beside a title („Warten auf dich 3“, „Beantragt 3“): 12 px, grey, figures of one width
export const COUNT = "text-meta font-normal text-(--ui-muted) tabular-nums";
// a figure written beside its mark (a bar's end, a legend, a funnel's step): 13 px, 500, ink
export const VALUE = "text-small font-medium whitespace-nowrap text-(--ui-ink) tabular-nums";
// where there is nothing yet: one short quiet sentence, no picture, no button
export const EMPTY = "text-small text-(--ui-muted)";
// the title of what floats over the page (a record, a side sheet, a dialog): 18 px, semibold
export const OVERLAY_TITLE = "text-title font-semibold tracking-[-0.015em] text-(--ui-ink)";
// a foot under rows (a table's, a board column's): 40 px on a soft hairline, how many left, sums right; `FOOT_LINE` is
// its height, line and words alone, for a foot whose cells stand under the columns (table/look.ts FOOT_CELL)
export const FOOT_LINE = "h-10 border-t border-(--ui-line-soft) text-small text-(--ui-muted)";
export const FOOT = `flex shrink-0 items-center gap-3 px-5 narrow:px-4 ${FOOT_LINE}`;

// A word on a soft tint (a step, a judgement, a change), the table's pill (table/look.ts PILL): 24 px, 6 px corners,
// 12 px 500. Tones: grey a state without judgement, blue under way or a change, good done or fine, warn tight, bad
// refused or over. Always a word, never the tint alone.
export const BADGE = "inline-flex h-6 w-fit max-w-full shrink-0 items-center gap-1 rounded-inner px-2 text-meta font-medium whitespace-nowrap";
export const TINTS = {
  grey: "bg-(--ui-tint) text-(--ui-ink)",
  blue: "bg-(--ui-info-soft) text-(--ui-ramp-5)",
  good: "bg-(--ui-good-soft) text-(--ui-good-text)",
  warn: "bg-(--ui-warn-soft) text-(--ui-warn-text)",
  bad: "bg-(--ui-bad-soft) text-(--ui-bad-text)",
} as const;
export type TintName = keyof typeof TINTS;

// line icons in three sizes, stroke 1.75: 14 in a badge, a table's heading or a small line, 16 beside words and in
// buttons, 20 only as a part's own mark (the banner's)
export const ICON = { small: "size-3.5", normal: "size-4", large: "size-5" } as const;
export const ICON_STROKE = 1.75;

// a part's own round mark (the banner's „+“): grey, the icon in ink, never brand blue
export const MARK = "grid size-9 shrink-0 place-items-center rounded-full bg-(--ui-tint) text-(--ui-ink)";
