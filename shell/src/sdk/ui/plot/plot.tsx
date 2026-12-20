import { useCallback, useState } from "react";
import type { Period } from "../../../api";
import { periodStart } from "../../../lib/format";
import { textWidth } from "../../../lib/measure";
import { cn } from "../../../ui/cn";
import { Empty } from "../Card";
import { fitToSpace } from "../space";
import { AXIS, colour, labelOf, numberOf, textOf, TEXT, type Row } from "../style";

// What the charts over time share (ported from feat/app-ui-kit, screens/StartCharts.tsx): the picture's height in the
// raster, the bands the pointer finds, the period labels, a legend, the zero line, the ghost's pattern, and series
// split by a group in the one blue ramp.

// The picture under a chart card's head: with the head a chart card is at least 250 px tall (tokens.json
// `height.chart-card`, so a page of figures, a row of charts and a table fits a laptop's screen), and a card made taller
// (a canvas row, the last one of a page) draws its picture into all of it.
// The basis is that least height, not the content's: a gantt draws every bar until it is measured, and with its
// content as the basis it made its own row as tall as all of them and pushed the table off the page.
export const PICTURE = "flex min-h-[168px] flex-[1_1_168px] flex-col narrow:min-h-[160px] narrow:basis-[160px]";

// A ghost's columns or points as shares of the height: a fixed pattern, so a ghost never hints at real figures.
export const GHOST = [0.48, 0.72, 0.6, 0.8, 0.52, 0.68, 0.88];

// The empty picture: the card keeps its height.
export function EmptyPicture() {
  return (
    <div className={PICTURE}>
      <Empty />
    </div>
  );
}

// The narrowest band a column or a period keeps (a 12 px column and its gap). Where more periods come than fit `width`,
// the latest stand and the strong one always; „+N weitere“ opens all. Before the picture is measured, all.
const BAND_PX = 18;
export function fitBands(count: number, width: number, strong: number | null): { shown: number[]; hidden: number } {
  const capacity = width > 0 ? Math.max(1, Math.floor(width / BAND_PX)) : count;
  return fitToSpace([...Array(count).keys()], capacity, (index) => (index === strong ? count : index));
}

// An element's size, measured whenever it changes; a ref callback, so an element drawn anew (ghost to real) is measured
// too.
export function useBox<E extends HTMLElement>() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const box = useCallback((element: E | null) => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { box, ...size };
}

// Bands as wide as the periods, so the pointer (or a finger) finds the one it is over.
export function Bands({ count, onPoint }: { count: number; onPoint: (index: number) => void }) {
  return (
    <span className="absolute inset-0 flex">
      {Array.from({ length: count }, (_, index) => (
        <span key={index} className="min-w-0 flex-1" onPointerEnter={() => onPoint(index)} onPointerDown={() => onPoint(index)} />
      ))}
    </span>
  );
}

// the least room between two labels, the labels' size (text-small), and the widest share of the picture a label takes
// before it is cut with „…“
export const LABEL_GAP_PX = 12;
const LABEL_TEXT_PX = 13;
const LABEL_SHARE = 1 / 3;

// Which labels are written: all when each fits its band, else every n-th as far apart as the widest needs, the strong
// one first and none that would touch one already written (the first and last stand flush with the edges).
function writtenLabels(labels: string[], width: number, strong: number | null): Set<number> {
  const band = width / Math.max(1, labels.length);
  const sizes = labels.map((label, index) => Math.min(width * LABEL_SHARE, textWidth(label, LABEL_TEXT_PX, index === strong ? 600 : 400)));
  const widest = Math.max(0, ...sizes);
  if (widest + LABEL_GAP_PX <= band) return new Set(labels.keys());
  const step = Math.max(1, Math.ceil((widest + LABEL_GAP_PX) / Math.max(1, band)));
  const extent = (index: number): [number, number] => {
    const size = sizes[index] ?? 0;
    if (index === 0) return [0, size];
    if (index === labels.length - 1) return [width - size, width];
    const middle = (index + 0.5) * band;
    return [middle - size / 2, middle + size / 2];
  };
  const wanted = [...(strong === null ? [] : [strong]), ...[...labels.keys()].filter((index) => index % step === 0)];
  const written = new Set<number>();
  for (const index of wanted) {
    const [left, right] = extent(index);
    if ([...written].every((other) => right + LABEL_GAP_PX <= extent(other)[0] || left >= extent(other)[1] + LABEL_GAP_PX)) written.add(index);
  }
  return written;
}

// The periods under a chart, as many as have room; the strong one always. As a ghost, grey boxes where they stand.
export function PeriodLabels({ labels, width, strong, ghost = false }: { labels: string[]; width: number; strong: number | null; ghost?: boolean }) {
  if (ghost)
    return (
      <div aria-hidden className="flex pt-2 text-small">
        {GHOST.map((_, index) => (
          <span key={index} className="flex min-w-0 flex-1 justify-center">
            <span className="ui-ghost-text inline-block w-3/5">&nbsp;</span>
          </span>
        ))}
      </div>
    );
  const written = writtenLabels(labels, width, strong);
  const thinned = written.size < labels.length;
  const edge = (index: number) => (!thinned ? "justify-center" : index === 0 ? "justify-start" : index === labels.length - 1 ? "justify-end" : "justify-center");
  return (
    <div aria-hidden className="flex pt-2 text-small">
      {labels.map((label, index) => (
        <span key={`${label}-${index}`} className={cn("flex min-w-0 flex-1", edge(index), index === strong ? "font-semibold text-(--ui-ink)" : AXIS)}>
          <span className={cn("min-w-0 truncate", thinned && "shrink-0")} style={thinned ? { maxWidth: width * LABEL_SHARE } : undefined} title={written.has(index) ? label : undefined}>
            {written.has(index) ? label : ""}
          </span>
        </span>
      ))}
    </div>
  );
}

