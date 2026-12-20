import type { AggregateRow, Chart, DashboardList, DataRecord, DeclaredTone, Entity, Field, Period, TableColumn, Tile, Value, Where } from "../api";
import { copy } from "../copy";
import { TONE_DOTS, toneColour } from "../ui/tones";
import { calendarWeek, formatDate, formatValue, isBlank, periodStart } from "./format";
import { toneOf, type Tone } from "./screens";

type Series = { key: string; label: string; values: number[] };
// What a chart draws: one label per bar (or point) and one or more series of figures, all on one scale up to `top`.
export type Drawn = { labels: string[]; series: Series[]; top: number };

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

// What a group is called under its bar: a week as "KW 48", a month as "Nov 2026", a reference by its title, a choice by its label.
export function groupLabel(group: Value | undefined, title: Value | undefined, period: Period | null | undefined, field?: Field): string {
  if (!isBlank(title)) return String(title);
  if (isBlank(group)) return copy.chart.none;
  const iso = String(group);
  if (period === "week") return `KW ${calendarWeek(iso)}`;
  if (period === "month") return `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
  if (period === "year") return iso.slice(0, 4);
  if (period === "day") return formatDate(iso).slice(0, 6);
  return field ? formatValue(field, group) || iso : iso;
}

// A round top for the scale: 1, 2, 2.5 or 5 times a power of ten, at least the largest figure.
export function niceTop(largest: number): number {
  if (!(largest > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(largest));
  // steps close enough that the largest figure fills at least four fifths of the height
  return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((step) => step * power).find((top) => top >= largest) ?? 10 * power) as number;
}

// The scale of a chart that may go below zero, as a share of its height from the top: from the lowest point (rounded)
// to the top, where zero stands drawn as a hairline when anything lies below it.
export function scaleOf(values: number[], top: number) {
  const lowest = Math.min(0, ...values);
  const bottom = lowest < 0 ? -niceTop(-lowest) : 0;
  return { y: (value: number) => 100 - Math.max(0, Math.min(100, ((value - bottom) / (top - bottom)) * 100)), negative: lowest < 0, bottom };
}

// The categorical palette (index.css `--color-category-*`): six colours in a fixed order, the module's accent first,
// never cycled: a seventh series and the rest of the groups („Sonstige“) are grey.
export const PALETTE = [1, 2, 3, 4, 5, 6].map((at) => `var(--color-category-${at})`);
export const REST_COLOUR = "var(--color-category-rest)";
export const seriesColour = (index: number) => PALETTE[index] ?? REST_COLOUR;
// the groups a chart folds into one („Sonstige“)
export const REST = "rest";

// A group's own colour: the tone its option declares, else green for what plainly means won and red for lost.
const MEANT: Partial<Record<Tone, string>> = { good: "var(--color-success)", bad: "var(--color-danger)" };
export function ownColour(by: Field | undefined, group: Value | undefined): string | undefined {
  if (!by || typeof group !== "string") return undefined;
  const tone = toneOf(by, group);
  return tone in TONE_DOTS ? toneColour(tone as DeclaredTone) : MEANT[tone];
}

// A group's colour: its own, else an option's place among at most six, the same in every chart of the choice, else
// the group's place in this chart.
export function groupColour(by: Field | undefined, group: Value | undefined, at: number): string {
  const options = by?.options ?? [];
  const place = options.length <= PALETTE.length ? options.findIndex((one) => one.value === group) : -1;
  return ownColour(by, group) ?? seriesColour(place >= 0 ? place : at);
}

export type Coloured = Ranked & { colour: string };
// Parts in their colours, the rest grey.
export function coloured(parts: Ranked[], by?: Field): Coloured[] {
  return parts.map((one, at) => ({ ...one, colour: one.key === REST ? REST_COLOUR : (one.colour ?? groupColour(by, one.group, at)) }));
}

// A dashboard chart from the rows an aggregate answered.
export function chartOf(chart: Chart, rows: AggregateRow[], by?: Field): Drawn {
  const key = chart.field ? `${chart.metric}_${chart.field}` : "count";
  const values = rows.map((row) => Number(row[key] ?? 0));
  return {
    labels: rows.map((row) => groupLabel(row.group, row.title, chart.period, by)),
    series: [{ key, label: chart.title, values }],
    top: niceTop(Math.max(0, ...values)),
  };
}

// A trend needs three periods at least: with fewer, a chart over time shows its figures and a tile no line.
export const TREND_PERIODS = 3;
// Columns side by side, at most (the platform's docs/DATAVIZ.md): more periods read as a line.
export const MOST_COLUMNS = 8;
// Periods filled in between, at most: further apart, a chart shows only the periods that have records.
const MOST_FILLED = 400;
const STEPS: Record<Period, [number, number, number]> = { day: [0, 0, 1], week: [0, 0, 7], month: [0, 1, 0], year: [1, 0, 0] };
const FILLED: Chart["metric"][] = ["count", "sum"];

function nextPeriod(period: Period, iso: string): string {
  const [year = 0, month = 1, day = 1] = iso.slice(0, 10).split("-").map(Number);
  const [years, months, days] = STEPS[period];
  return new Date(Date.UTC(year + years, month - 1 + months, day + days)).toISOString().slice(0, 10);
}

// A chart over time with every period from the first to the last that has records: one without records counts 0 for a
// count or a sum (an average has no figure there, so its periods stay as they came). Records without a date stay last.
export function periodRows(chart: Pick<Chart, "metric" | "period">, rows: AggregateRow[]): AggregateRow[] {
  const dated = rows.filter((row) => typeof row.group === "string");
  const first = dated[0]?.group;
  const last = dated.at(-1)?.group;
  if (!chart.period || !FILLED.includes(chart.metric) || typeof first !== "string" || typeof last !== "string") return rows;
  const byPeriod = new Map(dated.map((row) => [String(row.group), row]));
  const filled: AggregateRow[] = [];
  for (let at = first; at <= last; at = nextPeriod(chart.period, at)) {
    if (filled.length === MOST_FILLED) return rows;
    filled.push(byPeriod.get(at) ?? { group: at });
  }
  return [...filled, ...rows.filter((row) => typeof row.group !== "string")];
}

// How the start page draws a chart over time: one period as its figure (a single number is no chart), a few as
// columns, more than fit as columns as a line, and a line only where it shows a trend.
export type TimePart = "figure" | "columns" | "line";
export function timePartOf(chart: Pick<Chart, "kind">, periods: number): TimePart {
  if (periods <= 1) return "figure";
  if (periods > MOST_COLUMNS) return "line";
  return chart.kind === "line" && periods >= TREND_PERIODS ? "line" : "columns";
}

// A table screen's chart: its `x` column names the bars, every `y` column is one series.
export function tableChartOf(chart: { x: string; y: string[] }, columns: TableColumn[], rows: Record<string, Value>[]): Drawn {
  const column = (key: string) => columns.find((one) => one.key === key);
  const xColumn = column(chart.x);
  const series = chart.y.map((key) => ({ key, label: column(key)?.label ?? key, values: rows.map((row) => Number(row[key] ?? 0)) }));
  return {
    labels: rows.map((row) => (xColumn ? formatValue({ type: xColumn.type }, row[chart.x]) : String(row[chart.x] ?? ""))),
    series,
    top: niceTop(Math.max(0, ...series.flatMap((one) => one.values))),
  };
}

const WEEK_MS = 7 * 86_400_000;
export const SPARK_WEEKS = 8;

// The date a record of an entity is placed in time by: its first own date field.
export function dateFieldOf(entity: Entity | undefined): string | null {
  return Object.entries(entity?.fields ?? {}).find(([, field]) => field.type === "date" || field.type === "datetime")?.[0] ?? null;
}

// A figure week by week, the last `count` weeks up to the newest week with records (a week without any counts 0), never
// from before the first week with records: weeks before the records began would read as a rise.
export function weeklySeries(rows: AggregateRow[], key: string, count = SPARK_WEEKS): { starts: string[]; values: number[] } {
  const byWeek = new Map<string, number>();
  for (const row of rows) {
    if (typeof row.group !== "string") continue;
    const week = periodStart("week", row.group);
    byWeek.set(week, (byWeek.get(week) ?? 0) + Number(row[key] ?? 0));
  }
  const weeks = [...byWeek.keys()].sort();
  const [oldest, newest] = [weeks[0], weeks.at(-1)];
  if (!oldest || !newest) return { starts: [], values: [] };
  const end = Date.parse(`${newest}T12:00:00Z`);
  const starts = Array.from({ length: count }, (_, index) => periodStart("week", new Date(end - (count - 1 - index) * WEEK_MS).toISOString())).filter((start) => start >= oldest);
  return { starts, values: starts.map((start) => byWeek.get(start) ?? 0) };
}

// A tile that counts the records of one choice's value reads as a part of all of them: the field it counts by.
export function shareFieldOf(tile: Tile, entity: Entity | undefined): string | null {
  if (tile.metric !== "count" || !tile.where) return null;
  const conditions = Object.entries(tile.where);
  if (conditions.length !== 1) return null;
  const [field = "", value] = conditions[0] ?? [];
  return entity?.fields[field]?.type === "choice" && typeof value === "string" ? field : null;
}

// `colour`: one the part brings (a module's screen gives a tone); else the chart picks it
export type Ranked = { key: string; label: string; value: number; group: Value | undefined; colour?: string };

// A chart's groups from the largest down (by size, so money going out ranks too), for bars side by side.
export function rankedOf(chart: Chart, rows: AggregateRow[], by?: Field): Ranked[] {
  const key = chart.field ? `${chart.metric}_${chart.field}` : "count";
  return rows
    .map((row, index) => ({ key: `${String(row.group ?? "")}-${index}`, label: groupLabel(row.group, row.title, chart.period, by), value: Number(row[key] ?? 0), group: row.group }))
    .sort((left, right) => Math.abs(right.value) - Math.abs(left.value));
}

// How the start page draws a chart's groups, by what the field means (the platform's view library): a status whose
// options all carry a tone as status counts, stages in order (a status-like field counted) as a funnel, anything else
// as a breakdown from the largest down.
export type GroupPart = "status" | "funnel" | "breakdown";
const STAGED = /status|stand|stufe|phase|stage|schritt/i;
const FUNNEL_STAGES = 3;

export function groupPartOf(chart: Pick<Chart, "metric" | "by">, by: Field | undefined): GroupPart {
  const options = by?.type === "choice" ? (by.options ?? []) : [];
  if (options.length === 0) return "breakdown";
  if (options.every((option) => option.tone)) return "status";
  return chart.metric === "count" && options.length >= FUNNEL_STAGES && STAGED.test(`${chart.by} ${by?.label ?? ""}`) ? "funnel" : "breakdown";
}

// A chart's groups in the order the choice declares its options, every option once (none counted as 0).
export function inOptionOrder(chart: Chart, rows: AggregateRow[], by: Field): Ranked[] {
  const key = chart.field ? `${chart.metric}_${chart.field}` : "count";
  const counted = new Map(rows.map((row) => [String(row.group ?? ""), Number(row[key] ?? 0)]));
  return (by.options ?? []).map((option) => ({ key: option.value, label: option.label, value: counted.get(option.value) ?? 0, group: option.value }));
}

// How the start page draws a short list: sorted by a date ahead as what comes next, by a figure from the largest as
// a top list, else as a table.
export type ListPart = "next" | "top" | "table";
const FIGURES: Field["type"][] = ["int", "decimal", "money", "percent"];

// A list kept to dates before a day (overdue) looks back: what comes next would leave all of it out.
const looksBack = (where: Where | undefined, field: string) => {
  const condition = where?.[field];
  return typeof condition === "object" && condition !== null && !Array.isArray(condition) && ("lt" in condition || "lte" in condition) && !("gt" in condition || "gte" in condition);
};

export function listPartOf({ sort, where }: Pick<DashboardList, "sort" | "where">, entity: Entity | undefined): { part: ListPart; field: string | null } {
  const name = sort.replace(/^-/, "");
  const field = entity?.fields[name];
  if (!field) return { part: "table", field: null };
  if (!sort.startsWith("-") && (field.type === "date" || field.type === "datetime") && !looksBack(where, name)) return { part: "next", field: name };
  if (sort.startsWith("-") && FIGURES.includes(field.type)) return { part: "top", field: name };
  return { part: "table", field: null };
}

// The figure a short list shows beside each record: its first column that holds a figure.
export function figureColumnOf(columns: readonly string[], entity: Entity | undefined, skip: string | null): string | null {
  return columns.find((column) => column !== skip && FIGURES.includes(entity?.fields[column]?.type ?? "text")) ?? null;
}

// The change of a weekly figure against the week before; none with fewer than two weeks.
export function weekChange(values: readonly number[]): number | null {
  return values.length >= 2 ? (values.at(-1) ?? 0) - (values.at(-2) ?? 0) : null;
}

// The four largest groups in the order they came (a status's steps stay in order) and the rest as one, as many as a
// start page's chart shows without scrolling.
const BREAKDOWN_GROUPS = 4;
export function breakdownOf(groups: Ranked[]): Ranked[] {
  if (groups.length <= BREAKDOWN_GROUPS + 1) return groups;
  const largest = new Set([...groups].sort((left, right) => Math.abs(right.value) - Math.abs(left.value)).slice(0, BREAKDOWN_GROUPS));
  const rest = groups.filter((one) => !largest.has(one)).reduce((sum, one) => sum + one.value, 0);
  return [...groups.filter((one) => largest.has(one)), { key: REST, label: copy.chart.rest, value: rest, group: undefined }];
}

// Stages in order: a record counts for its stage and every stage before it.
export function reachedOf(stages: Ranked[]): Ranked[] {
  return stages.map((stage, index) => ({ ...stage, value: stages.slice(index).reduce((sum, one) => sum + one.value, 0) }));
}

// What comes next is asked from today on; a list that says where its date starts keeps that.
export function listWhereOf(list: Pick<DashboardList, "sort" | "where">, entity: Entity | undefined): Where | undefined {
  const { part, field } = listPartOf(list, entity);
  if (part !== "next" || !field || list.where?.[field] !== undefined) return list.where;
  return { ...list.where, [field]: { gte: "today" } };
}

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to.slice(0, 10)}T12:00:00Z`) - Date.parse(`${from.slice(0, 10)}T12:00:00Z`)) / DAY_MS);

