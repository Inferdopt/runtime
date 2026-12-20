import { useState } from "react";
import { niceTop } from "../../../lib/charts";
import { cutToWidth, textWidth } from "../../../lib/measure";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { EmptyPicture, PICTURE, useBox, valueOf } from "../plot/plot";
import { nameOf } from "../ranked";
import { colour, formatFigure, STRONG, type Format, type Row } from "../style";

export type RadarChartProps = {
  // one to four words („Lieferanten im Vergleich“)
  title: string;
  // the rows, each adding its figure to one axis (and one series); while they are not there yet (`undefined`) the
  // chart is a ghost
  rows: Row[] | undefined;
  // the key that names a row's axis („kriterium“), at least three of them, at most twelve, in the order they first come
  axis: string;
  // the key of each row's figure, summed per axis; a row without it counts once. Default: `count`
  value?: string;
  // the key of the series to compare („lieferant“): the two largest are drawn, the largest strong. Default: one series
  group?: string;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // what the (i) explains: what is measured, which series is strong
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

type Series = { key: string; values: number[] };

const MOST_AXES = 12;
const MOST_SERIES = 2;
// the strong series and the pale one beside it
const TONES = [colour.now, colour.pointed];
const FILLS = [0.1, 0.06];
// room for an axis's name beside the outer ring, and its size
const LABEL_GAP = 10;
const LABEL_PX = 13;
// a ghost's shape on six axes, as shares of the outer ring
const GHOST = [0.8, 0.6, 0.74, 0.5, 0.68, 0.56];

// Profiles of one or two series over several axes (ported from the platform's frontend, overview-charts.tsx `RadarView` and
// `radarOf`): the largest series strong, the second pale beside it; the axis where the strong one is highest in the
// statement, an axis's figures at the pointer or a tap.
export function RadarChart({ title, rows, axis, value = "count", group, format = value === "count" ? "count" : "number", info, ghost: asked = false }: RadarChartProps) {
  const ghost = asked || !rows;
  const { box, width, height } = useBox<HTMLDivElement>();
  const [pointed, setPointed] = useState<number | null>(null);
  const { axes, series } = ghost ? { axes: GHOST.map(() => ""), series: [{ key: "", values: GHOST }] } : radarOf(rows ?? [], axis, value, group);
  const largest = Math.max(0, ...series.flatMap((one) => one.values));
  if (!ghost && (largest <= 0 || axes.length < 3))
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const top = ghost ? 1 : niceTop(largest);
  const first = series[0]?.values ?? [];
  const peak = first.indexOf(Math.max(...first));
  const named = pointed ?? peak;
  const figures = series.map((one, order) => {
    const figure = `${group ? `${one.key} ` : ""}${formatFigure(format, one.values[named])}`;
    return order === 0 ? <span key={one.key} className={STRONG}>{figure}</span> : <span key={one.key}>{` · ${figure}`}</span>;
  });
  const widest = Math.max(0, ...axes.map((name) => textWidth(name, LABEL_PX)));
  const radius = Math.max(32, Math.min(height / 2 - 22, width / 2 - Math.min(widest, width * 0.22) - 14));
  const [cx, cy] = [width / 2, height / 2];
  const angle = (index: number) => -Math.PI / 2 + (index / axes.length) * Math.PI * 2;
  const at = (index: number, share: number) => ({ x: cx + Math.cos(angle(index)) * radius * share, y: cy + Math.sin(angle(index)) * radius * share });
  const polygon = (shares: number[]) => shares.map((share, index) => `${at(index, share).x},${at(index, share).y}`).join(" ");
  const ring = (share: number) => polygon(axes.map(() => share));
  const half = Math.PI / axes.length;
  const reach = radius + 18;
  return (
    <Card title={title} statement={<>{`${axes[named] ?? ""}: `}{figures}</>} info={info} ghost={ghost}>
      <div ref={box} className={PICTURE} onPointerLeave={() => setPointed(null)}>
        {width > 0 && height > 0 && (
          <svg width={width} height={height} role="img" aria-label={ghost ? undefined : axes.map((name, index) => `${name}: ${series.map((one) => formatFigure(format, one.values[index])).join(" · ")}`).join(", ")} className="overflow-visible">
            {[0.5, 1].map((share) => (
              <polygon key={share} points={ring(share)} fill="none" stroke={share === 1 ? "var(--ui-line-strong)" : colour.line} className="pointer-events-none" />
            ))}
            {axes.map((name, index) => {
              const edge = at(index, 1);
              const [cos, sin] = [Math.cos(angle(index)), Math.sin(angle(index))];
              const anchor = cos > 0.15 ? "start" : cos < -0.15 ? "end" : "middle";
              const x = cx + cos * (radius + LABEL_GAP);
              // the room to the picture's edge on the side the name runs to
              const room = anchor === "start" ? width - x : anchor === "end" ? x : 2 * Math.min(x, width - x);
              return (
                <g key={index} className="pointer-events-none">
                  <line x1={cx} y1={cy} x2={edge.x} y2={edge.y} stroke={pointed === index ? colour.muted : colour.line} />
                  {!ghost && (
                    <text x={x} y={cy + sin * (radius + LABEL_GAP) + 4 + (sin > 0.9 ? 6 : sin < -0.9 ? -4 : 0)} textAnchor={anchor} fontSize={LABEL_PX} fill={pointed === index ? colour.ink : colour.muted} className={cn(pointed === index && "font-semibold")}>
                      <title>{name}</title>
                      {cutToWidth(name, LABEL_PX, room, pointed === index ? 600 : 400)}
                    </text>
                  )}
                </g>
              );
            })}
            {[...series].reverse().map((one) => {
              const order = series.indexOf(one);
              return ghost ? (
                <polygon key="ghost" points={polygon(one.values)} fill="var(--ui-ghost)" fillOpacity={0.6} stroke={colour.line} strokeWidth={2} strokeLinejoin="round" className="ui-ghost pointer-events-none" />
              ) : (
                <polygon key={one.key} points={polygon(one.values.map((figure) => figure / top))} fill={TONES[order]} fillOpacity={FILLS[order]} stroke={TONES[order]} strokeWidth={2} strokeLinejoin="round" className="pointer-events-none" />
              );
            })}
            {!ghost &&
              pointed !== null &&
              series.map((one, order) => {
                const point = at(pointed, (one.values[pointed] ?? 0) / top);
                return <circle key={one.key} cx={point.x} cy={point.y} r={5} fill={TONES[order]} stroke="var(--ui-card)" strokeWidth={2} className="pointer-events-none" />;
              })}
            {!ghost &&
              axes.map((name, index) => {
                const [a, b] = [angle(index) - half, angle(index) + half];
                return (
                  <path
                    key={name}
                    d={`M${cx} ${cy}L${cx + Math.cos(a) * reach} ${cy + Math.sin(a) * reach}A${reach} ${reach} 0 0 1 ${cx + Math.cos(b) * reach} ${cy + Math.sin(b) * reach}Z`}
                    fill="transparent"
                    onPointerEnter={() => setPointed(index)}
                    onPointerDown={() => setPointed(index)}
                  />
                );
              })}
          </svg>
        )}
      </div>
    </Card>
  );
}

// The axes in the order they first come, and the two largest series' sums per axis.
function radarOf(rows: Row[], axis: string, value: string, group: string | undefined): { axes: string[]; series: Series[] } {
  const axes = [...new Set(rows.map((row) => nameOf(row, axis)))].slice(0, MOST_AXES);
  const keyOf = (row: Row) => (group ? nameOf(row, group) : "");
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(keyOf(row), (totals.get(keyOf(row)) ?? 0) + valueOf(row, value));
  const series = [...totals]
    .sort((left, right) => right[1] - left[1])
    .slice(0, MOST_SERIES)
    .map(([key]) => ({ key, values: axes.map(() => 0) }));
  for (const row of rows) {
    const target = series.find((one) => one.key === keyOf(row));
    const index = axes.indexOf(nameOf(row, axis));
    if (target && index >= 0) target.values[index] = (target.values[index] ?? 0) + valueOf(row, value);
  }
  return { axes, series };
}
