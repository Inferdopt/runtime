import { useState } from "react";
import { textWidth } from "../../../lib/measure";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { apartOf, EmptyPicture, Legend, LABEL_GAP_PX, PICTURE, useBox } from "../plot/plot";
import { AXIS, colour, formatFigure, STRONG, TEXT, textOf, type Format, type Row } from "../style";

export type ScatterPlotProps = {
  // one to four words („Wert und Dauer“)
  title: string;
  // the rows, one dot each (records from `useList`); while they are not there yet (`undefined`) the chart is a ghost
  rows: Row[] | undefined;
  // the keys of the two numbers that place a dot: across and up; a row without both is left out
  x: string;
  y: string;
  // what the two numbers are called, at the axes and in the statement. Default: the keys
  xLabel?: string;
  yLabel?: string;
  // how the two numbers are written. Default: `number`
  xFormat?: Format;
  yFormat?: Format;
  // the key of a group the dots are coloured by: the three largest groups in the blue ramp, the others grey
  group?: string;
  // the key that names a dot; the dots farthest from the others are named
  label?: string;
  // what the (i) explains: where the figures come from, what each dot is
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

type Point = { x: number; y: number; group: string; name: string };

const NAMED_GROUPS = 3;
const REST_GROUP = "\u0000rest";
const REST_LABEL = "Sonstige";
const OUTLIERS = 3;
// on a phone two names at most, or they lie on the dots
const NARROW_OUTLIERS = 2;
const DOT_PX = 9;
// a name beside a dot: this far from its middle, at most this wide, and this tall where it must keep clear of another
const NAME_ROOM_PX = DOT_PX / 2 + 5;
const NAME_MOST_PX = 160;
const NAME_LINE_PX = 18;
// the scale's numbers in text-small
const SCALE_PX = 13;
// the blue ramp for groups, the largest strongest
const GROUP_COLOURS = [colour.now, colour.pointed, colour.past];
// a ghost's dots as shares across and up: a loose rising cloud, the same every time
const GHOST: [number, number][] = [
  [0.08, 0.18], [0.14, 0.3], [0.2, 0.22], [0.26, 0.4], [0.32, 0.34], [0.38, 0.5], [0.44, 0.42], [0.5, 0.58],
  [0.56, 0.5], [0.62, 0.66], [0.68, 0.6], [0.74, 0.74], [0.8, 0.68], [0.86, 0.82], [0.92, 0.76],
];

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

// Round steps for an axis: 1, 2, 2.5 or 5 times a power of ten, about `count` of them from `low` to `high`.
function ticksOf(low: number, high: number, count: number): number[] {
  const top = high > low ? high : low + 1;
  const raw = (top - low) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((one) => one * power >= raw) ?? 10) * power;
  const [first, last] = [Math.floor(low / step), Math.ceil(top / step)];
  return Array.from({ length: last - first + 1 }, (_, at) => Number(((first + at) * step).toPrecision(12)));
}

// The points farthest from the middle of all (in standard deviations), at most `count`.
function outliersOf(points: Point[], count: number): Point[] {
  const [meanX, meanY] = [mean(points.map((point) => point.x)), mean(points.map((point) => point.y))];
  const deviation = (values: number[], middle: number) => Math.sqrt(mean(values.map((value) => (value - middle) ** 2))) || 1;
  const [spreadX, spreadY] = [deviation(points.map((point) => point.x), meanX), deviation(points.map((point) => point.y), meanY)];
  return points
    .map((point) => ({ point, distance: Math.hypot((point.x - meanX) / spreadX, (point.y - meanY) / spreadY) }))
    .filter((one) => one.distance > 1.4)
    .sort((left, right) => right.distance - left.distance)
    .slice(0, count)
    .map((one) => one.point);
}

