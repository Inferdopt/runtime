import { useState } from "react";
import type { Period } from "../../../api";
import { niceTop, scaleOf } from "../../../lib/charts";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { AllList, More } from "../More";
import { Bands, EmptyPicture, fitBands, GHOST, Legend, PeriodLabels, PICTURE, useBox, ZeroLine } from "../plot/plot";
import { colour, formatFigure, labelOf, numberOf, STRONG, toneColour, type Format, type Row, type Tone } from "../style";

export type ComboChartProps = {
  // one to four words („Umsatz und Aufträge“)
  title: string;
  // the rows, one period each in their order; while they are not there yet (`undefined`) the chart is a ghost
  rows: Row[] | undefined;
  // the key that names each period; ISO days are written as their period („Dez 2026“, „KW 50“). Default: `group`
  x?: string;
  // the key of the columns' figure. Default: `count`
  y?: string;
  // the key of a second figure drawn as columns beside the first (what went out beside what came in); a negative
  // figure hangs below the zero line
  y2?: string;
  // the key of the line's figure; a row without it leaves a gap
  line: string;
  // what the columns and the line are called, in the legend and the statement
  yLabel: string;
  y2Label?: string;
  lineLabel: string;
  // `own`: the line on a scale of its own at the right (a count beside an amount); `shared`: on the columns' scale,
  // the line then the point of the chart (the balance the periods leave, a stock, an account of hours). Default: `own`
  lineScale?: "own" | "shared";
  // how the columns' figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // how the line's figures are written. Default: `number`
  lineFormat?: Format;
  // the period ISO days in `x` stand for; guessed when left out (first days of months are months)
  period?: Period;
  // what the (i) explains: where the figures come from, what is counted
  info?: string;
  // `sign`: with `y2` what came in green and what went out red (money in and out); anything else keeps the columns
  // blue and grey. Default: none
  tones?: "sign";
  // the colours by their names in the design, in this order: the columns, the second columns, the line; a name left
  // out keeps the chart's own (and `tones`)
  colours?: Tone[];
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

// A column takes 60 % of its band, 12 to 40 px, so a few never turn into slabs.
const COLUMN_WIDTH = "clamp(12px, 60%, 40px)";
// two side by side take as much together
const PAIR_WIDTH = "clamp(6px, 30%, 20px)";
// the line is the second figure: grey, so it never reads as the strong blue of the current column
const LINE_COLOUR = colour.muted;
// a ghost's line, as shares of the height
const GHOST_LINE = [0.3, 0.38, 0.34, 0.46, 0.42, 0.5, 0.48];

// two columns of a ghost, the second lower
const GHOST_SECOND = GHOST.map((share) => share * 0.6);

// Columns of one figure per period and a second figure as a line over them (ported from feat/app-ui-kit,
// screens/StartCharts.tsx `Combo`): the current column strong, the figures of the period at the pointer (else the
// current one) in the statement; the columns' name left, the line's right, where their scales are. With `y2` two
// columns stand side by side (in and out), with `lineScale: shared` the line runs on their scale, strong: the „Verlauf
// je Monat“ of money (in, out, the balance at each month's end), of a stock or of an account of hours.
export function ComboChart({ title, rows, x = "group", y = "count", y2, line, yLabel, y2Label = "", lineLabel, lineScale = "own", format = y === "count" ? "count" : "number", lineFormat = lineScale === "shared" ? format : "number", period, info, tones, colours = [], ghost: asked = false }: ComboChartProps) {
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
  const labels = shown.map((row) => labelOf(row[x], period, x === "group" ? row.title : undefined));
  const columns = ghost ? GHOST : shown.map((row) => numberOf(row[y]));
  const seconds = !y2 ? null : ghost ? GHOST_SECOND : shown.map((row) => numberOf(row[y2]));
  const shared = lineScale === "shared";
  // an average has no figure in a period without records: the line passes it by
  const points = ghost ? GHOST_LINE : shown.map((row) => (row[line] === undefined || row[line] === null ? null : numberOf(row[line])));
  const current = columns.length - 1;
  // where not all fit, the latest periods stand; the scales follow what stands, `x` by the place among them
  const { shown: kept, hidden } = fitBands(columns.length, width, current);
  const keptColumns = kept.flatMap((index) => [columns[index] ?? 0, ...(seconds ? [seconds[index] ?? 0] : [])]);
  const drawn = kept.flatMap((index) => (points[index] === null || points[index] === undefined ? [] : [points[index]]));
  const one = { y: (share: number) => 100 - share * 100, negative: false };
  const onLeft = shared ? [...keptColumns, ...drawn] : keptColumns;
  const left = ghost ? one : scaleOf(onLeft, niceTop(Math.max(0, ...onLeft)));
  const right = ghost || shared ? left : scaleOf(drawn, niceTop(Math.max(0, ...drawn)));
  const [firstNamed, secondNamed, lineNamed] = colours.map(toneColour);
  const lineColour = lineNamed ?? (shared && !ghost ? colour.now : LINE_COLOUR);
  // money in green and out red (`tones: "sign"`), else the colours named
  const signed = tones === "sign" && seconds;
  const toned = [firstNamed ?? (signed ? colour.good : undefined), secondNamed ?? (signed ? colour.bad : undefined)];
  // where the line is the point, the columns stay pale; else the current one is strong
  const fill = (index: number, second: boolean) => toned[second ? 1 : 0] ?? (second ? colour.rest : index === current && !shared ? colour.now : index === pointed ? colour.pointed : colour.past);
  const xOf = (index: number) => ((kept.indexOf(index) + 0.5) / Math.max(1, kept.length)) * 100;
  const named = pointed ?? current;
  const lineAt = (index: number) => (points[index] === null || points[index] === undefined ? "–" : formatFigure(lineFormat, points[index]));
  const path = kept.flatMap((index) => (points[index] === null || points[index] === undefined ? [] : [`${xOf(index)},${right.y(points[index])}`])).join(" ");
  const secondAt = (index: number) => (seconds ? `, ${y2Label} ${formatFigure(format, seconds[index])}` : "");
  const said = (index: number) => `${labels[index]}: ${yLabel} ${formatFigure(format, columns[index])}${secondAt(index)}, ${lineLabel} ${lineAt(index)}`;
  const dot = points[named];
  return (
    <Card
      title={title}
      statement={
        <>
          {`${labels[named] ?? ""}: ${yLabel} `}
          <span className={STRONG}>{formatFigure(format, columns[named])}</span>
          {seconds && (
            <>
              {` · ${y2Label} `}
              <span className={STRONG}>{formatFigure(format, seconds[named])}</span>
            </>
          )}
          {` · ${lineLabel} `}
          <span className={STRONG}>{lineAt(named)}</span>
        </>
      }
      info={info}
      ghost={ghost}
    >
      <figure className={PICTURE}>
        <figcaption className="mb-3 flex justify-between gap-4">
          <Legend ghost={ghost} items={[{ key: "columns", label: yLabel, colour: toned[0] ?? colour.past }, ...(seconds ? [{ key: "seconds", label: y2Label, colour: toned[1] ?? colour.rest }] : [])]} />
          <Legend ghost={ghost} items={[{ key: "line", label: lineLabel, colour: lineColour, line: true }]} />
        </figcaption>
        <div ref={box} role="img" aria-label={kept.map((index) => said(index)).join("; ")} className="relative min-h-0 flex-1 border-b border-(--ui-line)" onPointerLeave={() => setPointed(null)}>
          <span className="absolute inset-0 flex gap-1.5">
            {kept.map((index) => (
              <span key={index} className="relative min-w-0 flex-1">
                {[columns[index] ?? 0, ...(seconds ? [seconds[index] ?? 0] : [])].map((value, at, both) => (
                  <span
                    key={at}
                    className={cn("absolute rounded-t-[4px]", ghost ? "ui-ghost" : "transition-colors duration-200", both.length === 1 ? "left-1/2 -translate-x-1/2" : at === 0 ? "right-1/2 mr-px" : "left-1/2 ml-px")}
                    style={{ width: both.length === 1 ? COLUMN_WIDTH : PAIR_WIDTH, top: `${Math.min(left.y(value), left.y(0))}%`, height: `${Math.max(1, Math.abs(left.y(0) - left.y(value)))}%`, background: ghost ? undefined : fill(index, at === 1) }}
                  />
                ))}
              </span>
            ))}
          </span>
          {left.negative && <ZeroLine at={left.y(0)} />}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden>
            <g className={ghost ? "ui-ghost" : undefined}>
              <polyline points={path} fill="none" stroke="var(--ui-card)" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              <polyline points={path} fill="none" stroke={ghost ? colour.line : lineColour} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </g>
          </svg>
          {!ghost && dot !== null && dot !== undefined && <span className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-(--ui-card)" style={{ left: `${xOf(named)}%`, top: `${right.y(dot)}%`, background: lineColour }} />}
          {!ghost && <Bands count={kept.length} onPoint={(at) => setPointed(kept[at] ?? null)} />}
        </div>
        <PeriodLabels labels={kept.map((index) => labels[index] ?? "")} width={width} strong={kept.indexOf(current)} ghost={ghost} />
        <More hidden={hidden} title={title} all={() => <AllList items={labels.map((label, index) => ({ key: String(index), label, figure: `${formatFigure(format, columns[index])}${seconds ? ` · ${formatFigure(format, seconds[index])}` : ""} · ${lineAt(index)}`, strong: index === current }))} />} />
      </figure>
    </Card>
  );
}