// Which words along an axis `width` px wide stand, none closer than LABEL_GAP_PX to another: each `size` px wide at
// `at(index)` px, the first flush left, the last flush right, the others centred; `wanted` in the order they are tried.
export function apartOf(sizes: number[], at: (index: number) => number, width: number, wanted: number[]): Set<number> {
  const last = sizes.length - 1;
  const extent = (index: number): [number, number] => {
    const size = sizes[index] ?? 0;
    if (index === 0) return [0, size];
    if (index === last) return [width - size, width];
    return [at(index) - size / 2, at(index) + size / 2];
  };
  const written = new Set<number>();
  for (const index of wanted) {
    const [left, right] = extent(index);
    if ([...written].every((other) => right + LABEL_GAP_PX <= extent(other)[0] || left >= extent(other)[1] + LABEL_GAP_PX)) written.add(index);
  }
  return written;
}

export type LegendItem = { key: string; label: string; colour: string; value?: string; line?: boolean };

// Each series' colour and name, with its figure where one is given (the period at the pointer). As a ghost it keeps
// its room and shows nothing.
export function Legend({ items, ghost = false }: { items: LegendItem[]; ghost?: boolean }) {
  return (
    <p aria-hidden className={cn(TEXT, "flex min-h-[1.45em] min-w-0 flex-wrap gap-x-4 gap-y-0.5")}>
      {!ghost &&
        items.map((item) => (
          <span key={item.key} className="inline-flex min-w-0 items-center gap-1.5">
            <span className={cn("shrink-0 rounded-full", item.line ? "h-0.5 w-3" : "size-2")} style={{ background: item.colour }} />
            <span className="truncate" title={item.label}>
              {item.label}
            </span>
            {item.value !== undefined && <span className="font-medium whitespace-nowrap text-(--ui-ink)">{item.value}</span>}
          </span>
        ))}
    </p>
  );
}

// Where zero stands when figures go below it.
export function ZeroLine({ at }: { at: number }) {
  return <span aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-(--ui-line-strong)" style={{ top: `${at}%` }} />;
}

// A row's figure: the field's value, or one for a record without it (records counted from `useList`).
export const valueOf = (row: Row, key: string) => (key in row ? numberOf(row[key]) : 1);

// The period a row's `x` falls in: an ISO day snapped to its week, month or year; anything else as it is.
function periodKeyOf(value: unknown, period: Period | undefined): string {
  const text = String(value ?? "");
  if (!period || !/^\d{4}-\d{2}-\d{2}/.test(text)) return text;
  if (period === "week" || period === "month") return periodStart(period, text);
  return period === "year" ? `${text.slice(0, 4)}-01-01` : text.slice(0, 10);
}

export type Series = { key: string; label: string; colour: string; values: number[] };
export type Split = { keys: string[]; labels: string[]; series: Series[] };

const REST_KEY = "\u0000rest";
const REST_LABEL = "Sonstige";

// The ramp's steps for series that are parts of a whole: the largest strong, the next ones paler, the rest grey.
const RAMP = [colour.now, colour.pointed, colour.past, colour.faint];

// Rows split by a group over periods (expenses per category and month): one value per period and group, summed; the
// `most` latest periods; the `layers` largest groups each a series and the others together as „Sonstige“.
export function splitOf(rows: Row[], { x, split, y, period, most, layers }: { x: string; split: string; y: string; period?: Period; most: number; layers: number }): Split {
  const iso = rows.every((row) => /^\d{4}-\d{2}-\d{2}/.test(String(row[x] ?? "")));
  const seen = [...new Set(rows.map((row) => periodKeyOf(row[x], period)))];
  const keys = (iso ? seen.sort() : seen).slice(-most);
  const at = new Map(keys.map((key, index) => [key, index]));
  const groups = new Map<string, { label: string; values: number[]; total: number }>();
  for (const row of rows) {
    const index = at.get(periodKeyOf(row[x], period));
    if (index === undefined) continue;
    const name = textOf(row, split);
    const group = groups.get(name) ?? { label: name || REST_LABEL, values: keys.map(() => 0), total: 0 };
    const value = valueOf(row, y);
    group.values[index] = (group.values[index] ?? 0) + value;
    group.total += Math.abs(value);
    groups.set(name, group);
  }
  const ranked = [...groups.values()].sort((left, right) => right.total - left.total);
  const kept = ranked.length > layers + 1 ? ranked.slice(0, layers) : ranked;
  const folded = ranked.slice(kept.length);
  const rest = folded.length ? [{ key: REST_KEY, label: REST_LABEL, colour: colour.rest, values: keys.map((_, index) => folded.reduce((sum, group) => sum + (group.values[index] ?? 0), 0)) }] : [];
  const labelled = period ?? (iso && keys[0]?.slice(8, 10) === "01" ? "month" : undefined);
  return {
    keys,
    labels: keys.map((key) => labelOf(key, labelled)),
    series: [...kept.map((group, index) => ({ key: group.label, label: group.label, colour: RAMP[index] ?? colour.rest, values: group.values })), ...rest],
  };
}
