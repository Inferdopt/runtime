import { useState } from "react";
import type { Period } from "../../../api";
import { niceTop, scaleOf, stacked } from "../../../lib/charts";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { formatFigure, STRONG, type Format, type Row } from "../style";
import { Bands, EmptyPicture, GHOST, Legend, PeriodLabels, PICTURE, splitOf, useBox, ZeroLine } from "./plot";

export type SplitChartProps = {
  title: string;
  rows: Row[] | undefined;
  x: string;
  split: string;
  y: string;
  format: Format;
  period?: Period;
  info?: string;
  ghost: boolean;
  // stacked areas, else stacked columns
  areas: boolean;
  // the latest periods drawn
  most: number;
  // each period's parts as shares of its whole
  share: boolean;
};

// The column at the pointer stands on a pale band: dimming the others would shift their steps of the ramp into each
// other's.
// A column takes 60 % of its band, 12 to 40 px, so a few never turn into slabs.
const COLUMN_WIDTH = "clamp(12px, 60%, 40px)";
// a part this tall (px) or less goes without the hairline above it, which would hide its colour
const PARTED_PX = 6;
// the three largest groups and the rest as one
const LAYERS = 3;
// a ghost's parts of each column, as shares of the column
const GHOST_PARTS = [0.5, 0.3, 0.2];

// A figure over time split by a group in one picture (ported from feat/app-ui-kit, screens/StartCharts.tsx
// `SplitColumns`): each period's groups stacked in its column or as stacked areas, the largest group in the strong blue
// and the next ones paler, the rest grey; the period at the pointer (else the current one) with its whole in the
// statement and each group's figure in the legend.
export function SplitChart({ title, rows, x, split, y, format, period, info, ghost: asked, areas, most, share }: SplitChartProps) {
  const ghost = asked || !rows;
  const { box, width, height } = useBox<HTMLDivElement>();
  const [pointed, setPointed] = useState<number | null>(null);
  const drawn = splitOf(ghost ? [] : (rows ?? []), { x, split, y, period, most, layers: LAYERS });
  if (!ghost && !drawn.keys.length)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const wholes = drawn.keys.map((_, index) => drawn.series.reduce((sum, one) => sum + (one.values[index] ?? 0), 0));
  const series = share ? drawn.series.map((one) => ({ ...one, values: one.values.map((value, index) => (wholes[index] ? (value / wholes[index]!) * 100 : 0)) })) : drawn.series;
  const shown = (value: number) => (share ? `${Math.round(value)} %` : formatFigure(format, value));
  const count = ghost ? GHOST.length : drawn.keys.length;
  const stacks = ghost ? GHOST.map((whole) => stacked(GHOST_PARTS.map((part) => part * whole))) : drawn.keys.map((_, index) => stacked(series.map((one) => one.values[index] ?? 0)));
  const ends = stacks.flatMap((stack) => stack.map((part) => part.to));
  // a ghost's shares are of one, shares of a whole are percent
  const fixed = ghost ? 1 : share ? 100 : null;
  const { y: at, negative } = fixed ? { y: (value: number) => 100 - (value / fixed) * 100, negative: false } : scaleOf(ends, niceTop(Math.max(0, ...ends)));
  const xOf = (index: number) => ((index + 0.5) / Math.max(1, count)) * 100;
  const current = count - 1;
  const named = pointed ?? current;
  const fills = ghost ? GHOST_PARTS.map(() => "var(--ui-ghost)") : series.map((one) => one.colour);
  return (
    <Card
      title={title}
      statement={
        <>
          {`${drawn.labels[named] ?? ""}: zusammen `}
          <span className={STRONG}>{formatFigure(format, wholes[named])}</span>
        </>
      }
      info={info}
      ghost={ghost}
    >
      <figure className={PICTURE}>
        <figcaption className="mb-3">
          <Legend ghost={ghost} items={series.map((one) => ({ key: one.key, label: one.label, colour: one.colour, value: shown(one.values[named] ?? 0) }))} />
        </figcaption>
        <div
          ref={box}
          role="img"
          aria-label={drawn.labels.map((label, index) => `${label}: ${series.map((one) => `${one.label} ${shown(one.values[index] ?? 0)}`).join(", ")}`).join("; ")}
          className="relative min-h-0 flex-1 border-b border-(--ui-line)"
          onPointerLeave={() => setPointed(null)}
        >
          {areas ? (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
              <g className={ghost ? "ui-ghost" : undefined}>
                {fills.map((fill, layer) => {
                  const upper = stacks.map((stack, index) => `${xOf(index)},${at(stack[layer]?.to ?? 0)}`);
                  const lower = stacks.map((stack, index) => `${xOf(index)},${at(stack[layer]?.from ?? 0)}`).reverse();
                  return (
                    <g key={layer}>
                      <polygon points={[...upper, ...lower].join(" ")} fill={fill} />
                      <polyline points={upper.join(" ")} fill="none" stroke="var(--ui-card)" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    </g>
                  );
                })}
              </g>
            </svg>
          ) : (
            <span className="absolute inset-0 flex">
              {stacks.map((stack, index) => (
                <span key={index} className={cn("relative min-w-0 flex-1 rounded-[4px] transition-colors duration-200", pointed === index && "bg-(--ui-ground)")}>
                  {stack.map((part, layer) => {
                    const tall = Math.abs(at(part.from) - at(part.to));
                    return <span key={layer} className={cn("absolute left-1/2 -translate-x-1/2 rounded-[2px] border-(--ui-card)", ghost && "ui-ghost", (tall / 100) * height > PARTED_PX && "border-t-2")} style={{ width: COLUMN_WIDTH, top: `${Math.min(at(part.from), at(part.to))}%`, height: `${tall}%`, background: fills[layer] }} />;
                  })}
                </span>
              ))}
            </span>
          )}
          {areas && pointed !== null && <span aria-hidden className="pointer-events-none absolute inset-y-0 border-l border-(--ui-line-strong)" style={{ left: `${xOf(pointed)}%` }} />}
          {negative && <ZeroLine at={at(0)} />}
          {!ghost && <Bands count={count} onPoint={setPointed} />}
        </div>
        <PeriodLabels labels={drawn.labels} width={width} strong={current} ghost={ghost} />
      </figure>
    </Card>
  );
}
