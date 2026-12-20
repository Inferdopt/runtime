import { useState } from "react";
import type { Period } from "../../../api";
import { niceTop, scaleOf } from "../../../lib/charts";
import { Card } from "../Card";
import { AllList, More } from "../More";
import { EmptyPicture, fitBands, PeriodLabels, PICTURE, useBox, ZeroLine } from "../plot/plot";
import { colour, formatFigure, labelOf, numberOf, STRONG, toneColour, type Format, type Row, type Tone } from "../style";

export type BarChartProps = {
  // one to four words („Umsatz je Monat“)
  title: string;
  // the rows, one bar each in their order; while they are not there yet (`undefined`) the chart is a ghost
  rows: Row[] | undefined;
  // the key that names each bar; ISO days are written as their period („Dez 2026“, „KW 50“). Default: `group`
  x?: string;
  // the key of each bar's figure. Default: `count`
  y?: string;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // the period ISO days in `x` stand for; guessed when left out (first days of months are months)
  period?: Period;
  // which bar is strong and named in the statement: the last (the current period), the largest, or none
  highlight?: "last" | "max" | "none";
  // what the (i) explains: where the figures come from, what is counted
  info?: string;
  // the bars' colours by their names in the design, in the bars' order (one name: every bar); a bar without one keeps
  // the chart's own (pale, the strong one blue)
  colours?: Tone[];
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
  // own words for the bar at the pointer, after its figure („3 Meldungen“): what the rows hold beyond `y`
  tip?: (row: Row) => string;
};

// A column takes 60 % of its band, 12 to 40 px, so a few never turn into slabs.
const COLUMN_WIDTH = "clamp(12px, 60%, 40px)";
// a ghost's bars, as shares of the height
const GHOST = [0.55, 0.7, 0.5, 0.8, 0.65, 0.9, 0.6];

// Time or groups as columns (ported from feat/app-ui-kit, screens/StartCharts.tsx `Columns`): the bars pale, the
// current one in the look's blue and named with its figure in the statement; any other figure at the pointer or a tap.
// No grid lines, no axis figures: the figure that matters is written out, the others are a hover away.
export function BarChart({ title, rows, x = "group", y = "count", format = y === "count" ? "count" : "number", period, highlight = "last", info, colours = [], ghost: asked = false, tip }: BarChartProps) {
  const ghost = asked || !rows;
  const { box, width } = useBox<HTMLDivElement>();
  const [pointed, setPointed] = useState<number | null>(null);
  const shown = ghost ? [] : (rows ?? []);
  const values = shown.map((row) => numberOf(row[y]));
  const labels = shown.map((row) => labelOf(row[x], period, x === "group" ? row.title : undefined));
  const strong = highlight === "none" || !values.length ? null : highlight === "max" ? values.indexOf(Math.max(...values)) : values.length - 1;
  // where not all fit, the latest columns and the strong one stand; the scale follows what stands
  const { shown: kept, hidden } = fitBands(values.length, width, strong);
  const keptValues = kept.map((index) => values[index] ?? 0);
  const { y: at, negative } = scaleOf(keptValues, niceTop(Math.max(0, ...keptValues)));
  const named = pointed ?? strong;
  const statement =
    named === null ? (
      <>
        Zusammen <span className={STRONG}>{formatFigure(format, values.reduce((sum, value) => sum + value, 0))}</span>
      </>
    ) : (
      <>
        {`${labels[named] ?? ""}: `}
        <span className={STRONG}>{formatFigure(format, values[named])}</span>
        {tip && pointed !== null && shown[pointed] ? ` · ${tip(shown[pointed])}` : ""}
      </>
    );
  if (!ghost && !shown.length)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  return (
    <Card title={title} statement={statement} info={info} ghost={ghost}>
      <figure className={PICTURE}>
        <div
          ref={box}
          role="img"
          aria-label={kept.map((index) => `${labels[index]} ${formatFigure(format, values[index])}`).join(", ")}
          className="relative flex min-h-0 flex-1 gap-1.5 border-b border-(--ui-line)"
          onPointerLeave={() => setPointed(null)}
        >
          {ghost
            ? GHOST.map((share, index) => (
                <span key={index} className="relative min-w-0 flex-1">
                  <span className="ui-ghost absolute bottom-0 left-1/2 -translate-x-1/2 rounded-t-[4px]" style={{ width: COLUMN_WIDTH, height: `${share * 100}%` }} />
                </span>
              ))
            : kept.map((index) => (
                <span key={index} className="relative min-w-0 flex-1" onPointerEnter={() => setPointed(index)} onPointerDown={() => setPointed(index)}>
                  <span
                    className="absolute left-1/2 -translate-x-1/2 rounded-t-[4px] transition-colors duration-200"
                    style={{ width: COLUMN_WIDTH, top: `${Math.min(at(values[index] ?? 0), at(0))}%`, height: `${Math.max(1, Math.abs(at(0) - at(values[index] ?? 0)))}%`, background: toneColour(colours.length === 1 ? colours[0] : colours[index]) ?? (index === strong ? colour.now : index === pointed ? colour.pointed : colour.past) }}
                  />
                </span>
              ))}
          {negative && <ZeroLine at={at(0)} />}
        </div>
        <PeriodLabels labels={kept.map((index) => labels[index] ?? "")} width={width} strong={strong === null ? null : kept.indexOf(strong)} ghost={ghost} />
        <More hidden={hidden} title={title} all={() => <AllList items={labels.map((label, index) => ({ key: String(index), label, figure: formatFigure(format, values[index]), strong: index === strong }))} />} />
      </figure>
    </Card>
  );
}
