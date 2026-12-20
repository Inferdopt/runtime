import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { AggregateQuery, AggregateRow, Api, Chart as ChartSpec, ChartLine, DashboardList, DataRecord, Entity, Field, Tile, Value, Where } from "../api";
import { copy } from "../copy";
import { breakdownOf, cashflowOf, chartOf, coarsened, coloured, groupColour, outgoingOf, ownColour, PALETTE, sizesOf, dateFieldOf, dayWord, figureColumnOf, fittedName, groupLabel, groupPartOf, inOptionOrder, listPartOf, niceTop, periodRows, rangesOf, rankedOf, reachedOf, REST, REST_COLOUR, scaleOf, shareFieldOf, squarified, stacked, timePartOf, treemapFills, treemapOf, TREEMAP_PARTS, TREND_PERIODS, upcomingDays, weekChange, weeklySeries, type Range, type Ranked } from "../lib/charts";
import { formatBrief, formatValue, localDay } from "../lib/format";
import { textWidth } from "../lib/measure";
import { signClass } from "../lib/sign";
import { useLoad } from "../lib/useLoad";
import { useOrg } from "../org";
import { cn } from "../ui/cn";
import { FIGURE_LABEL, FIGURE_VALUE } from "../ui/Figures";
import { labelStep } from "./Chart";

// The start page's pictures in the look of the platform's view library (the platform's frontend, overview-library.tsx and
// overview-charts.tsx): a figure with its change and its last weeks as a quiet grey line; time as columns, the past
// pale and the current period strong with its figure; a status as counts with its share; stages as a funnel; groups as
// a breakdown from the largest down; what comes next by its date; a top list. Data is blue, the rest grey; only the
// current value stands on the screen, every other one shows at the pointer.

// A status in the colours its options declare (each tone its own, the same in every module), anything else grey.
const statusColour = (by: Field, value: Value | undefined) => ownColour(by, value) ?? "var(--color-line-strong)";
const percent = (part: number, whole: number) => `${Math.round(whole ? (part / whole) * 100 : 0)} %`;
// the colour of a figure by its sign (lib/sign.ts), none for a count
type SignTone = (value: number) => string | undefined;

const SPARK_WIDTH = 100;
const SPARK_HEIGHT = 32;

// A tile's figure over its last weeks: the line in grey, the newest week as a blue dot; a week's figure at the pointer.
export function Sparkline({ values, label, onPoint }: { values: number[]; label: string; onPoint?: (index: number | null) => void }) {
  if (values.length < 2) return null;
  // money going out is negative: the line spans from the lowest to the highest week, zero included
  const lowest = Math.min(0, ...values);
  const span = Math.max(0, ...values) - lowest || 1;
  const x = (index: number) => (index / (values.length - 1)) * SPARK_WIDTH;
  const y = (value: number) => SPARK_HEIGHT - 3 - ((value - lowest) / span) * (SPARK_HEIGHT - 6);
  const last = values.length - 1;
  return (
    <span role="img" aria-label={label} className="relative mt-3 block h-8" onPointerLeave={() => onPoint?.(null)}>
      <svg viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
        <polyline points={values.map((value, index) => `${x(index)},${y(value)}`).join(" ")} fill="none" stroke="var(--color-line-strong)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-strong ring-2 ring-surface-raised" style={{ left: `${x(last)}%`, top: `${(y(values[last] ?? 0) / SPARK_HEIGHT) * 100}%` }} />
      {onPoint && (
        <span className="absolute inset-0 flex">
          {values.map((_, index) => (
            <span key={index} className="min-w-0 flex-1" onPointerEnter={() => onPoint(index)} />
          ))}
        </span>
      )}
    </span>
  );
}

// A part of the whole as a thin bar on a light track of the same hue (a meter, never a ring); its share at the pointer.
function ShareBar({ part, all }: { part: number; all: number }) {
  const share = Math.max(0, Math.min(1, part / all));
  const said = copy.chart.shareOfAll(`${Math.round(share * 100)} %`);
  return (
    <span role="img" aria-label={said} title={said} className="mt-3 block h-2 overflow-hidden rounded-full bg-viz-track">
      <span className="block h-full rounded-full bg-brand-strong" style={{ width: `${share * 100}%` }} />
    </span>
  );
}

// How far a figure got towards its goal: the bar fills in blue and turns green once the goal is reached, the share
// reached under it.
function GoalBar({ value, goal, unit }: { value: number; goal: number; unit: Field }) {
  const share = goal > 0 ? value / goal : 0;
  const said = copy.chart.reached(`${Math.round(share * 100)} %`, formatValue(unit, goal));
  return (
    <span className="mt-3 flex flex-col gap-1">
      <span role="img" aria-label={said} className="block h-2 overflow-hidden rounded-full bg-viz-track">
        <span className={cn("block h-full rounded-full transition-[width] duration-500", share >= 1 ? "bg-success" : "bg-brand-strong")} style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }} />
      </span>
      <span className="text-meta text-ink-muted">{said}</span>
    </span>
  );
}

const GOAL_RADIUS = 20;
const GOAL_WIDTH = 6;

// How far a figure got towards its goal as a ring (a tile's `look: ring`): blue until the goal is reached, then green,
// the share in its middle.
export function ProgressRing({ value, goal, unit, className }: { value: number; goal: number; unit: Field; className?: string }) {
  const share = goal > 0 ? value / goal : 0;
  const shown = `${Math.round(share * 100)} %`;
  const circumference = 2 * Math.PI * GOAL_RADIUS;
  const reached = Math.max(0, Math.min(1, share)) * circumference;
  return (
    <svg viewBox="0 0 48 48" role="img" aria-label={copy.chart.reached(shown, formatValue(unit, goal))} className={cn("size-14 shrink-0 -rotate-90", className)}>
      <circle cx="24" cy="24" r={GOAL_RADIUS} fill="none" stroke="var(--color-viz-track)" strokeWidth={GOAL_WIDTH} />
      {reached > 0 && <circle cx="24" cy="24" r={GOAL_RADIUS} fill="none" stroke={share >= 1 ? "var(--color-success)" : "var(--color-brand-strong)"} strokeWidth={GOAL_WIDTH} strokeLinecap="round" strokeDasharray={`${reached} ${circumference}`} className="transition-[stroke-dasharray] duration-500" />}
      <text x="24" y="24" textAnchor="middle" dominantBaseline="central" transform="rotate(90 24 24)" className="fill-ink text-[10px] font-semibold">
        {shown}
      </text>
    </svg>
  );
}

// A tile: its label, its figure and what the figure is part of: its change against the week before and its last
// weeks when its records span a few weeks, else its share of all when it counts one choice's records (the whole beside
// the figure: "2 von 5"). These load their own figures.
export function tileMetric(tile: Pick<Tile, "metric" | "field">) {
  return { op: tile.metric, ...(tile.field ? { field: tile.field } : {}) };
}

const tileKey = (tile: Pick<Tile, "metric" | "field">) => (tile.field ? `${tile.metric}_${tile.field}` : "count");
const unitOf = (field: string | null | undefined, entity: Entity | undefined): Field => (field ? (entity?.fields[field] ?? { type: "decimal" }) : { type: "int" });

// A tile's figure as it reads: a count as a whole number, a sum in the unit of its field.
export function tileFigure(tile: Tile, entity: Entity | undefined, row: AggregateRow | undefined): string {
  const value = row?.[tileKey(tile)] ?? (tile.metric === "count" || tile.metric === "sum" ? 0 : null);
  if (value === null) return "–";
  return formatValue(unitOf(tile.field, entity), value);
}

// A tile's weeks for its trend (of an entity with a date) and the whole its figure is a share of.
export function tileReads(api: Api, module: string, tile: Tile, entity: Entity | undefined) {
  const dated = dateFieldOf(entity);
  const shareField = shareFieldOf(tile, entity);
  const metric = tileMetric(tile);
  // two tiles may share a label but not what they count
  const counted = JSON.stringify([metric, tile.where ?? null]);
  return {
    weeks: [`spark:${module}.${tile.entity}.${tile.label}:${counted}`, (signal: AbortSignal) => (dated ? api.aggregate(module, tile.entity, { metrics: [metric], group_by: dated, period: "week", where: tile.where }, signal) : Promise.resolve(null))] as const,
    whole: [`share:${module}.${tile.entity}.${tile.label}:${JSON.stringify(metric)}`, (signal: AbortSignal) => (shareField ? api.aggregate(module, tile.entity, { metrics: [metric] }, signal) : Promise.resolve(null))] as const,
  };
}