// One dot per record placed by two numbers (ported from feat/app-ui-kit, components/core/scatter/Scatter.tsx): pale
// blue dots, or the three largest groups in the blue ramp; the dots farthest out named; the averages in the statement,
// a dot's figures at the pointer, where it grows (its group's colour stays). No fitted line: it would be an estimate.
export function ScatterPlot({ title, rows, x, y, xLabel = x, yLabel = y, xFormat = "number", yFormat = "number", group, label, info, ghost: asked = false }: ScatterPlotProps) {
  const ghost = asked || !rows;
  const [pointed, setPointed] = useState<Point | null>(null);
  const { box: plot, width: plotWidth, height: plotHeight } = useBox<HTMLDivElement>();
  const points: Point[] = (ghost ? [] : (rows ?? [])).flatMap((row) => {
    const [across, up] = [row[x], row[y]];
    if (across === null || across === undefined || across === "" || up === null || up === undefined || up === "") return [];
    const [left, top] = [Number(across), Number(up)];
    return Number.isFinite(left) && Number.isFinite(top) ? [{ x: left, y: top, group: group ? textOf(row, group) : "", name: label ? textOf(row, label) : "" }] : [];
  });
  if (!ghost && !points.length)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const counted = new Map<string, number>();
  for (const point of points) counted.set(point.group, (counted.get(point.group) ?? 0) + 1);
  const ranked = [...counted].sort((left, right) => right[1] - left[1]).map(([name]) => name);
  const kept = ranked.length > NAMED_GROUPS + 1 ? ranked.slice(0, NAMED_GROUPS) : ranked;
  const colourOf = (name: string) => (!group ? colour.past : (GROUP_COLOURS[kept.indexOf(name)] ?? colour.rest));
  const legend = group ? [...kept.map((name) => ({ key: name, label: name || REST_LABEL, colour: colourOf(name) })), ...(ranked.length > kept.length ? [{ key: REST_GROUP, label: REST_LABEL, colour: colour.rest }] : [])] : [];
  const [xs, ys] = [points.map((point) => point.x), points.map((point) => point.y)];
  const [xTicks, yTicks] = ghost ? [[0, 1], [0, 1]] : [ticksOf(Math.min(0, ...xs), Math.max(...xs), 4), ticksOf(Math.min(0, ...ys), Math.max(...ys), 4)];
  const [xLow, xHigh, yLow, yHigh] = [xTicks[0]!, xTicks.at(-1)!, yTicks[0]!, yTicks.at(-1)!];
  const left = (value: number) => ((value - xLow) / (xHigh - xLow || 1)) * 100;
  const top = (value: number) => 100 - ((value - yLow) / (yHigh - yLow || 1)) * 100;
  // the names that keep clear of each other, the farthest out first; beside its dot towards the middle
  const named: { point: Point; leftSide: boolean; width: number }[] = [];
  for (const point of label ? outliersOf(points, OUTLIERS) : []) {
    const [across, up] = [(left(point.x) / 100) * plotWidth, (top(point.y) / 100) * plotHeight];
    const leftSide = left(point.x) > 60;
    const room = NAME_ROOM_PX;
    const width = Math.min(NAME_MOST_PX, textWidth(point.name, SCALE_PX), (leftSide ? across : plotWidth - across) - room);
    const [from, to] = leftSide ? [across - room - width, across - room] : [across + room, across + room + width];
    const clear = named.every((other) => {
      const [otherAcross, otherUp] = [(left(other.point.x) / 100) * plotWidth, (top(other.point.y) / 100) * plotHeight];
      const [otherFrom, otherTo] = other.leftSide ? [otherAcross - room - other.width, otherAcross - room] : [otherAcross + room, otherAcross + room + other.width];
      return Math.abs(otherUp - up) >= NAME_LINE_PX || to + LABEL_GAP_PX / 2 <= otherFrom || from >= otherTo + LABEL_GAP_PX / 2;
    });
    if (clear) named.push({ point, leftSide, width });
  }
  const xSizes = xTicks.map((tick) => textWidth(formatFigure(xFormat, tick), SCALE_PX));
  const xWritten = apartOf(xSizes, (index) => (left(xTicks[index] ?? 0) / 100) * plotWidth, plotWidth, [0, xTicks.length - 1, ...xTicks.keys()]);
  const gutter = ghost ? 40 : Math.ceil(Math.max(...yTicks.map((tick) => textWidth(formatFigure(yFormat, tick), SCALE_PX)))) + 6;
  const said = (point: Point | null) =>
    point ? (
      <>
        {`${point.name ? `${point.name}: ` : ""}${xLabel} `}
        <span className={STRONG}>{formatFigure(xFormat, point.x)}</span>
        {` · ${yLabel} `}
        <span className={STRONG}>{formatFigure(yFormat, point.y)}</span>
      </>
    ) : (
      <>
        {`Im Schnitt: ${xLabel} `}
        <span className={STRONG}>{formatFigure(xFormat, mean(xs))}</span>
        {` · ${yLabel} `}
        <span className={STRONG}>{formatFigure(yFormat, mean(ys))}</span>
      </>
    );
  return (
    <Card title={title} statement={said(pointed)} info={info} ghost={ghost}>
      <figure className={PICTURE}>
        <div aria-hidden className={cn(TEXT, "flex min-h-[1.45em] items-start justify-between gap-4 pb-1.5")} style={{ paddingLeft: gutter + 8 }}>
          <span className={cn("max-w-1/2 min-w-0 shrink-0 truncate", AXIS)} title={ghost ? undefined : yLabel}>
            {ghost ? "" : `↑ ${yLabel}`}
          </span>
          <Legend ghost={ghost} items={legend} />
        </div>
        <div className="flex min-h-0 flex-1 gap-2">
          <div aria-hidden className={cn("relative shrink-0 text-small whitespace-nowrap", AXIS)} style={{ width: gutter }}>
            {!ghost &&
              yTicks.map((tick) => (
                <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: `${top(tick)}%` }}>
                  {formatFigure(yFormat, tick)}
                </span>
              ))}
          </div>
          <div ref={plot} role="img" aria-label={points.map((point) => `${point.name ? `${point.name}: ` : ""}${formatFigure(xFormat, point.x)} · ${formatFigure(yFormat, point.y)}`).join(", ")} className="relative min-w-0 flex-1 border-b border-(--ui-line)" onPointerLeave={() => setPointed(null)}>
            {pointed && (
              <>
                <span aria-hidden className="pointer-events-none absolute inset-y-0 border-l border-(--ui-line)" style={{ left: `${left(pointed.x)}%` }} />
                <span aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-(--ui-line)" style={{ top: `${top(pointed.y)}%` }} />
              </>
            )}
            {ghost
              ? GHOST.map(([across, up], index) => <span key={index} className="ui-ghost absolute -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${across * 100}%`, top: `${100 - up * 100}%`, width: DOT_PX, height: DOT_PX }} />)
              : points.map((point, index) => (
                  <span key={index} onPointerEnter={() => setPointed(point)} onPointerDown={() => setPointed(point)} className="absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center" style={{ left: `${left(point.x)}%`, top: `${top(point.y)}%` }}>
                    <span className={cn("rounded-full ring-2 ring-(--ui-card) transition-transform duration-200", point === pointed && "scale-150")} style={{ width: DOT_PX, height: DOT_PX, background: !group && point === pointed ? colour.now : colourOf(point.group) }} />
                  </span>
                ))}
            {named.map(({ point, leftSide }, index) => {
              const room = NAME_ROOM_PX;
              return (
                <span key={`name-${index}`} aria-hidden className={cn("pointer-events-none absolute -translate-y-1/2 truncate text-small text-(--ui-text)", index >= NARROW_OUTLIERS && "narrow:hidden")} style={{ top: `${top(point.y)}%`, maxWidth: `min(10rem, calc(${leftSide ? left(point.x) : 100 - left(point.x)}% - ${room}px))`, ...(leftSide ? { right: `calc(${100 - left(point.x)}% + ${room}px)` } : { left: `calc(${left(point.x)}% + ${room}px)` }) }}>
                  {point.name}
                </span>
              );
            })}
          </div>
        </div>
        <div aria-hidden className={cn("relative mt-1.5 h-[1.45em] text-small", AXIS)} style={{ marginLeft: gutter + 8 }}>
          {!ghost &&
            xTicks.map((tick, index) =>
              xWritten.has(index) ? (
                <span key={tick} className={cn("absolute whitespace-nowrap", index === 0 ? "" : index === xTicks.length - 1 ? "-translate-x-full" : "-translate-x-1/2")} style={{ left: `${left(tick)}%` }}>
                  {formatFigure(xFormat, tick)}
                </span>
              ) : null,
            )}
        </div>
        <p aria-hidden className={cn(TEXT, "min-h-[1.45em] truncate text-right", AXIS)} title={ghost ? undefined : xLabel}>
          {ghost ? "" : `${xLabel} →`}
        </p>
      </figure>
    </Card>
  );
}
