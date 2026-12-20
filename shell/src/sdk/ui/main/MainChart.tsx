import { useState } from "react";
import type { Period } from "../../../api";
import { textWidth } from "../../../lib/measure";
import { cn } from "../../../ui/cn";
import { useNarrow } from "../../../ui/width";
import { Card } from "../Card";
import { Bands, EmptyPicture, GHOST, PeriodLabels, useBox } from "../plot/plot";
import { AXIS, colour, formatFigure, labelOf, numberOf, STRONG, type Format, type Row } from "../style";

export type MainChartProps = {
  // one to four words („Umsatz je Monat“)
  title: string;
  // the rows, one period each in their order, the last the current one; while they are not there yet (`undefined`) the chart is a ghost
  rows: Row[] | undefined;
  // the key that names each period; ISO days are written as their period („Dez 2026“, „KW 50“). Default: `group`
  x?: string;
  // the key of each period's figure. Default: `count`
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

const PLOT_PX = 320;
const PLOT_NARROW_PX = 180;
// the scale's lines: top, half and the base line
const TICKS = [1, 0.5, 0];
// A round top for the scale with room above the highest figure, its half a round number too: 1, 2, 4, 6, 8 or 10
// times a power of ten.
const AXIS_STEPS = [1, 2, 4, 6, 8, 10];
const HEADROOM = 1.1;
function axisTop(largest: number): number {
  if (!(largest > 0)) return 1;
  const wanted = largest * HEADROOM;
  const power = 10 ** Math.floor(Math.log10(wanted));
  return AXIS_STEPS.map((step) => step * power).find((top) => top >= wanted) ?? 10 * power;
}
// the scale's numbers in text-small, and the least room they take
const SCALE_PX = 13;
const GUTTER_PX = 40;
// the lines above the base line are softer (the hairline at 0.098 instead of 0.164)
const SOFT = 0.6;

type Point = [x: number, y: number];

// A smooth path through the points that never swings past them (a monotone cubic, as d3's curveMonotoneX): between two
// points it stays within their heights, so it never dips below zero or above the highest figure.
function monotonePath(points: Point[]): string {
  const [first] = points;
  if (!first) return "";
  const slopes = points.slice(1).map(([x, y], at) => (y - points[at]![1]) / (x - points[at]![0] || 1));
  const tangents = points.map((_, at) => {
    const [before, after] = [slopes[at - 1], slopes[at]];
    if (before === undefined) return after ?? 0;
    if (after === undefined || before * after <= 0) return after === undefined ? before : 0;
    return 2 * Math.sign(before) * Math.min(Math.abs(before), Math.abs(after), Math.abs(before + after) / 4);
  });
  const round = (value: number) => Math.round(value * 10) / 10;
  const curves = points.slice(1).map(([x, y], at) => {
    const [x0, y0] = points[at]!;
    const third = (x - x0) / 3;
    return `C${round(x0 + third)},${round(y0 + tangents[at]! * third)} ${round(x - third)},${round(y - tangents[at + 1]! * third)} ${round(x)},${round(y)}`;
  });
  return `M${round(first[0])},${round(first[1])} ${curves.join(" ")}`.trim();
}

// The one big chart of a page (ported from feat/app-ui-kit, screens/DashboardParts.tsx `MainChart`): a figure per period
// as a calm curve over a pale area on a scale of three lines, the current period's dot strong and its figure in the
// statement; at the pointer that period's dot and figure. Only what happened: no estimate of where a period will end.
export function MainChart({ title, rows, x = "group", y = "count", format = y === "count" ? "count" : "number", period, info, ghost: asked = false }: MainChartProps) {
  const ghost = asked || !rows;
  const narrow = useNarrow();
  const { box, width } = useBox<HTMLDivElement>();
  const [pointed, setPointed] = useState<number | null>(null);
  const shown = ghost ? [] : (rows ?? []);
  if (!ghost && !shown.length)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const height = narrow ? PLOT_NARROW_PX : PLOT_PX;
  const values = ghost ? GHOST : shown.map((row) => numberOf(row[y]));
  const labels = shown.map((row) => labelOf(row[x], period, x === "group" ? row.title : undefined));
  const top = ghost ? 1 : axisTop(Math.max(0, ...values));
  const yOf = (value: number) => height * (1 - Math.max(0, Math.min(1, value / top)));
  const xOf = (index: number) => (index + 0.5) * (width / Math.max(1, values.length));
  const current = values.length - 1;
  const named = pointed ?? current;
  // a count has no half: its middle line goes without a number
  const written = TICKS.filter((at) => format !== "count" || Number.isInteger(top * at));
  const gutter = Math.ceil(Math.max(GUTTER_PX, ...written.map((at) => textWidth(formatFigure(format, top * at), SCALE_PX)))) + 8;
  const points = values.map((value, index): Point => [xOf(index), yOf(value)]);
  const curve = monotonePath(points);
  const [first, last] = [points[0], points.at(-1)];
  const area = first && last ? `${curve} L${last[0]},${height} L${first[0]},${height} Z` : "";
  const dot = (index: number, fill: string) => <circle cx={xOf(index)} cy={yOf(values[index] ?? 0)} r={4.5} fill={fill} stroke="var(--ui-card)" strokeWidth={2} />;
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
      <figure className="flex flex-col">
        <div className="flex">
          <div aria-hidden className={cn("relative shrink-0 text-small whitespace-nowrap", AXIS)} style={{ height, width: gutter }}>
            {!ghost &&
              written.map((at) => (
                <span key={at} className="absolute left-0 -translate-y-1/2" style={{ top: (1 - at) * height }}>
                  {formatFigure(format, top * at)}
                </span>
              ))}
          </div>
          <div ref={box} role="img" aria-label={labels.map((label, index) => `${label} ${formatFigure(format, values[index])}`).join(", ")} className="relative min-w-0 flex-1" style={{ height }} onPointerLeave={() => setPointed(null)}>
            <svg className="absolute inset-0 overflow-visible" width={width} height={height} aria-hidden>
              {TICKS.map((at) => (
                <line key={at} x1={0} x2={width} y1={Math.round((1 - at) * height) - 0.5} y2={Math.round((1 - at) * height) - 0.5} stroke={colour.line} strokeOpacity={at === 0 ? 1 : SOFT} />
              ))}
              {pointed !== null && <line x1={xOf(pointed)} x2={xOf(pointed)} y1={0} y2={height} stroke={colour.line} />}
              {width > 0 && values.length > 1 && (
                <g className={ghost ? "ui-ghost" : undefined}>
                  <path d={area} fill={ghost ? "var(--ui-ghost)" : colour.now} fillOpacity={ghost ? 0.6 : 0.07} />
                  <path d={curve} fill="none" stroke={ghost ? colour.line : colour.now} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                  {!ghost && dot(current, colour.now)}
                  {!ghost && pointed !== null && pointed !== current && dot(pointed, colour.pointed)}
                </g>
              )}
            </svg>
            {!ghost && <Bands count={values.length} onPoint={setPointed} />}
          </div>
        </div>
        <div style={{ marginLeft: gutter }}>
          <PeriodLabels labels={labels} width={width} strong={current} ghost={ghost} />
        </div>
      </figure>
    </Card>
  );
}