export function TileBody({ module, tile, entity, row, ready, arrow }: { module: string; tile: Tile; entity: Entity | undefined; row: AggregateRow | undefined; ready: boolean; arrow?: ReactNode }) {
  const { api } = useOrg();
  const [pointed, setPointed] = useState<number | null>(null);
  const key = tileKey(tile);
  const unit = unitOf(tile.field, entity);
  const reads = tileReads(api, module, tile, entity);
  const weeks = useLoad(...reads.weeks);
  const whole = useLoad(...reads.whole);
  const series = weeks.data ? weeklySeries(weeks.data.rows, key) : null;
  const moving = series && series.values.length >= TREND_PERIODS && series.values.some((value) => value !== 0) ? series : null;
  const change = moving ? weekChange(moving.values) : null;
  const all = Number(whole.data?.rows[0]?.count ?? 0);
  const part = Number(row?.count ?? 0);
  const goal = tile.goal ?? null;
  const ring = goal !== null && ready && tile.look === "ring";
  const Direction = !change ? Minus : change > 0 ? TrendingUp : TrendingDown;
  return (
    <>
      <span className={FIGURE_LABEL}>
        {tile.label}
        {arrow}
      </span>
      <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <span className={cn("flex items-baseline gap-1.5", !ready && "opacity-0")}>
          <span className={cn(FIGURE_VALUE, signClass(unit, row?.[key]))}>{tileFigure(tile, entity, row)}</span>
          {ready && goal === null && all > 0 && <span className="text-small text-ink-muted">{copy.chart.ofAll(formatValue({ type: "int" }, all))}</span>}
        </span>
        {ring && <ProgressRing value={Number(row?.[key] ?? 0)} goal={goal} unit={unit} />}
      </span>
      {ring && <span className="text-meta text-ink-muted">{copy.chart.goal(formatValue(unit, goal))}</span>}
      {moving && (
        <span className="mt-1 flex min-h-[1lh] items-center gap-1.5 text-small">
          {pointed !== null ? (
            <span className="text-ink">{`${groupLabel(moving.starts[pointed], undefined, "week")}: ${formatValue(unit, moving.values[pointed] ?? 0)}`}</span>
          ) : (
            change !== null && (
              <>
                <span className={cn("inline-flex items-center gap-1 font-medium text-ink-body", signClass(unit, change, true))}>
                  <Direction className="size-3.5" aria-hidden />
                  {`${change > 0 ? "+" : ""}${formatValue(unit, change)}`}
                </span>
                <span className="text-ink-muted">{copy.chart.toLastWeek}</span>
              </>
            )
          )}
        </span>
      )}
      {goal !== null && ready && !ring && <GoalBar value={Number(row?.[key] ?? 0)} goal={goal} unit={unit} />}
      {goal === null && moving && <Sparkline values={moving.values} label={copy.chart.weeks(tile.label, moving.values.join(", "))} onPoint={setPointed} />}
      {goal === null && !moving && ready && all > 0 && <ShareBar part={part} all={all} />}
    </>
  );
}

// A chart of the start page: time as columns or a line by how many periods it has (one alone as its figure), a split
// as rows per group or in one picture (stacked, side by side, as areas), a status as its counts, stages as a funnel,
// groups as a breakdown, a ranking, a ring or a treemap; a number's ranges as a histogram.
export function DashboardChart({ chart, entity, rows, splits = [], whole }: { chart: ChartSpec; entity: Entity | undefined } & ChartData) {
  const unit = unitOf(chart.field, entity);
  const format = (value: number) => formatValue(unit, value);
  const by = entity?.fields[chart.by];
  if (chart.kind === "cashflow") return <Cashflow chart={chart} rows={periodRows(chart, rows)} unit={unit} />;
  if (chart.kind === "heatmap") return <Heatmap days={new Map(rows.map((row) => [String(row.group ?? "").slice(0, 10), Number(row[tileKey(chart)] ?? 0)]))} format={format} />;
  if (chart.kind === "histogram") return <Histogram ranges={rangesOf(rows)} format={(value) => formatBrief(by ?? { type: "decimal" }, value)} />;
  if (chart.kind === "combo" && chart.line) {
    const legend = { columns: chart.field ? (entity?.fields[chart.field]?.label ?? chart.field) : copy.chart.count, line: chart.line.label };
    const lineUnit = unitOf(chart.line.field, entity);
    return <Combo chart={chart} rows={periodRows(chart, rows)} legend={legend} format={format} lineFormat={(value) => formatValue(lineUnit, value)} />;
  }
  const keys = chart.split ? splits.map((split) => split.key) : [tileKey(chart)];
  // money going out is drawn by its size and keeps its red
  const outgoing = outgoingOf(rows, keys);
  const sized = outgoing ? sizesOf(rows, keys) : rows;
  const tone = (value: number) => signClass(unit, outgoing ? -value : value);
  if (chart.period) {
    const shown = coarsened(chart, periodRows(chart, sized), keys);
    const over = { ...chart, period: shown.period };
    if (chart.split && (chart.kind === "area" || typeof chart.stack === "boolean")) return <SplitColumns chart={over} rows={shown.rows} splits={splits} field={entity?.fields[chart.split]} format={format} tone={tone} />;
    if (chart.split) return <SplitRows chart={over} rows={shown.rows} splits={splits} field={entity?.fields[chart.split]} format={format} tone={tone} />;
    const TimeView = { figure: PeriodFigure, columns: Columns, line: AreaLine }[timePartOf(chart, shown.rows.length)];
    return <TimeView drawn={chartOf(over, shown.rows, by)} format={format} tone={tone} />;
  }
  const ordered = by?.type === "choice";
  if (chart.kind === "ranking") return <Ranking groups={rankedOf(chart, sized, by).slice(0, chart.limit ?? RANKING_BARS)} format={format} tone={tone} />;
  if (chart.kind === "treemap") return <Treemap parts={treemapOf(rankedOf(chart, sized, by), outgoing ? Math.abs(whole ?? 0) : whole).map((one) => ({ ...one, colour: ownColour(by, one.group) }))} format={format} />;
  if (chart.kind === "donut") return <Donut groups={ordered && by ? inOptionOrder(chart, sized, by) : rankedOf(chart, sized, by)} by={ordered ? by : undefined} format={format} brief={(value) => formatBrief(unit, value)} />;
  const part = chart.kind === "funnel" ? "funnel" : groupPartOf(chart, by);
  if (part === "status" && by) return <StatusCounts groups={inOptionOrder(chart, sized, by)} by={by} format={format} />;
  if (part === "funnel" && by) return <Funnel stages={reachedOf(inOptionOrder(chart, sized, by))} format={format} />;
  return <Breakdown groups={rankedOf(chart, sized, by)} format={format} tone={tone} />;
}

const RING_RADIUS = 40;
const RING_WIDTH = 14;
// a hairline of the surface between two parts, in degrees of the ring
const RING_GAP = 1.2;
// The middle of the ring: what a figure there may span (of the 100 the ring is drawn in), its largest letters, and
// how wide a letter of its digits is against its height.
const RING_MIDDLE = 2 * (RING_RADIUS - RING_WIDTH / 2) - 8;
const MIDDLE_LETTERS = 11;
const DIGIT_WIDTH = 0.6;

