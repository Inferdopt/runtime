import { useState } from "react";
import { niceTop } from "../../../lib/charts";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { textWidth } from "../../../lib/measure";
import { apartOf, EmptyPicture, LABEL_GAP_PX, PICTURE, useBox } from "../plot/plot";
import { AXIS, colour, formatFigure, numberOf, STRONG, type Format, type Row } from "../style";

export type HistogramProps = {
  // one to four words („Auftragswerte“)
  title: string;
  // the rows, one record each (`useList`); while they are not there yet (`undefined`) the chart is a ghost
  rows: Row[] | undefined;
  // the key of the number counted into ranges; rows without a number are left out
  value: string;
  // about how many ranges, at most twelve. Default: 10
  bins?: number;
  // how the numbers and the ranges' bounds are written. Default: `number`
  format?: Format;
  // what the (i) explains: where the numbers come from, what is counted
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

type Bin = { low: number; high: number; count: number };

const MOST_BINS = 12;
// the bounds' size (text-small)
const BOUND_TEXT_PX = 13;
// a ghost's columns, as shares of the height: a calm hill, the same every time
const GHOST = [0.22, 0.44, 0.7, 0.88, 0.74, 0.52, 0.34, 0.2];

// a round step for `span` in about `count` parts: 1, 2, 2.5, 5 or 10 times a power of ten
function niceStep(span: number, count: number): number {
  const raw = (span > 0 ? span : 1) / Math.max(1, count);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const scaled = raw / magnitude;
  return (scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10) * magnitude;
}

// Numbers into ranges of a round width from a round start, as close to `wanted` ranges as there is room for.
function binsOf(values: number[], wanted: number): Bin[] {
  if (!values.length) return [];
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const layout = (asked: number) => {
    const step = high > low ? niceStep(high - low, asked) : Math.abs(low) || 1;
    const start = high > low ? Math.floor(low / step) * step : low;
    return { step, start, count: high > low ? Math.max(1, Math.ceil((high - start) / step)) : 1 };
  };
  let asked = Math.min(wanted, MOST_BINS);
  while (asked > 1 && layout(asked).count > MOST_BINS) asked -= 1;
  const { step, start, count } = layout(asked);
  const bins = Array.from({ length: count }, (_, index) => ({ low: Number((start + index * step).toPrecision(12)), high: Number((start + (index + 1) * step).toPrecision(12)), count: 0 }));
  for (const value of values) bins[Math.min(count - 1, Math.floor((value - start) / step))]!.count += 1;
  return bins;
}

// How many records fall into each range of a number (ported from the platform's frontend, overview-charts.tsx
// `HistogramView`, in the look of feat/app-ui-kit `Histogram`): touching columns from the lowest range to the highest,
// the range with the most strong and named in the statement, any other at the pointer; the bounds under the columns.
export function Histogram({ title, rows, value, bins: wanted = 10, format = "number", info, ghost: asked = false }: HistogramProps) {
  const ghost = asked || !rows;
  const { box, width } = useBox<HTMLDivElement>();
  const [pointed, setPointed] = useState<number | null>(null);
  const values = (ghost ? [] : (rows ?? [])).flatMap((row) => {
    const raw = row[value];
    return raw === null || raw === undefined || raw === "" || !Number.isFinite(Number(raw)) ? [] : [numberOf(raw)];
  });
  const bins = binsOf(values, wanted);
  if (!ghost && !bins.length)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const counts = bins.map((bin) => bin.count);
  const top = niceTop(Math.max(0, ...counts));
  const most = counts.indexOf(Math.max(...counts));
  const named = pointed ?? most;
  const span = (bin: Bin | undefined) => (bin ? `${formatFigure(format, bin.low)} – ${formatFigure(format, bin.high)}` : "");
  const bounds = [...bins.map((bin) => bin.low), bins.at(-1)?.high ?? 0];
  const sizes = bounds.map((bound) => textWidth(formatFigure(format, bound), BOUND_TEXT_PX));
  const last = bounds.length - 1;
  // the first and the last bound, then every `step`-th that keeps its distance; before the picture is measured, only
  // those two
  const step = Math.max(1, Math.ceil(((Math.max(0, ...sizes) + LABEL_GAP_PX) * bins.length) / Math.max(1, width)));
  const shown = apartOf(sizes, (index) => (index / Math.max(1, bins.length)) * width, width, [0, last, ...[...bounds.keys()].filter((index) => width > 0 && index % step === 0)]);
  const written = (index: number) => shown.has(index);
  const place = (index: number) => (index === 0 ? "" : index === last ? "-translate-x-full" : "-translate-x-1/2");
  return (
    <Card
      title={title}
      statement={
        <>
          {`${pointed === null ? "Am häufigsten " : ""}${span(bins[named])}: `}
          <span className={STRONG}>{formatFigure("count", bins[named]?.count)}</span>
        </>
      }
      info={info}
      ghost={ghost}
    >
      <figure className={PICTURE}>
        <div ref={box} role="img" aria-label={bins.map((bin) => `${span(bin)}: ${bin.count}`).join(", ")} className="relative flex min-h-0 flex-1 gap-0.5 border-b border-(--ui-line)" onPointerLeave={() => setPointed(null)}>
          {ghost
            ? GHOST.map((share, index) => (
                <span key={index} className="relative min-w-0 flex-1">
                  <span className="ui-ghost absolute inset-x-0 bottom-0 rounded-t-[3px]" style={{ height: `${share * 100}%` }} />
                </span>
              ))
            : bins.map((bin, index) => (
                <span key={bin.low} className="relative min-w-0 flex-1" onPointerEnter={() => setPointed(index)} onPointerDown={() => setPointed(index)}>
                  <span className="absolute inset-x-0 bottom-0 rounded-t-[3px] transition-colors duration-200" style={{ height: `${(bin.count / top) * 100}%`, background: index === most ? colour.now : index === pointed ? colour.pointed : colour.past }} />
                </span>
              ))}
        </div>
        <div aria-hidden className={cn("relative mt-2 h-[1.45em] text-small", AXIS)}>
          {ghost ? (
            <span className="flex justify-between">
              <span className="ui-ghost-text inline-block w-12">&nbsp;</span>
              <span className="ui-ghost-text inline-block w-12">&nbsp;</span>
            </span>
          ) : (
            bounds.map((bound, index) =>
              written(index) ? (
                <span key={index} className={cn("absolute top-0 whitespace-nowrap", place(index))} style={{ left: `${(index / bins.length) * 100}%` }}>
                  {formatFigure(format, bound)}
                </span>
              ) : null,
            )
          )}
        </div>
      </figure>
    </Card>
  );
}
