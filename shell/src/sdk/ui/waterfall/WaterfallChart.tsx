import { useState } from "react";
import { MOST_COLUMNS, niceTop, scaleOf } from "../../../lib/charts";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { textWidth } from "../../../lib/measure";
import { EmptyPicture, GHOST, PICTURE, useBox, ZeroLine } from "../plot/plot";
import { AXIS, colour, formatFigure, labelOf, numberOf, STRONG, textOf, type Format, type Row } from "../style";

export type WaterfallChartProps = {
  // one to four words („Vom Umsatz zum Ergebnis“)
  title: string;
  // the rows, one step each in their order, a plus or a minus; while they are not there yet (`undefined`) the chart is a ghost
  rows: Row[] | undefined;
  // the key that names each step (a reference by its title, a group by its `title`). Default: `group`
  x?: string;
  // the key of each step's figure, positive or negative. Default: `count`
  y?: string;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // what the last column, where all steps end, is called; "" draws none. Default: „Ergebnis“
  total?: string;
  // what the (i) explains: where the figures come from, what is counted
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

type Bar = { label: string; value: number; from: number; to: number; total: boolean };

const COLUMN_WIDTH = "clamp(12px, 60%, 40px)";
const REST_LABEL = "Sonstige";
// the gap between columns (gap-1.5) and the names' size (text-small)
const BAND_GAP_PX = 6;
const LABEL_TEXT_PX = 13;
// a ghost's steps: up, up, down, down, down, and the total
const GHOST_STEPS = [
  [0, 0.7],
  [0.7, 0.88],
  [0.88, 0.62],
  [0.62, 0.5],
  [0.5, 0.42],
  [0, 0.42],
] as const;

// More steps than columns fit: the largest keep their place, the smallest go together into one step before the total.
function foldedSteps(steps: { label: string; value: number }[], most: number) {
  if (steps.length <= most) return steps;
  const kept = new Set([...steps].sort((left, right) => Math.abs(right.value) - Math.abs(left.value)).slice(0, most - 1));
  const rest = steps.filter((step) => !kept.has(step));
  return [...steps.filter((step) => kept.has(step)), { label: REST_LABEL, value: rest.reduce((sum, step) => sum + step.value, 0) }];
}

// How a figure is made of its steps (ported from the platform's frontend, overview-charts.tsx `WaterfallView`, in the look of
// feat/app-ui-kit): each step a column from where the one before ended, a plus pale blue, a minus grey, the total where
// all end in the strong blue and named in the statement; a step's plus or minus at the pointer.
export function WaterfallChart({ title, rows, x = "group", y = "count", format = y === "count" ? "count" : "number", total = "Ergebnis", info, ghost: asked = false }: WaterfallChartProps) {
  const ghost = asked || !rows;
  const [pointed, setPointed] = useState<number | null>(null);
  const { box, width } = useBox<HTMLDivElement>();
  const steps = foldedSteps((ghost ? [] : (rows ?? [])).map((row) => ({ label: x === "group" ? labelOf(row.group, undefined, row.title) : textOf(row, x), value: numberOf(row[y]) })), total ? MOST_COLUMNS - 1 : MOST_COLUMNS);
  if (!ghost && !steps.length)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  let running = 0;
  const placed: Bar[] = steps.map((step) => {
    const from = running;
    running += step.value;
    return { ...step, from, to: running, total: false };
  });
  const bars = total ? [...placed, { label: total, value: running, from: 0, to: running, total: true }] : placed;
  const levels = bars.flatMap((bar) => [bar.from, bar.to]);
  const { y: at, negative } = ghost ? { y: (share: number) => 100 - share * 100, negative: false } : scaleOf(levels, niceTop(Math.max(0, ...levels)));
  const shapes = ghost ? GHOST_STEPS.map(([from, to]) => ({ from, to })) : bars;
  const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatFigure(format, Math.abs(value))}`;
  const named = pointed === null ? null : bars[pointed];
  // every step named when each name fits its band, else only the first and the last: a cut name says nothing
  const band = width / Math.max(1, bars.length) - BAND_GAP_PX;
  const all = bars.every((bar) => textWidth(bar.label, LABEL_TEXT_PX, bar.total ? 600 : 400) <= band);
  const written = (index: number) => all || index === 0 || index === bars.length - 1;
  const fill = (bar: Bar, index: number) => (index === pointed ? colour.pointed : bar.total ? colour.now : bar.value < 0 ? colour.rest : colour.past);
  return (
    <Card
      title={title}
      statement={
        named && !named.total ? (
          <>
            {`${named.label}: `}
            <span className={STRONG}>{signed(named.value)}</span>
            {` → ${formatFigure(format, named.to)}`}
          </>
        ) : (
          <>
            {`${total || "Zusammen"}: `}
            <span className={STRONG}>{formatFigure(format, running)}</span>
          </>
        )
      }
      info={info}
      ghost={ghost}
    >
      <figure className={PICTURE}>
        <div ref={box} role="img" aria-label={bars.map((bar) => `${bar.label} ${bar.total ? formatFigure(format, bar.value) : signed(bar.value)}`).join(", ")} className="relative flex min-h-0 flex-1 gap-1.5 border-b border-(--ui-line)" onPointerLeave={() => setPointed(null)}>
          {shapes.map((shape, index) => {
            const bar = bars[index];
            const next = shapes[index + 1];
            return (
              <span key={index} className="relative min-w-0 flex-1" onPointerEnter={() => setPointed(index)} onPointerDown={() => setPointed(index)}>
                <span
                  className={cn("absolute left-1/2 -translate-x-1/2 rounded-[3px] transition-colors duration-200", ghost && "ui-ghost")}
                  style={{ width: COLUMN_WIDTH, top: `${Math.min(at(shape.from), at(shape.to))}%`, height: `${Math.max(1, Math.abs(at(shape.from) - at(shape.to)))}%`, background: ghost || !bar ? undefined : fill(bar, index) }}
                />
                {next && <span aria-hidden className="pointer-events-none absolute border-t border-(--ui-line-strong)" style={{ top: `${at(shape.to)}%`, left: `calc(50% + ${COLUMN_WIDTH} / 2)`, width: `calc(100% - ${COLUMN_WIDTH} + 6px)` }} />}
              </span>
            );
          })}
          {negative && <ZeroLine at={at(0)} />}
        </div>
        <div aria-hidden className="flex gap-1.5 pt-2 text-small">
          {ghost
            ? GHOST.slice(0, shapes.length).map((_, index) => (
                <span key={index} className="flex min-w-0 flex-1 justify-center">
                  <span className="ui-ghost-text inline-block w-3/5">&nbsp;</span>
                </span>
              ))
            : bars.map((bar, index) => (
                <span key={index} className={cn("flex min-w-0 flex-1", all ? "justify-center" : index === 0 ? "justify-start" : "justify-end", bar.total || index === pointed ? "font-semibold text-(--ui-ink)" : AXIS)}>
                  <span className={cn("min-w-0 truncate", !all && "shrink-0")} style={all ? undefined : { maxWidth: width / 2 - BAND_GAP_PX }} title={written(index) ? bar.label : undefined}>
                    {written(index) ? bar.label : ""}
                  </span>
                </span>
              ))}
        </div>
      </figure>
    </Card>
  );
}
