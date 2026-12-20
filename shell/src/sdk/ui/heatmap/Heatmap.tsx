import { useState } from "react";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { HeatmapOfDays, type HeatmapDays } from "../legacy";
import { EmptyPicture, PICTURE, useBox, valueOf } from "../plot/plot";
import { nameOf } from "../ranked";
import { formatFigure, STRONG, TEXT, type Format, type Row } from "../style";

export type HeatmapChartProps = {
  // one to four words („Wann Aufträge reinkommen“)
  title: string;
  // the rows; while they are not there yet (`undefined`) the grid is a ghost
  rows: Row[] | undefined;
  // the key of a time („2026-12-07T09:14:00“): each row counts at its weekday and hour, Mo–So down, hours across.
  // Default: none, then `row` and `column` place it
  date?: string;
  // the key that names a row's line of the grid, lines in the order they first come. Default: `row`
  row?: string;
  // the key that names a row's column, columns in the order they first come. Default: `column`
  column?: string;
  // the key of each row's figure, summed per cell; a row without it counts once. Default: `count`
  value?: string;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // what the (i) explains: what is counted, what the shades mean
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

// The new shape (`rows`), or the SDK's older one (`days`, a calendar of days, sdk/parts.tsx before the library)
export type HeatmapProps = HeatmapChartProps | HeatmapDays;

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
// at least this many hours across, from the first one with something in it
const FEWEST_HOURS = 8;
// room an hour's label needs, so labels of narrow columns are thinned out
const LABEL_PX = 30;
// five steps by a cell's share of the busiest (the punch card's ramp, designlinie „Dichte“), empty cells grey
const STEPS = ["var(--ui-heat-1)", "var(--ui-heat-2)", "var(--ui-heat-3)", "var(--ui-heat-4)", "var(--ui-heat-5)"];
// a cell at most this tall (designlinie: grid cells without text)
const CELL = "h-6 min-h-0 shrink";
const GHOST = { lines: 7, columns: 10 };

type Grid = { lines: string[]; columns: string[]; cells: number[][]; hours: boolean };

// When it is busy, as a grid of lines and columns (ported from the platform's frontend, overview-charts.tsx
// `PunchCardView`, in its colours): weekdays down and hours across from a time, or any two names of a row; the busiest
// cells deepest and named in the statement, the others paler by how much there was, empty cells grey; a cell's
// figure at the pointer or a tap.
export function Heatmap(props: HeatmapProps) {
  return "days" in props ? <HeatmapOfDays {...props} /> : <HeatmapChart {...props} />;
}

function HeatmapChart({ title, rows, date, row = "row", column = "column", value = "count", format = value === "count" ? "count" : "number", info, ghost: asked = false }: HeatmapChartProps) {
  const ghost = asked || !rows;
  const { box, width } = useBox<HTMLDivElement>();
  const [pointed, setPointed] = useState<[number, number] | null>(null);
  const grid = ghost ? ghostGrid : gridOf(rows ?? [], { date, row, column, value });
  const values = grid.cells.flat();
  const largest = Math.max(0, ...values);
  if (!ghost && largest <= 0)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const columnWord = (at: number) => (grid.hours ? `${grid.columns[at]} Uhr` : (grid.columns[at] ?? ""));
  const cellWord = ([line, at]: [number, number]) => `${grid.lines[line]} ${columnWord(at)}`;
  const busiest = grid.cells.flatMap((cells, line) => cells.map((one, at) => ({ cell: [line, at] as [number, number], value: one }))).sort((left, right) => right.value - left.value)[0];
  const named = pointed ?? busiest?.cell ?? null;
  const statement = named && (
    <>
      {pointed ? `${cellWord(named)}: ` : `Am meisten los: ${cellWord(named)} · `}
      <span className={STRONG}>{formatFigure(format, grid.cells[named[0]]?.[named[1]])}</span>
    </>
  );
  const fillOf = (one: number) => (one <= 0 ? "var(--ui-ground)" : STEPS[Math.min(STEPS.length, Math.ceil((one / largest) * STEPS.length)) - 1]);
  const every = Math.max(1, Math.ceil((grid.columns.length * LABEL_PX) / Math.max(1, width)));
  const template = { gridTemplateColumns: `repeat(${grid.columns.length}, minmax(0, 1fr))` };
  return (
    <Card title={title} statement={statement ?? ""} info={info} ghost={ghost}>
      <figure className={cn(PICTURE, "flex-row gap-2")} onPointerLeave={() => setPointed(null)}>
        <span aria-hidden className={cn(TEXT, "flex shrink-0 flex-col gap-[3px]")}>
          {grid.lines.map((line, at) => (
            <span key={at} className={cn("flex items-center", CELL, ghost && "invisible", pointed?.[0] === at && "font-semibold text-(--ui-ink)")}>
              {line}
            </span>
          ))}
        </span>
        <div ref={box} className="flex min-w-0 flex-1 flex-col">
          <div role="img" aria-label={ghost ? undefined : grid.cells.flatMap((cells, line) => cells.flatMap((one, at) => (one > 0 ? [`${cellWord([line, at])}: ${formatFigure(format, one)}`] : []))).join(", ")} className="flex min-h-0 flex-col gap-[3px]">
            {grid.cells.map((cells, line) => (
              <span key={line} className={cn("grid gap-[3px]", CELL)} style={template}>
                {cells.map((one, at) => (
                  <span
                    key={at}
                    onPointerEnter={() => !ghost && setPointed([line, at])}
                    onPointerDown={() => !ghost && setPointed([line, at])}
                    className={cn("rounded-[3px]", ghost && "ui-ghost", pointed?.[0] === line && pointed[1] === at && "ring-2 ring-(--ui-ink) ring-inset")}
                    style={{ background: ghost ? undefined : fillOf(one) }}
                  />
                ))}
              </span>
            ))}
          </div>
          <span aria-hidden className={cn(TEXT, "grid shrink-0 gap-[3px] pt-2")} style={template}>
            {grid.columns.map((name, at) => (
              <span key={at} className={cn("overflow-visible whitespace-nowrap", ghost && "invisible", pointed?.[1] === at && "font-semibold text-(--ui-ink)")}>
                {at % every === 0 || pointed?.[1] === at ? name : ""}
              </span>
            ))}
          </span>
        </div>
      </figure>
    </Card>
  );
}

const ghostGrid: Grid = { lines: WEEKDAYS, columns: Array.from({ length: GHOST.columns }, () => "00"), cells: Array.from({ length: GHOST.lines }, () => Array.from({ length: GHOST.columns }, () => 0)), hours: false };

// The rows summed into cells: by weekday and hour of `date`, or by the names of `row` and `column`.
function gridOf(rows: Row[], { date, row, column, value }: { date?: string; row: string; column: string; value: string }): Grid {
  if (date) {
    const cells = WEEKDAYS.map(() => Array.from({ length: 24 }, () => 0));
    for (const one of rows) {
      const at = new Date(String(one[date] ?? ""));
      const line = cells[(at.getDay() + 6) % 7];
      if (Number.isNaN(at.getTime()) || !line) continue;
      line[at.getHours()] = (line[at.getHours()] ?? 0) + valueOf(one, value);
    }
    const used = Array.from({ length: 24 }, (_, hour) => hour).filter((hour) => cells.some((line) => (line[hour] ?? 0) > 0));
    const first = Math.max(0, Math.min(used[0] ?? 0, 24 - FEWEST_HOURS));
    const last = Math.max(first + FEWEST_HOURS, (used.at(-1) ?? 0) + 1);
    return { lines: WEEKDAYS, columns: Array.from({ length: last - first }, (_, at) => String(first + at).padStart(2, "0")), cells: cells.map((line) => line.slice(first, last)), hours: true };
  }
  const lines: string[] = [];
  const columns: string[] = [];
  const sums = new Map<string, number>();
  for (const one of rows) {
    const [line, at] = [nameOf(one, row), nameOf(one, column)];
    if (!lines.includes(line)) lines.push(line);
    if (!columns.includes(at)) columns.push(at);
    sums.set(`${line}\u0001${at}`, (sums.get(`${line}\u0001${at}`) ?? 0) + valueOf(one, value));
  }
  return { lines, columns, cells: lines.map((line) => columns.map((at) => sums.get(`${line}\u0001${at}`) ?? 0)), hours: false };
}
