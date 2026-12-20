import { useState } from "react";
import type { Period } from "../../../api";
import { niceTop, scaleOf } from "../../../lib/charts";
import { Card } from "../Card";
import { Bands, EmptyPicture, GHOST, PeriodLabels, PICTURE, useBox, ZeroLine } from "../plot/plot";
import { colour, formatFigure, labelOf, numberOf, STRONG, type Format, type Row } from "../style";

export type LineChartProps = {
  // one to four words („Offene Aufträge“)
  title: string;
  // the rows, one point each in their order; while they are not there yet (`undefined`) the chart is a ghost
  rows: Row[] | undefined;
  // the key that names each point; ISO days are written as their period („Dez 2026“, „KW 50“). Default: `group`
  x?: string;
  // the key of each point's figure. Default: `count`
  y?: string;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // the period ISO days in `x` stand for; guessed when left out (first days of months are months)
  period?: Period;
  // what the (i) explains: where the figures come from, what is counted
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

const xOf = (index: number, count: number) => ((index + 0.5) / Math.max(1, count)) * 100;

// Time as one calm line of straight segments over a pale area (ported from feat/app-ui-kit, screens/StartCharts.tsx
// `AreaLine`): a dot at the current period, or at the one the pointer is on, and its figure in the statement.
export function LineChart({ title, rows, x = "group", y = "count", format = y === "count" ? "count" : "number", period, info, ghost: asked = false }: LineChartProps) {
  const ghost = asked || !rows;
  const { box, width } = useBox<HTMLDivElement>();
  const [pointed, setPointed] = useState<number | null>(null);
  const shown = ghost ? [] : (rows ?? []);
  if (!ghost && !shown.length)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const values = ghost ? GHOST : shown.map((row) => numberOf(row[y]));
  const labels = shown.map((row) => labelOf(row[x], period, x === "group" ? row.title : undefined));
  const { y: at, negative } = ghost ? { y: (share: number) => 100 - share * 100, negative: false } : scaleOf(values, niceTop(Math.max(0, ...values)));
  const line = values.map((value, index) => `${xOf(index, values.length)},${at(value)}`).join(" ");
  const area = `${xOf(0, values.length)},${at(0)} ${line} ${xOf(values.length - 1, values.length)},${at(0)}`;
  const current = values.length - 1;
  const named = pointed ?? current;
  return (
    <Card
      title={title}
      statement={
        <>
          {`${labels[named] ?? ""}: `}
          <span className={STRONG}>{formatFigure(format, values[named])}</span>
        </>
      }
      info={info}
      ghost={ghost}
    >
      <figure className={PICTURE}>
        <div ref={box} className="relative min-h-0 flex-1 border-b border-(--ui-line)" onPointerLeave={() => setPointed(null)}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" role="img" aria-label={labels.map((label, index) => `${label} ${formatFigure(format, values[index])}`).join(", ")}>
            <g className={ghost ? "ui-ghost" : undefined}>
              <polygon points={area} fill={ghost ? "var(--ui-ghost)" : colour.now} fillOpacity={ghost ? 0.6 : 0.07} />
              <polyline points={line} fill="none" stroke={ghost ? colour.line : colour.now} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </g>
          </svg>
          {negative && <ZeroLine at={at(0)} />}
          {!ghost && (
            <>
              <span className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-(--ui-card)" style={{ left: `${xOf(named, values.length)}%`, top: `${at(values[named] ?? 0)}%`, background: colour.now }} />
              <Bands count={values.length} onPoint={setPointed} />
            </>
          )}
        </div>
        <PeriodLabels labels={labels} width={width} strong={current} ghost={ghost} />
      </figure>
    </Card>
  );
}