// The parts of a whole as a ring (Anteile): the four largest and the rest, the whole in its middle, each part beside it
// with its colour (its tone, else the palette's), figure and share; a part at the pointer stands out, the others pale.
export function Donut({ groups, by, format, brief = format }: { groups: Ranked[]; by?: Field; format: (value: number) => string; brief?: (value: number) => string }) {
  const [pointed, setPointed] = useState<string | null>(null);
  const shown = coloured(breakdownOf(groups.filter((one) => one.value !== 0)), by);
  const whole = shown.reduce((sum, one) => sum + Math.abs(one.value), 0);
  if (whole === 0) return <p className="text-body text-ink-muted">{copy.chart.empty}</p>;
  const circumference = 2 * Math.PI * RING_RADIUS;
  const shares = shown.map((one) => Math.abs(one.value) / whole);
  const gap = shown.length > 1 ? (RING_GAP / 360) * circumference : 0;
  // each part starts where the ones before it end
  const arcs = shown.map((one, at) => ({ one, colour: one.colour, length: Math.max(0, (shares[at] ?? 0) * circumference - gap), offset: -shares.slice(0, at).reduce((sum, share) => sum + share, 0) * circumference }));
  const focus = shown.find((one) => one.key === pointed);
  // the whole in the middle, in short and smaller where it would run over the ring; the legend has every figure
  const middle = focus ? percent(Math.abs(focus.value), whole) : brief(whole);
  const middleSize = Math.min(MIDDLE_LETTERS, RING_MIDDLE / (middle.length * DIGIT_WIDTH));
  return (
    <div className="@container flex min-h-0 flex-1 items-center gap-6 @max-[22rem]:gap-3" onPointerLeave={() => setPointed(null)}>
      <svg viewBox="0 0 100 100" role="img" aria-label={shown.map((one) => `${one.label} ${percent(Math.abs(one.value), whole)}`).join(", ")} className="size-32 shrink-0 -rotate-90 @max-[22rem]:size-20">
        <circle cx="50" cy="50" r={RING_RADIUS} fill="none" stroke="var(--color-viz-track)" strokeWidth={RING_WIDTH} />
        {arcs.map(({ one, colour: stroke, length, offset }) => (
          <circle key={one.key} cx="50" cy="50" r={RING_RADIUS} fill="none" stroke={stroke} strokeWidth={RING_WIDTH} strokeDasharray={`${length} ${circumference}`} strokeDashoffset={offset} onPointerEnter={() => setPointed(one.key)} className={cn("transition-opacity duration-100", pointed !== null && pointed !== one.key && "opacity-40")} />
        ))}
        <text x="50" y="50" textAnchor="middle" dominantBaseline="central" transform="rotate(90 50 50)" fontSize={middleSize} className="fill-ink font-semibold">
          {middle}
        </text>
      </svg>
      <ul className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {arcs.map(({ one, colour: fill }) => (
          <li key={one.key} aria-label={`${one.label}: ${format(one.value)}`} onPointerEnter={() => setPointed(one.key)} className="flex items-center gap-2.5 py-1 text-body @max-[22rem]:gap-1.5 @max-[22rem]:py-0.5 @max-[22rem]:text-small">
            <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: fill }} />
            <span className={cn("min-w-0 flex-1 truncate transition-colors duration-100", pointed === one.key ? "text-ink" : "text-ink-body")}>{one.label}</span>
            <span className="font-medium whitespace-nowrap text-ink">{format(one.value)}</span>
            <span className="w-10 shrink-0 text-right text-meta text-ink-muted @max-[22rem]:hidden">{percent(Math.abs(one.value), whole)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// how many weeks a heatmap shows back from this one: as many as fit its width, at least 18 and at most a year
export const HEAT_WEEKS = { least: 18, most: 53 };
const HEAT_GAP_PX = 3;
// a day's cell at most this tall (px)
const HEAT_CELL_PX = 24;
const HEAT_TONES = ["bg-viz-track", "bg-viz-seq-100", "bg-viz-seq-300", "bg-viz-seq-500", "bg-viz-seq-700"];

// When it is busy: one cell per day of the last weeks, a column per week and a row per weekday, darker the more there
// was (five steps from the busiest day down); the day and its figure at the pointer.
export function Heatmap({ days: byDay, format }: { days: Map<string, number>; format: (value: number) => string }) {
  const [pointed, setPointed] = useState<string | null>(null);
  // cells as tall as the chart allows, as many weeks of them as fill its width; where the fewest weeks do not fit,
  // smaller cells, so the weeks never run out of the chart
  const { box, width, height } = usePointed();
  const tall = Math.max(0, Math.min(HEAT_CELL_PX, (height - 6 * HEAT_GAP_PX) / 7));
  const count = Math.min(HEAT_WEEKS.most, Math.max(HEAT_WEEKS.least, Math.floor((width + HEAT_GAP_PX) / (tall + HEAT_GAP_PX))));
  const wide = Math.max(0, Math.floor((width - (count - 1) * HEAT_GAP_PX) / count));
  const grid = { gridTemplateColumns: `repeat(${count}, ${wide}px)`, gridTemplateRows: `repeat(7, ${Math.floor(Math.min(tall, wide))}px)`, gap: HEAT_GAP_PX };
  const today = localDay(new Date());
  const monday = heatMonday(today);
  const weeks = Array.from({ length: count }, (_, back) => heatShift(monday, -7 * (count - 1 - back)));
  const top = Math.max(0, ...weeks.flatMap((start) => Array.from({ length: 7 }, (_, day) => byDay.get(heatShift(start, day)) ?? 0)));
  const step = (value: number) => (value <= 0 || top === 0 ? 0 : Math.min(HEAT_TONES.length - 1, Math.ceil((value / top) * (HEAT_TONES.length - 1))));
  const said = pointed ? copy.chart.heatDay(formatDay(pointed), format(byDay.get(pointed) ?? 0)) : null;
  return (
    <figure className="flex min-h-0 flex-1 flex-col gap-2" onPointerLeave={() => setPointed(null)}>
      <figcaption className="min-h-[18px] text-meta text-ink-muted">{said ? <span className="text-ink">{said}</span> : `${formatDay(weeks[0] ?? today)} – ${formatDay(today)}`}</figcaption>
      <div className="flex min-h-0 flex-1 gap-1.5">
        <span className="grid shrink-0 text-[10px] leading-none text-ink-faint" style={{ gridTemplateRows: grid.gridTemplateRows, gap: grid.gap }}>
          {copy.calendar.weekdays.map((weekday, at) => (
            <span key={weekday} className="flex h-full items-center">{at % 2 === 0 ? weekday : ""}</span>
          ))}
        </span>
        <div ref={box} className="min-h-0 min-w-0 flex-1">
          <span className="grid grid-flow-col" style={grid}>
            {weeks.flatMap((start) =>
              Array.from({ length: 7 }, (_, day) => {
                const date = heatShift(start, day);
                const later = date > today;
                const value = byDay.get(date) ?? 0;
                return <span key={date} aria-label={copy.chart.heatDay(formatDay(date), format(value))} onPointerEnter={() => setPointed(later ? null : date)} className={cn("rounded-[3px] transition-opacity duration-100", later ? "bg-transparent" : HEAT_TONES[step(value)], pointed === date && "ring-2 ring-ink")} />;
              }),
            )}
          </span>
        </div>
      </div>
      <span className="flex items-center justify-end gap-1 text-[10px] text-ink-faint">
        {copy.chart.less}
        {HEAT_TONES.map((tone) => (
          <span key={tone} aria-hidden className={cn("size-2.5 rounded-[2px]", tone)} />
        ))}
        {copy.chart.more}
      </span>
    </figure>
  );
}

const heatShift = (day: string, days: number) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const heatMonday = (day: string) => heatShift(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
const formatDay = (day: string) => formatValue({ type: "date" }, day);

// What a chart of the start page loads: its aggregate; for a ranking and a treemap the largest groups first, a treemap
// with the whole its rest is part of; for a histogram the ranges; for a combo the line's figure per period beside the
// columns'; for a cashflow the money in and the money out per period, each side by the amount's sign or by the records
// `income` and `expense` name, in one row per period.
export type SplitGroup = { key: string; group: AggregateRow["group"]; title: AggregateRow["title"] };
export type ChartData = { rows: AggregateRow[]; splits?: SplitGroup[]; whole?: number };
const SPLIT_ROWS = 5;
export const RANKING_BARS = 10;
// a combo's line, beside the columns' figure in each period's row
const LINE = "line";

export async function chartRows(api: Api, module: string, chart: ChartSpec, signal: AbortSignal): Promise<ChartData> {
  const ask = (query: AggregateQuery) => api.aggregate(module, chart.entity, query, signal);
  const asked = { metrics: [tileMetric(chart)], group_by: chart.by, period: chart.period, where: chart.where };
  if (chart.split) return splitRows(api, module, chart, chart.split, signal);
  // a heatmap's days, from the Monday its first week starts on
  if (chart.kind === "heatmap") return ask({ ...asked, period: "day", where: { ...chart.where, [chart.by]: { gte: `today-${HEAT_WEEKS.most * 7 + 6}` } } });
  if (chart.kind === "histogram") return ask({ ...asked, ranges: true });
  if (chart.kind === "ranking") return largestFirst(ask, asked, tileKey(chart), chart.limit ?? RANKING_BARS);
  if (chart.kind === "treemap") {
    const [parts, all] = await Promise.all([largestFirst(ask, asked, tileKey(chart), TREEMAP_PARTS), ask({ metrics: asked.metrics, where: chart.where })]);
    return { rows: parts.rows, whole: Number(all.rows[0]?.[tileKey(chart)] ?? 0) };
  }
  if (chart.kind === "combo" && chart.line) return comboRows(ask, asked, chart.line);
  if (chart.kind !== "cashflow" || !chart.field) return ask(asked);
  const field = chart.field;
  const kinded = Object.keys(chart.income ?? {}).length > 0;
  const sides: [string, Where][] = [
    ["income", kinded ? (chart.income ?? {}) : { [field]: { gt: 0 } }],
    ["expense", kinded ? (chart.expense ?? {}) : { [field]: { lt: 0 } }],
  ];
  const answers = await Promise.all(sides.map(([, side]) => ask({ ...asked, metrics: [{ op: "sum", field }], where: { ...chart.where, ...side } })));
  const periods = new Map<string, AggregateRow>();
  answers.forEach(({ rows }, at) => {
    for (const row of rows) {
      const group = String(row.group ?? "");
      periods.set(group, { ...(periods.get(group) ?? { group: row.group }), [sides[at]![0]]: Number(row[`sum_${field}`] ?? 0) });
    }
  });
  return { rows: [...periods.values()].sort((left, right) => String(left.group).localeCompare(String(right.group))) };
}

type Ask = (query: AggregateQuery) => Promise<{ rows: AggregateRow[] }>;

// The largest groups first, no more than are shown; money going out (no figure above zero) by its size, so the most
// going out first.
async function largestFirst(ask: Ask, asked: AggregateQuery, key: string, limit: number) {
  const largest = await ask({ ...asked, sort: `-${key}`, limit });
  return outgoingOf(largest.rows, [key]) ? ask({ ...asked, sort: key, limit }) : largest;
}

// A combo's columns and its line per period, the line kept to the chart's `where` and its own.
async function comboRows(ask: Ask, asked: AggregateQuery, line: ChartLine): Promise<ChartData> {
  const [columns, drawn] = await Promise.all([ask(asked), ask({ ...asked, metrics: [tileMetric(line)], where: { ...asked.where, ...line.where } })]);
  const periods = new Map(columns.rows.map((row) => [String(row.group ?? ""), row]));
  for (const row of drawn.rows) {
    const group = String(row.group ?? "");
    periods.set(group, { ...(periods.get(group) ?? { group: row.group }), [LINE]: row[tileKey(line)] ?? null });
  }
  return { rows: [...periods.values()].sort((left, right) => String(left.group ?? "").localeCompare(String(right.group ?? ""))) };
}

// A chart over time split by a group (expenses per category and month): the five largest groups each over the periods,
// and the rest as one, as the whole per period less theirs; one row per period with a figure per group.
async function splitRows(api: Api, module: string, chart: ChartSpec, split: string, signal: AbortSignal): Promise<{ rows: AggregateRow[]; splits: SplitGroup[] }> {
  const metric = tileMetric(chart);
  const key = tileKey(chart);
  const over = { metrics: [metric], group_by: chart.by, period: chart.period };
  const [groups, whole] = await Promise.all([
    api.aggregate(module, chart.entity, { metrics: [metric], group_by: split, where: chart.where }, signal),
    api.aggregate(module, chart.entity, { ...over, where: chart.where }, signal),
  ]);
  const ranked = groups.rows.filter((row) => row.group !== null && row.group !== undefined).sort((left, right) => Math.abs(Number(right[key] ?? 0)) - Math.abs(Number(left[key] ?? 0)));
  const largest = ranked.slice(0, SPLIT_ROWS);
  const each = await Promise.all(largest.map((row) => api.aggregate(module, chart.entity, { ...over, where: { ...chart.where, [split]: row.group as Value } }, signal)));
  const splits: SplitGroup[] = largest.map((row, at) => ({ key: `split_${at}`, group: row.group, title: row.title }));
  const periods = new Map(whole.rows.map((row) => [String(row.group ?? ""), { group: row.group, [REST]: Number(row[key] ?? 0) } as AggregateRow]));
  each.forEach(({ rows }, at) => {
    for (const row of rows) {
      const period = periods.get(String(row.group ?? "")) ?? { group: row.group, [REST]: 0 };
      const value = Number(row[key] ?? 0);
      periods.set(String(row.group ?? ""), { ...period, [`split_${at}`]: value, [REST]: Number(period[REST] ?? 0) - value });
    }
  });
  const rest = ranked.length > SPLIT_ROWS ? [{ key: REST, group: null, title: copy.chart.rest }] : [];
  return { rows: [...periods.values()].sort((left, right) => String(left.group).localeCompare(String(right.group))), splits: [...splits, ...rest] };
}

const FLOW_COLUMN = "clamp(6px, 36%, 22px)";

// Money in and out over time (asked for on 2026-12-02: „ein nicer Cashflow-View“): the balance so far as the figure with
// the current period's net beside it; above, the balance as one line; below, each period's money in (green, up) and
// out (red, down) on the same time axis: two charts, never two scales in one. Periods after the current one are
// planned and drawn pale; every other figure shows at the pointer. With fewer than three periods there is no course to
// draw: the figure and the columns alone.
function Cashflow({ chart, rows, unit }: { chart: ChartSpec; rows: AggregateRow[]; unit: Field }) {
  const flow = cashflowOf(chart, rows, localDay(new Date()));
  const { labels, income, expense, net, balance } = flow;
  const { box, width, pointed, setPointed } = usePointed();
  const format = (value: number) => formatValue(unit, value);
  const signed = (value: number) => `${value > 0 ? "+" : ""}${format(value)}`;
  const tone = (value: number) => signClass({ ...unit, signed: true }, value);
  const current = flow.current >= 0 ? flow.current : null;
  const shown = pointed ?? current ?? labels.length - 1;
  const now = current === null ? 0 : (balance[current] ?? 0);
  const line = scaleOf(balance, niceTop(Math.max(0, ...balance)));
  // no axis reads these columns, so the largest fills its half of the band
  const swing = Math.max(1, ...income, ...expense.map(Math.abs));
  const x = (index: number) => ((index + 0.5) / Math.max(1, labels.length)) * 100;
  const points = (from: number, to: number) => balance.slice(from, to + 1).map((value, at) => `${x(from + at)},${line.y(value)}`).join(" ");
  const area = (to: number) => `${x(0)},${line.y(0)} ${points(0, to)} ${x(to)},${line.y(0)}`;
  const last = labels.length - 1;
  const settled = current ?? -1;
  const planned = (index: number) => index > settled;
  return (
    <figure className="flex min-h-0 flex-1 flex-col">
      <figcaption className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="flex items-baseline gap-1.5">
          <span className={cn("text-heading font-semibold tracking-[-0.02em] text-ink", tone(now))}>{format(now)}</span>
          <span className="text-meta text-ink-muted">{copy.chart.balance}</span>
        </span>
        <span className="min-h-[18px] text-meta text-ink-muted">
          {`${labels[shown] ?? ""}: `}
          <span className={tone(income[shown] ?? 0)}>{signed(income[shown] ?? 0)}</span>
          {" · "}
          <span className={tone(expense[shown] ?? 0)}>{signed(expense[shown] ?? 0)}</span>
          {` · ${copy.chart.net} `}
          <span className={cn("font-medium", tone(net[shown] ?? 0) ?? "text-ink")}>{signed(net[shown] ?? 0)}</span>
        </span>
        <span aria-hidden className="ml-auto flex items-center gap-3 text-meta text-ink-muted">
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-success" />{copy.chart.income}</span>
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-danger" />{copy.chart.expense}</span>
        </span>
      </figcaption>
      <div
        ref={box}
        role="img"
        aria-label={labels.map((label, index) => copy.chart.flowAt(label, format(income[index] ?? 0), format(Math.abs(expense[index] ?? 0)), format(net[index] ?? 0))).join("; ")}
        className="relative flex min-h-0 flex-1 flex-col"
        onPointerLeave={() => setPointed(null)}
      >
        <div className={cn("relative min-h-0 flex-[2]", labels.length < TREND_PERIODS && "hidden")}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
            {settled >= 0 && <polygon points={area(settled)} fill="var(--color-brand-strong)" fillOpacity="0.08" />}
            {settled >= 0 && <polyline points={points(0, settled)} fill="none" stroke="var(--color-brand-strong)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
            {settled < last && <polyline points={points(Math.max(0, settled), last)} fill="none" stroke="var(--color-viz-seq-300)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
          </svg>
          {line.negative && <ZeroLine at={line.y(0)} />}
          <span className={cn("absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface-raised", planned(shown) ? "bg-viz-seq-300" : "bg-brand-strong")} style={{ left: `${x(shown)}%`, top: `${line.y(balance[shown] ?? 0)}%` }} />
        </div>
        <div className="relative mt-3 min-h-0 flex-[3]">
          <ZeroLine at={50} />
          {labels.map((label, index) => (
            <span key={`${label}-${index}`} className={cn("absolute inset-y-0", planned(index) && "opacity-45")} style={{ left: `${(index / labels.length) * 100}%`, width: `${100 / labels.length}%` }}>
              <span className={cn("absolute left-1/2 -translate-x-[calc(100%+1px)] rounded-t-[3px] bg-success", index === pointed && "brightness-110")} style={{ width: FLOW_COLUMN, bottom: "50%", height: `${((income[index] ?? 0) / swing) * 50}%` }} />
              <span className={cn("absolute left-1/2 translate-x-px rounded-b-[3px] bg-danger", index === pointed && "brightness-110")} style={{ width: FLOW_COLUMN, top: "50%", height: `${(Math.abs(expense[index] ?? 0) / swing) * 50}%` }} />
            </span>
          ))}
        </div>
        <div className="absolute inset-0 flex">
          {labels.map((label, index) => (
            <span key={`${label}-${index}`} className="min-w-0 flex-1" onPointerEnter={() => setPointed(index)} />
          ))}
        </div>
      </div>
      <PeriodLabels labels={labels} width={width} strong={current} />
    </figure>
  );
}

// A chart over time split by a group, as small multiples: one row per group (the largest first, the rest last), its
// periods as small columns on one scale every row shares, its sum at the end; the current period strong, the period
// and group at the pointer, the first and last period under the columns.
function SplitRows({ chart, rows, splits, field, format, tone }: { chart: ChartSpec; rows: AggregateRow[]; splits: SplitGroup[]; field: Field | undefined; format: (value: number) => string; tone: SignTone }) {
  const [pointed, setPointed] = useState<{ row: number; period: number } | null>(null);
  const dated = rows.filter((row) => typeof row.group === "string");
  const labels = dated.map((row) => groupLabel(row.group, undefined, chart.period));
  const at = (split: SplitGroup | undefined, period: number) => (split ? Number(dated[period]?.[split.key] ?? 0) : 0);
  const largest = Math.max(1, ...splits.flatMap((split) => dated.map((_, period) => Math.abs(at(split, period)))));
  const nameOf = (split: SplitGroup | undefined) => (!split ? "" : split.key === REST ? copy.chart.rest : groupLabel(split.group, split.title, null, field));
  const current = labels.length - 1;
  const shown = pointed ?? { row: 0, period: current };
  const value = at(splits[shown.row], shown.period);
  const row = "grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_minmax(5.5rem,auto)] gap-3";
  return (
    <figure className="flex min-h-0 flex-1 flex-col">
      <figcaption className="mb-1 min-h-[18px] truncate text-meta text-ink-muted">
        {`${labels[shown.period] ?? ""} · ${nameOf(splits[shown.row])}: `}
        <span className={cn("font-medium text-ink", tone(value))}>{format(value)}</span>
      </figcaption>
      <ul className="flex min-h-0 flex-1 flex-col" onPointerLeave={() => setPointed(null)}>
        {splits.map((split, index) => {
          const total = dated.reduce((sum, _, period) => sum + at(split, period), 0);
          return (
            <li key={split.key} aria-label={`${nameOf(split)}: ${labels.map((label, period) => `${label} ${format(at(split, period))}`).join(", ")}`} className={cn(row, "min-h-0 flex-1 items-end py-0.5")}>
              <span className="truncate text-small text-ink-body">{nameOf(split)}</span>
              <span className="flex h-full min-h-3 items-end gap-0.5 border-b border-line-soft">
                {dated.map((_, period) => (
                  <span key={period} className="relative h-full min-w-0 flex-1" onPointerEnter={() => setPointed({ row: index, period })}>
                    <span
                      className={cn("absolute bottom-0 left-1/2 -translate-x-1/2 rounded-t-[2px]", period === current ? "bg-brand-strong" : pointed?.row === index && pointed.period === period ? "bg-viz-seq-300" : "bg-viz-seq-200")}
                      style={{ width: "clamp(3px, 70%, 18px)", height: `${(Math.abs(at(split, period)) / largest) * 100}%` }}
                    />
                  </span>
                ))}
              </span>
              <span className={cn("text-right text-small font-medium whitespace-nowrap text-ink", tone(total))}>{format(total)}</span>
            </li>
          );
        })}
      </ul>
      <div aria-hidden className={cn(row, "pt-1 text-meta text-ink-muted")}>
        <span />
        <span className="flex justify-between">
          <span>{labels[0]}</span>
          {labels.length > 1 && <span className="font-medium text-ink">{labels[current]}</span>}
        </span>
        <span />
      </div>
    </figure>
  );
}

// The share a part shows at the pointer: it keeps its room, so nothing moves when it appears.
const AT_POINTER = "w-10 shrink-0 text-right text-meta text-ink-muted transition-opacity duration-100";

// Groups from the largest down, the five largest and the rest as one: bars in one blue on a light track, the figure at
// the bar's end, its share of all at the pointer.
function Breakdown({ groups, format, tone }: { groups: Ranked[]; format: (value: number) => string; tone: SignTone }) {
  const [pointed, setPointed] = useState<string | null>(null);
  const shown = breakdownOf(groups);
  const largest = Math.max(1, ...shown.map((one) => Math.abs(one.value)));
  const whole = shown.reduce((sum, one) => sum + Math.abs(one.value), 0);
  return (
    <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto_auto] gap-x-3 overflow-y-auto" onPointerLeave={() => setPointed(null)}>
      {shown.map((one) => (
        <li key={one.key} aria-label={`${one.label}: ${format(one.value)}`} onPointerEnter={() => setPointed(one.key)} className="col-span-4 grid grid-cols-subgrid items-center py-1.5 text-body">
          <span className={cn("truncate transition-colors duration-100", pointed === one.key ? "text-ink" : "text-ink-body")}>{one.label}</span>
          <span className="block h-2.5 rounded-full bg-viz-track">
            <span className={cn("block h-full rounded-full bg-brand-strong transition-opacity duration-100", pointed !== null && pointed !== one.key && "opacity-60")} style={{ width: `${Math.max(2, (Math.abs(one.value) / largest) * 100)}%` }} />
          </span>
          <span className={cn("text-right text-small font-medium whitespace-nowrap text-ink", tone(one.value))}>{format(one.value)}</span>
          <span className={cn(AT_POINTER, pointed === one.key ? "opacity-100" : "opacity-0")}>{percent(Math.abs(one.value), whole)}</span>
        </li>
      ))}
    </ul>
  );
}

// A status: one thin bar of all records in the colours of what each status means, each status under it with its word
// and count, its share at the pointer, all of them together at the bottom.
function StatusCounts({ groups, by, format }: { groups: Ranked[]; by: Field; format: (value: number) => string }) {
  const [pointed, setPointed] = useState<string | null>(null);
  const whole = groups.reduce((sum, one) => sum + Math.abs(one.value), 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col" onPointerLeave={() => setPointed(null)}>
      <span role="img" aria-label={groups.map((one) => `${one.label} ${percent(Math.abs(one.value), whole)}`).join(", ")} className="mb-2 flex h-2 shrink-0 gap-0.5 overflow-hidden rounded-full bg-viz-track">
        {groups.map(
          (one) =>
            one.value !== 0 && (
              <span key={one.key} onPointerEnter={() => setPointed(one.key)} className={cn("h-full transition-opacity duration-100", pointed !== null && pointed !== one.key && "opacity-60")} style={{ width: `${(Math.abs(one.value) / (whole || 1)) * 100}%`, background: statusColour(by, one.group) }} />
            ),
        )}
      </span>
      <ul className="flex min-h-0 flex-col overflow-y-auto">
        {groups.map((one) => (
          <li key={one.key} aria-label={`${one.label}: ${format(one.value)}`} onPointerEnter={() => setPointed(one.key)} className="flex items-center gap-2.5 py-1 text-body">
            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: statusColour(by, one.group) }} />
            <span className={cn("min-w-0 flex-1 truncate transition-colors duration-100", pointed === one.key ? "text-ink" : "text-ink-body")}>{one.label}</span>
            <span className="font-medium text-ink">{format(one.value)}</span>
            <span className={cn(AT_POINTER, pointed === one.key ? "opacity-100" : "opacity-0")}>{percent(Math.abs(one.value), whole)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-auto flex items-center gap-2.5 border-t border-hairline pt-1.5 text-body">
        <span className="min-w-0 flex-1 text-ink-muted">{copy.chart.total}</span>
        <span className="font-medium text-ink">{format(whole)}</span>
        <span className="w-10 shrink-0" />
      </p>
    </div>
  );
}

// Dark to light down the stages, as the platform's funnel steps them.
const STAGE_TONES = ["bg-viz-seq-700", "bg-viz-seq-600", "bg-viz-seq-500", "bg-viz-seq-400", "bg-viz-seq-300"];
const stageTone = (index: number, count: number) => STAGE_TONES[count <= 1 ? 0 : Math.round((index / (count - 1)) * (STAGE_TONES.length - 1))];

// Stages in their order and how many reached each, as centred bars narrowing down; the way from the first to the last
// above, a stage's share of the one before at the pointer.
export function Funnel({ stages, format }: { stages: Ranked[]; format: (value: number) => string }) {
  const [pointed, setPointed] = useState<number | null>(null);
  const first = Math.abs(stages[0]?.value ?? 0);
  const last = Math.abs(stages.at(-1)?.value ?? 0);
  const one = pointed === null ? null : stages[pointed];
  const before = pointed === null ? null : stages[pointed - 1];
  return (
    <figure className="flex min-h-0 flex-1 flex-col">
      <figcaption className="mb-1 min-h-[18px] text-meta text-ink-muted">
        {one ? <span className="text-ink">{`${one.label}: ${format(one.value)}${before ? ` · ${copy.chart.ofBefore(percent(Math.abs(one.value), Math.abs(before.value)))}` : ""}`}</span> : `${format(first)} → ${format(last)} · ${percent(last, first)}`}
      </figcaption>
      <ol className="grid min-h-0 flex-1 auto-rows-min grid-cols-[minmax(0,min(9rem,30%))_1fr] gap-x-4 gap-y-0.5 overflow-y-auto" onPointerLeave={() => setPointed(null)}>
        {stages.map((stage, index) => (
          <li key={stage.key} aria-label={`${stage.label}: ${format(stage.value)}`} onPointerEnter={() => setPointed(index)} className="col-span-2 grid grid-cols-subgrid items-center">
            <span className={cn("truncate text-body transition-colors duration-100", pointed === index ? "text-ink" : "text-ink-body")}>{stage.label}</span>
            <span className="flex h-8 justify-center">
              <span className={cn("h-full rounded-[6px] transition-opacity duration-100", stageTone(index, stages.length), pointed !== null && pointed !== index && "opacity-60")} style={{ width: `${Math.max(2, (Math.abs(stage.value) / Math.max(1, first)) * 100)}%` }} />
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

function ZeroLine({ at }: { at: number }) {
  return <span aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-line-strong" style={{ top: `${at}%` }} />;
}

function usePointed() {
  const box = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [pointed, setPointed] = useState<number | null>(null);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { box, width, height, pointed, setPointed };
}

function PeriodLabels({ labels, width, strong }: { labels: string[]; width: number; strong: number | null }) {
  const step = labelStep(labels.length, width);
  // the strong period's label is always written; one written too close beside it would run into it
  const written = (index: number) => index === strong || (index % step === 0 && (strong === null || Math.abs(strong - index) >= step));
  // a label wider than its period stands inside the chart at either end
  const edge = (index: number) => (step === 1 ? "justify-center" : index === 0 ? "justify-start" : index === labels.length - 1 ? "justify-end" : "justify-center");
  return (
    <div className="flex pt-1.5">
      {labels.map((label, index) => (
        <span key={`${label}-${index}`} className={cn("flex min-w-0 flex-1 text-meta", edge(index), index === strong ? "font-medium text-ink" : "text-ink-muted")}>
          <span className={step > 1 ? "whitespace-nowrap" : "min-w-0 truncate"}>{written(index) ? label : ""}</span>
        </span>
      ))}
    </div>
  );
}

// One period alone: its figure as a tile shows one, and the period it is of.
function PeriodFigure({ drawn, format, tone }: { drawn: ReturnType<typeof chartOf>; format: (value: number) => string; tone: SignTone }) {
  return (
    <figure className="flex min-h-0 flex-1 flex-col justify-center">
      <span className={cn(FIGURE_VALUE, tone(drawn.series[0]?.values[0] ?? 0))}>{format(drawn.series[0]?.values[0] ?? 0)}</span>
      <figcaption className="mt-1 text-meta text-ink-muted">{drawn.labels[0]}</figcaption>
    </figure>
  );
}

// A column takes 60 % of its band, 12 to 40 px (the platform's docs/DATAVIZ.md), so a few never turn into slabs.
const COLUMN_WIDTH = "clamp(12px, 60%, 40px)";

// Time as columns: the past periods pale, the current one strong with its figure above the chart; any other figure
// at the pointer.
function Columns({ drawn, format, tone }: { drawn: ReturnType<typeof chartOf>; format: (value: number) => string; tone: SignTone }) {
  const { labels, series, top } = drawn;
  const values = series[0]?.values ?? [];
  const { box, width, pointed, setPointed } = usePointed();
  const { y, negative } = scaleOf(values, top);
  const current = values.length - 1;
  const shown = pointed ?? current;
  return (
    <figure className="flex min-h-0 flex-1 flex-col">
      <figcaption className="mb-1 min-h-[18px] text-meta text-ink-muted">
        <span className={pointed === null ? "font-medium text-ink" : "text-ink"}>
          {`${labels[shown] ?? ""}: `}
          <span className={tone(values[shown] ?? 0)}>{format(values[shown] ?? 0)}</span>
        </span>
      </figcaption>
      <div ref={box} role="img" aria-label={labels.map((label, index) => `${label} ${format(values[index] ?? 0)}`).join(", ")} className="relative flex min-h-0 flex-1 gap-1.5 border-b border-line-soft" onPointerLeave={() => setPointed(null)}>
        {values.map((value, index) => (
          <span key={index} className="relative min-w-0 flex-1" onPointerEnter={() => setPointed(index)}>
            <span
              className={cn("absolute left-1/2 -translate-x-1/2 rounded-[3px]", index === current ? "bg-brand-strong" : index === pointed ? "bg-viz-seq-300" : "bg-viz-seq-200")}
              style={{ width: COLUMN_WIDTH, top: `${Math.min(y(value), y(0))}%`, height: `${Math.max(1, Math.abs(y(0) - y(value)))}%` }}
            />
          </span>
        ))}
        {negative && <ZeroLine at={y(0)} />}
      </div>
      <PeriodLabels labels={labels} width={width} strong={current} />
    </figure>
  );
}

// Time as one calm line over a pale area: a dot at its end, or at the period the pointer is on, with its figure.
function AreaLine({ drawn, format, tone }: { drawn: ReturnType<typeof chartOf>; format: (value: number) => string; tone: SignTone }) {
  const { labels, series, top } = drawn;
  const values = series[0]?.values ?? [];
  const { box, width, pointed, setPointed } = usePointed();
  const { y, negative } = scaleOf(values, top);
  const x = (index: number) => ((index + 0.5) / Math.max(1, values.length)) * 100;
  const line = values.map((value, index) => `${x(index)},${y(value)}`).join(" ");
  const area = values.length ? `${x(0)},${y(0)} ${line} ${x(values.length - 1)},${y(0)}` : "";
  const current = values.length - 1;
  const shown = pointed ?? current;
  return (
    <figure className="flex min-h-0 flex-1 flex-col">
      <figcaption className="mb-1 min-h-[18px] text-meta text-ink-muted">
        <span className={pointed === null ? "font-medium text-ink" : "text-ink"}>
          {`${labels[shown] ?? ""}: `}
          <span className={tone(values[shown] ?? 0)}>{format(values[shown] ?? 0)}</span>
        </span>
      </figcaption>
      <div ref={box} className="relative min-h-0 flex-1 border-b border-line-soft" onPointerLeave={() => setPointed(null)}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" role="img" aria-label={labels.map((label, index) => `${label} ${format(values[index] ?? 0)}`).join(", ")}>
          <polygon points={area} fill="var(--color-brand-strong)" fillOpacity="0.08" />
          <polyline points={line} fill="none" stroke="var(--color-brand-strong)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {negative && <ZeroLine at={y(0)} />}
        <span className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-strong ring-2 ring-surface-raised" style={{ left: `${x(shown)}%`, top: `${y(values[shown] ?? 0)}%` }} />
        <div className="absolute inset-0 flex">
          {labels.map((label, index) => (
            <span key={`${label}-${index}`} className="min-w-0 flex-1" onPointerEnter={() => setPointed(index)} />
          ))}
        </div>
      </div>
      <PeriodLabels labels={labels} width={width} strong={current} />
    </figure>
  );
}

// A legend: each series' colour and name, with its figure where one is given (the period at the pointer).
function Legend({ items }: { items: { key: string; label: string; colour: string; value?: string; line?: boolean }[] }) {
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-0.5 text-meta text-ink-muted">
      {items.map((item) => (
        <span key={item.key} className="inline-flex min-w-0 items-center gap-1.5">
          <span aria-hidden className={cn("shrink-0 rounded-full", item.line ? "h-0.5 w-3" : "size-2")} style={{ background: item.colour }} />
          <span className="truncate">{item.label}</span>
          {item.value !== undefined && <span className="font-medium whitespace-nowrap text-ink">{item.value}</span>}
        </span>
      ))}
    </span>
  );
}

// Bands as wide as the periods, so the pointer finds the one it is over.
function Bands({ count, onPoint }: { count: number; onPoint: (index: number) => void }) {
  return (
    <span className="absolute inset-0 flex">
      {Array.from({ length: count }, (_, index) => (
        <span key={index} className="min-w-0 flex-1" onPointerEnter={() => onPoint(index)} />
      ))}
    </span>
  );
}

// a group's column of grouped columns at most this wide (px), the groups together no wider than most of their period
const GROUPED_PX = 18;
// a stacked part this tall (px) or less goes without the hairline above it, which would hide its colour
const PARTED_PX = 6;

// A chart over time split by a group in one picture: each period's groups stacked in its column (`stack: true`), side
// by side (`stack: false`) or as stacked areas (`area`); the largest groups in the palette's colours, the rest grey,
// named in the legend with their figures for the period at the pointer (else the current one), all of them together
// above.
function SplitColumns({ chart, rows, splits, field, format, tone }: { chart: ChartSpec; rows: AggregateRow[]; splits: SplitGroup[]; field: Field | undefined; format: (value: number) => string; tone: SignTone }) {
  const { box, width, height, pointed, setPointed } = usePointed();
  const dated = rows.filter((row) => typeof row.group === "string");
  const labels = dated.map((row) => groupLabel(row.group, undefined, chart.period));
  const series = splits.map((split, at) => ({ key: split.key, label: split.key === REST ? copy.chart.rest : groupLabel(split.group, split.title, null, field), colour: split.key === REST ? REST_COLOUR : groupColour(field, split.group, at), values: dated.map((row) => Number(row[split.key] ?? 0)) }));
  const side = chart.kind === "bar" && chart.stack === false;
  const areas = chart.kind === "area" && labels.length > 1;
  const stacks = labels.map((_, period) => stacked(series.map((one) => one.values[period] ?? 0)));
  const ends = side ? series.flatMap((one) => one.values) : stacks.flatMap((stack) => stack.map((part) => part.to));
  const { y, negative } = scaleOf(ends, niceTop(Math.max(0, ...ends)));
  const x = (index: number) => ((index + 0.5) / Math.max(1, labels.length)) * 100;
  const current = labels.length - 1;
  const shown = pointed ?? current;
  const total = series.reduce((sum, one) => sum + (one.values[shown] ?? 0), 0);
  const faded = (period: number) => pointed !== null && pointed !== period && "opacity-60";
  return (
    <figure className="flex min-h-0 flex-1 flex-col">
      <figcaption className="mb-2 flex flex-col gap-1">
        <span className="min-h-[18px] text-meta text-ink-muted">
          <span className={pointed === null ? "font-medium text-ink" : "text-ink"}>{labels[shown]}</span>
          {` · ${copy.chart.total} `}
          <span className={cn("font-medium text-ink", tone(total))}>{format(total)}</span>
        </span>
        <Legend items={series.map((one) => ({ key: one.key, label: one.label, colour: one.colour, value: format(one.values[shown] ?? 0) }))} />
      </figcaption>
      <div ref={box} role="img" aria-label={labels.map((label, period) => `${label}: ${series.map((one) => `${one.label} ${format(one.values[period] ?? 0)}`).join(", ")}`).join("; ")} className="relative min-h-0 flex-1 border-b border-line-soft" onPointerLeave={() => setPointed(null)}>
        {areas ? (
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            {series.map((one, at) => {
              const upper = stacks.map((stack, period) => `${x(period)},${y(stack[at]?.to ?? 0)}`);
              const lower = stacks.map((stack, period) => `${x(period)},${y(stack[at]?.from ?? 0)}`).reverse();
              return (
                <g key={one.key}>
                  <polygon points={[...upper, ...lower].join(" ")} fill={one.colour} />
                  <polyline points={upper.join(" ")} fill="none" stroke="var(--color-surface-raised)" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                </g>
              );
            })}
          </svg>
        ) : (
          <span className="absolute inset-0 flex">
            {labels.map((label, period) => (
              <span key={`${label}-${period}`} className={cn("relative min-w-0 flex-1 transition-opacity duration-100", faded(period))}>
                {side ? (
                  <span className="absolute inset-y-0 left-1/2 flex -translate-x-1/2 gap-px" style={{ width: `min(86%, ${series.length * GROUPED_PX}px)` }}>
                    {series.map((one) => {
                      const value = one.values[period] ?? 0;
                      return (
                        <span key={one.key} className="relative min-w-0 flex-1">
                          <span className="absolute inset-x-0 rounded-[2px]" style={{ top: `${Math.min(y(value), y(0))}%`, height: `${Math.abs(y(0) - y(value))}%`, background: one.colour }} />
                        </span>
                      );
                    })}
                  </span>
                ) : (
                  series.map((one, at) => {
                    const part = stacks[period]?.[at] ?? { from: 0, to: 0 };
                    const share = Math.abs(y(part.from) - y(part.to));
                    // a hairline of the surface between two parts of a column, where the part is tall enough to keep its colour
                    return <span key={one.key} className={cn("absolute left-1/2 -translate-x-1/2 rounded-[2px] border-surface-raised", (share / 100) * height > PARTED_PX && "border-t-2")} style={{ width: COLUMN_WIDTH, top: `${Math.min(y(part.from), y(part.to))}%`, height: `${share}%`, background: one.colour }} />;
                  })
                )}
              </span>
            ))}
          </span>
        )}
        {areas && pointed !== null && <span aria-hidden className="pointer-events-none absolute inset-y-0 border-l border-ink" style={{ left: `${x(pointed)}%` }} />}
        {negative && <ZeroLine at={y(0)} />}
        <Bands count={labels.length} onPoint={setPointed} />
      </div>
      <PeriodLabels labels={labels} width={width} strong={current} />
    </figure>
  );
}

// Columns of one figure per period and a second figure as a line over them on its own scale: both named in the legend
// with their figures for the period at the pointer (else the current one), each scale's top at its side.
function Combo({ chart, rows, legend, format, lineFormat }: { chart: ChartSpec; rows: AggregateRow[]; legend: { columns: string; line: string }; format: (value: number) => string; lineFormat: (value: number) => string }) {
  const { box, width, pointed, setPointed } = usePointed();
  const dated = rows.filter((row) => typeof row.group === "string");
  const labels = dated.map((row) => groupLabel(row.group, undefined, chart.period));
  const columns = dated.map((row) => Number(row[tileKey(chart)] ?? 0));
  // an average has no figure in a period without records: the line passes it by
  const line = dated.map((row) => (row[LINE] === undefined || row[LINE] === null ? null : Number(row[LINE])));
  const drawn = line.filter((value) => value !== null);
  const [columnTop, lineTop] = [niceTop(Math.max(0, ...columns)), niceTop(Math.max(0, ...drawn))];
  const left = scaleOf(columns, columnTop);
  const right = scaleOf(drawn, lineTop);
  const x = (index: number) => ((index + 0.5) / Math.max(1, labels.length)) * 100;
  const current = labels.length - 1;
  const shown = pointed ?? current;
  const pointValue = line[shown] ?? null;
  const said = (index: number) => `${labels[index]}: ${legend.columns} ${format(columns[index] ?? 0)}, ${legend.line} ${line[index] === null ? "–" : lineFormat(line[index] ?? 0)}`;
  return (
    <figure className="flex min-h-0 flex-1 flex-col">
      <figcaption className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-meta text-ink-muted">
        <span className={pointed === null ? "font-medium text-ink" : "text-ink"}>{labels[shown]}</span>
        <Legend
          items={[
            { key: "columns", label: legend.columns, colour: PALETTE[0]!, value: format(columns[shown] ?? 0) },
            { key: LINE, label: legend.line, colour: PALETTE[1]!, value: pointValue === null ? "–" : lineFormat(pointValue), line: true },
          ]}
        />
      </figcaption>
      <div aria-hidden className="flex justify-between pb-1 text-[10px] leading-none text-ink-faint">
        <span className="inline-flex items-center gap-1">
          <span className="size-1.5 rounded-full" style={{ background: PALETTE[0] }} />
          {format(columnTop)}
        </span>
        <span className="inline-flex items-center gap-1">
          {lineFormat(lineTop)}
          <span className="h-0.5 w-2 rounded-full" style={{ background: PALETTE[1] }} />
        </span>
      </div>
      <div ref={box} role="img" aria-label={labels.map((_, index) => said(index)).join("; ")} className="relative min-h-0 flex-1 border-b border-line-soft" onPointerLeave={() => setPointed(null)}>
        <span className="absolute inset-0 flex">
          {columns.map((value, index) => (
            <span key={index} className={cn("relative min-w-0 flex-1 transition-opacity duration-100", pointed !== null && pointed !== index && "opacity-60")}>
              <span className="absolute left-1/2 -translate-x-1/2 rounded-[3px]" style={{ width: COLUMN_WIDTH, top: `${Math.min(left.y(value), left.y(0))}%`, height: `${Math.max(1, Math.abs(left.y(0) - left.y(value)))}%`, background: PALETTE[0] }} />
            </span>
          ))}
        </span>
        {left.negative && <ZeroLine at={left.y(0)} />}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
          <polyline points={line.flatMap((value, index) => (value === null ? [] : [`${x(index)},${right.y(value)}`])).join(" ")} fill="none" stroke="var(--color-surface-raised)" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          <polyline points={line.flatMap((value, index) => (value === null ? [] : [`${x(index)},${right.y(value)}`])).join(" ")} fill="none" stroke={PALETTE[1]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {pointValue !== null && <span className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface-raised" style={{ left: `${x(shown)}%`, top: `${right.y(pointValue)}%`, background: PALETTE[1] }} />}
        <Bands count={labels.length} onPoint={setPointed} />
      </div>
      <PeriodLabels labels={labels} width={width} strong={current} />
    </figure>
  );
}

// How many records fall into each range of a number: touching columns from the lowest range to the highest, the range
// with the most named above (any other at the pointer), where the ranges start and the last one ends under them.
function Histogram({ ranges, format }: { ranges: Range[]; format: (value: number) => string }) {
  const { box, width, pointed, setPointed } = usePointed();
  const counts = ranges.map((range) => range.count);
  const top = niceTop(Math.max(0, ...counts));
  const most = counts.indexOf(Math.max(...counts));
  const shown = ranges[pointed ?? most];
  const named = (range: Range) => copy.chart.range(format(range.from), format(range.upto));
  const bounds = [...ranges.map((range) => range.from), ranges.at(-1)?.upto ?? 0];
  const last = bounds.length - 1;
  const step = labelStep(bounds.length, width);
  // every `step`-th boundary, evenly; the first at the left edge, the last at the right
  const place = (index: number) => (index === 0 ? "" : index === last ? "-translate-x-full" : "-translate-x-1/2");
  return (
    <figure className="flex min-h-0 flex-1 flex-col">
      <figcaption className="mb-1 min-h-[18px] text-meta text-ink-muted">
        {shown && <span className="text-ink">{(pointed === null ? copy.chart.mostOften : copy.chart.inRange)(named(shown), copy.chart.records(shown.count))}</span>}
      </figcaption>
      <div ref={box} role="img" aria-label={ranges.map((range) => `${named(range)}: ${copy.chart.records(range.count)}`).join(", ")} className="relative flex min-h-0 flex-1 gap-0.5 border-b border-line-soft" onPointerLeave={() => setPointed(null)}>
        {ranges.map((range, index) => (
          <span key={range.from} className="relative min-w-0 flex-1" onPointerEnter={() => setPointed(index)}>
            <span className={cn("absolute inset-x-0 bottom-0 rounded-t-[3px] transition-opacity duration-100", pointed !== null && pointed !== index && "opacity-60")} style={{ height: `${(range.count / top) * 100}%`, background: PALETTE[0] }} />
          </span>
        ))}
      </div>
      <div aria-hidden className="relative mt-1.5 h-4 text-meta text-ink-muted">
        {bounds.map((bound, index) =>
          index % step === 0 ? (
            <span key={index} className={cn("absolute top-0 whitespace-nowrap", place(index))} style={{ left: `${(index / ranges.length) * 100}%` }}>
              {format(bound)}
            </span>
          ) : null,
        )}
      </div>
    </figure>
  );
}

// The groups from the largest down as lying bars in the module's colour, each with its figure at the bar's end.
export function Ranking({ groups, format, tone = () => undefined }: { groups: Ranked[]; format: (value: number) => string; tone?: SignTone }) {
  const largest = Math.max(1, ...groups.map((one) => Math.abs(one.value)));
  // the bars leave room for the longest figure at their end
  const room = Math.ceil(Math.max(0, ...groups.map((one) => textWidth(format(one.value), 13, 500)))) + 8;
  return (
    <ol className="flex min-h-0 flex-1 flex-col">
      {groups.map((one) => (
        <li key={one.key} aria-label={`${one.label}: ${format(one.value)}`} className="grid max-h-9 min-h-0 flex-1 grid-cols-[minmax(0,min(12rem,38%))_minmax(0,1fr)] items-center gap-3 text-small">
          <span className="truncate text-ink-body">{one.label}</span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="h-2.5 min-w-0.5 shrink-0 rounded-full" style={{ width: `calc(${Math.abs(one.value) / largest} * (100% - ${room}px))`, background: one.colour ?? PALETTE[0] }} />
            <span className={cn("font-medium whitespace-nowrap text-ink", tone(one.value))}>{format(one.value)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

// a part names itself inside where its name fits (`fittedName`), with its figure below where that fits whole too and
// there is height; a smaller part says both at the pointer or a tap only
const NAMED_PX = 32;
const FIGURED_PX = 50;
// the room inside a part beside its words: the padding and the hairline between parts
const PART_PADDING_PX = 18;

// The parts of a whole as rectangles by their size, the largest top left, darker the larger (`treemapFills`), with
// their name and figure inside where they fit; a part's name, figure and share above at the pointer or a tap (the
// others paler), the whole otherwise.
export function Treemap({ parts, format }: { parts: Ranked[]; format: (value: number) => string }) {
  const { box, width, height, pointed, setPointed } = usePointed();
  const shown = parts.filter((one) => one.value > 0);
  const whole = shown.reduce((sum, one) => sum + one.value, 0);
  const rects = squarified(shown.map((one) => one.value), { x: 0, y: 0, width, height });
  const fills = treemapFills(shown);
  const focus = pointed === null ? null : shown[pointed];
  return (
    <figure className="flex min-h-0 flex-1 flex-col">
      <figcaption className="mb-1 min-h-[18px] truncate text-meta text-ink-muted">
        {focus ? <span className="text-ink">{`${focus.label}: ${format(focus.value)} · ${percent(focus.value, whole)}`}</span> : whole > 0 ? `${copy.chart.total} ${format(whole)}` : copy.chart.empty}
      </figcaption>
      <div ref={box} className="relative min-h-0 flex-1" onPointerLeave={() => setPointed(null)}>
        <ul aria-label={shown.map((one) => `${one.label} ${format(one.value)}`).join(", ")} className="absolute inset-0">
          {shown.map((one, at) => {
            const rect = rects[at];
            const fill = fills[at];
            if (!rect || !fill) return null;
            const fits = (text: string, px: number, weight?: number) => textWidth(text, px, weight) + PART_PADDING_PX <= rect.width;
            const name = rect.height >= NAMED_PX ? fittedName(one.label, (text) => fits(text, 13, 500)) : null;
            const figured = name !== null && rect.height >= FIGURED_PX && fits(format(one.value), 12);
            return (
              <li
                key={one.key}
                aria-label={`${one.label}: ${format(one.value)}`}
                onPointerEnter={() => setPointed(at)}
                className={cn("absolute flex flex-col overflow-hidden rounded-[4px] px-2 py-1.5 transition-opacity duration-100", fill.dark ? "text-white" : "text-ink", pointed !== null && pointed !== at && "opacity-60")}
                // a hairline of the surface between two parts
                style={{ left: rect.x, top: rect.y, width: Math.max(0, rect.width - 2), height: Math.max(0, rect.height - 2), background: fill.fill }}
              >
                {name && <span className="truncate text-small font-medium">{name}</span>}
                {figured && <span className="text-meta whitespace-nowrap">{format(one.value)}</span>}
              </li>
            );
          })}
        </ul>
      </div>
    </figure>
  );
}

const SHORT_ROW = "group flex min-h-11 items-center gap-3 border-t border-hairline px-6 py-2 text-body transition-colors duration-100 hover:bg-surface narrow:px-4";

function ShortRow({ path, children }: { path: string | null; children: ReactNode }) {
  return (
    <li>
      {path ? (
        <Link to={path} className={SHORT_ROW}>
          {children}
        </Link>
      ) : (
        <span className={SHORT_ROW}>{children}</span>
      )}
    </li>
  );
}

const TOP_ROW_PX = 49;

// A short list by what it is sorted by, else null (the caller draws a table): what comes next day by day from today
// (Heute, Morgen, then weekday and date over its records, how far ahead at the pointer), or a top list, the largest
// first, each with its figure over a bar in one blue on a light track. Both fill no more than `space` (in pixels); a
// figure carries its field's path, so a role that does not see the field sees it as a ghost.
export function ShortList({ list, entity, items, space, to }: { list: DashboardList; entity: Entity; items: DataRecord[]; space: number; to: (record: DataRecord) => string | null }) {
  const { part, field } = listPartOf(list, entity);
  if (part === "table" || !field) return null;
  const figureColumn = part === "top" ? field : figureColumnOf(list.columns, entity, field);
  const figureOf = (record: DataRecord) => figureColumn && <span data-live-path={`${list.entity}.${figureColumn}`} className="shrink-0 font-medium text-ink">{formatValue(entity.fields[figureColumn] ?? { type: "decimal" }, record[figureColumn])}</span>;
  if (part === "top") {
    const shown = items.slice(0, Math.max(1, Math.floor(space / TOP_ROW_PX)));
    const largest = Math.max(1, ...shown.map((record) => Math.abs(Number(record[field] ?? 0))));
    return (
      <ol className="flex min-h-0 flex-col overflow-y-auto">
        {shown.map((record, index) => (
          <ShortRow key={record.id} path={to(record)}>
            <span className="w-5 shrink-0 self-start text-right text-small text-ink-muted">{index + 1}</span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex items-baseline gap-3">
                <span className="min-w-0 flex-1 truncate text-ink">{record._title}</span>
                {figureOf(record)}
              </span>
              <span data-live-path={`${list.entity}.${field}`} className="block h-1.5 rounded-full bg-viz-track">
                <span className="block h-full rounded-full bg-brand-strong" style={{ width: `${Math.max(2, (Math.abs(Number(record[field] ?? 0)) / largest) * 100)}%` }} />
              </span>
            </span>
          </ShortRow>
        ))}
      </ol>
    );
  }
  const days = upcomingDays(items, field, localDay(new Date()), space);
  if (days.length === 0) return <p className="border-t border-hairline px-6 py-3 text-small text-ink-muted narrow:px-4">{copy.chart.nothingAhead}</p>;
  return (
    <ol className="flex min-h-0 flex-col overflow-y-auto">
      {days.map(({ day, ahead, records }) => (
        <li key={day}>
          <h3 data-live-path={`${list.entity}.${field}`} className="border-t border-hairline px-6 pt-2.5 pb-1 text-meta font-medium text-ink-muted narrow:px-4">
            {dayWord(day, ahead)}
          </h3>
          <ol>
            {records.map((record) => (
              <ShortRow key={record.id} path={to(record)}>
                <span className="min-w-0 flex-1 truncate text-ink">{record._title}</span>
                <span className="shrink-0 text-meta text-ink-muted opacity-0 transition-opacity duration-100 group-hover:opacity-100">{copy.chart.ahead(ahead)}</span>
                {figureOf(record)}
              </ShortRow>
            ))}
          </ol>
        </li>
      ))}
    </ol>
  );
}