// How tall a day's word and a record stand in the list of what comes next (DashboardParts' ShortList).
export const NEXT_DAY_PX = 31;
export const NEXT_ROW_PX = 45;

// What comes next, day by day from today: past records left out, each day once with its records in their order, no
// more than fill `space` (in pixels), the first one always.
export function upcomingDays(items: DataRecord[], field: string, today: string, space = Number.POSITIVE_INFINITY): { day: string; ahead: number; records: DataRecord[] }[] {
  const days = new Map<string, DataRecord[]>();
  let room = space;
  for (const record of items) {
    const value = record[field];
    if (typeof value !== "string" || value.slice(0, 10) < today) continue;
    const day = value.slice(0, 10);
    const cost = (days.has(day) ? 0 : NEXT_DAY_PX) + NEXT_ROW_PX;
    if (days.size > 0 && room < cost) break;
    room -= cost;
    days.set(day, [...(days.get(day) ?? []), record]);
  }
  return [...days].map(([day, records]) => ({ day, ahead: daysBetween(today, day), records }));
}

// A day ahead as people say it: today, tomorrow, else its weekday and date.
export function dayWord(day: string, ahead: number): string {
  if (ahead === 0) return copy.calendar.today;
  if (ahead === 1) return copy.chart.tomorrow;
  const weekday = copy.calendar.weekdays[(new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7] ?? "";
  return `${weekday} ${formatDate(day).slice(0, 6)}`;
}


// A cashflow's periods: money in (positive) and out (negative) per period, their net, and the balance they leave from
// the first period on. `current` is the period today falls in (-1 while every period still lies ahead); the ones after
// it are planned.
export type Flow = { labels: string[]; income: number[]; expense: number[]; net: number[]; balance: number[]; current: number };

export function cashflowOf(chart: Pick<Chart, "period">, rows: AggregateRow[], today: string): Flow {
  const dated = rows.filter((row) => typeof row.group === "string");
  const income = dated.map((row) => Number(row.income ?? 0));
  const expense = dated.map((row) => -Math.abs(Number(row.expense ?? 0)));
  const net = income.map((value, index) => value + (expense[index] ?? 0));
  let running = 0;
  const balance = net.map((value) => (running += value));
  const current = dated.reduce((found, row, index) => (String(row.group) <= today ? index : found), -1);
  return { labels: dated.map((row) => groupLabel(row.group, undefined, chart.period)), income, expense, net, balance, current };
}

// A line only for a dense series: more than eight periods of which a quarter or more are empty read as columns of
// coarser periods (days as weeks, weeks as months, months as years), their figures summed, until they fit.
const COARSER: Partial<Record<Period, Period>> = { day: "week", week: "month", month: "year" };
const DENSE = 0.75;

function startOf(period: Period, iso: string): string {
  if (period === "week") return periodStart("week", iso);
  if (period === "month") return `${iso.slice(0, 7)}-01`;
  return `${iso.slice(0, 4)}-01-01`;
}

export function coarsened(chart: Pick<Chart, "metric" | "period">, rows: AggregateRow[], keys: string[]): { period: Period | null | undefined; rows: AggregateRow[] } {
  let period = chart.period;
  let shown = rows;
  const dense = (some: AggregateRow[]) => some.filter((row) => keys.some((key) => Number(row[key] ?? 0) !== 0)).length >= DENSE * some.length;
  while (period && COARSER[period] && FILLED.includes(chart.metric) && shown.length > MOST_COLUMNS && !dense(shown)) {
    const next = COARSER[period] as Period;
    const merged = new Map<string, AggregateRow>();
    for (const row of shown.filter((one) => typeof one.group === "string")) {
      const at = startOf(next, String(row.group));
      const sum = merged.get(at) ?? { group: at };
      for (const key of keys) sum[key] = Number(sum[key] ?? 0) + Number(row[key] ?? 0);
      merged.set(at, sum);
    }
    shown = [...merged.values(), ...shown.filter((one) => typeof one.group !== "string")];
    period = next;
  }
  return { period, rows: shown };
}

// Money going out (every figure below zero, none above) is drawn by its size, upwards, and keeps its red.
export function outgoingOf(rows: AggregateRow[], keys: string[]): boolean {
  const values = rows.flatMap((row) => keys.map((key) => Number(row[key] ?? 0)));
  return values.some((value) => value < 0) && values.every((value) => value <= 0);
}

export function sizesOf(rows: AggregateRow[], keys: string[]): AggregateRow[] {
  return rows.map((row) => ({ ...row, ...Object.fromEntries(keys.map((key) => [key, Math.abs(Number(row[key] ?? 0))])) }));
}

// A stack's parts in one column: those above zero upwards and those below downwards, each from where the one before
// it ended.
export function stacked(values: number[]): { from: number; to: number }[] {
  let up = 0;
  let down = 0;
  return values.map((value) => {
    const from = value < 0 ? down : up;
    if (value < 0) down += value;
    else up += value;
    return { from, to: from + value };
  });
}

// A treemap's twelve largest parts and the rest of the whole as one („Sonstige“).
export const TREEMAP_PARTS = 12;
export function treemapOf(groups: Ranked[], whole: number | undefined): Ranked[] {
  const shown = groups.filter((one) => one.value > 0).slice(0, TREEMAP_PARTS);
  const rest = (whole ?? 0) - shown.reduce((sum, one) => sum + one.value, 0);
  return rest > 0 ? [...shown, { key: REST, label: copy.chart.rest, value: rest, group: undefined }] : shown;
}

// A treemap part's fill, darker the larger: steps of the accent's ramp (index.css `--color-viz-seq-*`), a declared tone
// in tints of itself as strong, the rest light grey. Text is white on the two darkest steps and ink on the others,
// at least 4.5:1 on every accent's and tone's step.
const LIGHTEST = { ramp: 100, tint: 18, dark: false };
const TREEMAP_STEPS = [
  { ramp: 600, tint: 70, dark: true },
  { ramp: 500, tint: 55, dark: true },
  { ramp: 300, tint: 40, dark: false },
  { ramp: 200, tint: 28, dark: false },
  LIGHTEST,
];
const REST_TINT = 45;
const tint = (colour: string, share: number) => `color-mix(in srgb, ${colour} ${share}%, var(--color-surface-raised))`;
export type Filled = { fill: string; dark: boolean };
export function treemapFills(parts: Ranked[]): Filled[] {
  const ranked = Math.max(1, parts.filter((one) => one.key !== REST).length);
  return parts.map((one, at) => {
    if (one.key === REST) return { fill: tint(REST_COLOUR, REST_TINT), dark: false };
    const step = TREEMAP_STEPS[Math.floor((at * TREEMAP_STEPS.length) / ranked)] ?? LIGHTEST;
    return one.colour ? { fill: tint(one.colour, step.tint), dark: false } : { fill: `var(--color-viz-seq-${step.ramp})`, dark: step.dark };
  });
}

// A name as a box can hold it: whole, else its first whole words that fit with „…“ after them, at least six letters of
// them; none otherwise.
const NAME_LETTERS = 6;
export function fittedName(name: string, fits: (text: string) => boolean): string | null {
  if (fits(name)) return name;
  const words = name.split(" ");
  const shorter = words.slice(1).map((_, at) => words.slice(0, words.length - 1 - at).join(" "));
  const shown = shorter.find((first) => first.length >= NAME_LETTERS && fits(`${first} …`));
  return shown ? `${shown} …` : null;
}

export type Box = { x: number; y: number; width: number; height: number };

// How far the parts of a row are from squares: the worst of them (1 is a square).
function worstRatio(row: number[], side: number): number {
  const sum = row.reduce((total, area) => total + area, 0);
  return Math.max(...row.map((area) => Math.max((side * side * area) / (sum * sum), (sum * sum) / (side * side * area))));
}

// Rectangles for parts by their size (largest first), each row of them along the shorter side of what is left and as
// near to squares as it gets (squarified, Bruls, Huizing and van Wijk 2000).
export function squarified(values: number[], box: Box): Box[] {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!(total > 0) || values.some((value) => !(value > 0))) return values.map(() => ({ ...box, width: 0, height: 0 }));
  const areas = values.map((value) => (value / total) * box.width * box.height);
  const placed: Box[] = [];
  let left = { ...box };
  for (let start = 0; start < areas.length; ) {
    const lying = left.width >= left.height;
    const side = lying ? left.height : left.width;
    let end = start + 1;
    while (end < areas.length && worstRatio(areas.slice(start, end + 1), side) <= worstRatio(areas.slice(start, end), side)) end += 1;
    const row = areas.slice(start, end);
    const thick = row.reduce((sum, area) => sum + area, 0) / side;
    let along = 0;
    for (const area of row) {
      const length = area / thick;
      placed.push(lying ? { x: left.x, y: left.y + along, width: thick, height: length } : { x: left.x + along, y: left.y, width: length, height: thick });
      along += length;
    }
    left = lying ? { ...left, x: left.x + thick, width: left.width - thick } : { ...left, y: left.y + thick, height: left.height - thick };
    start = end;
  }
  return placed;
}

// A histogram's ranges as the runtime counted them (`ranges`): where each starts and where the next one does.
export type Range = { from: number; upto: number; count: number };
export function rangesOf(rows: AggregateRow[]): Range[] {
  return rows.map((row) => ({ from: Number(row.group ?? 0), upto: Number(row.upto ?? 0), count: Number(row.count ?? 0) }));
}
