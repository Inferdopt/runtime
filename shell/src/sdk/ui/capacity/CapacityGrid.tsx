import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type Ref } from "react";
import { mondayOf } from "../../../lib/calendar";
import { numberText, parseNumber } from "../../../lib/format";
import { cn } from "../../../ui/cn";
import { useNarrow } from "../../../ui/width";
import { Card, Empty } from "../Card";
import { More } from "../More";
import { fitToSpace } from "../space";
import { colour, formatFigure, numberOf, STRONG, textOf, type Format, type Row } from "../style";

export type CapacityGridProps = {
  // one to four words („Einsatzplanung“)
  title: string;
  // the entries, each in one cell; while they are not there yet (`undefined`) the grid is a ghost
  rows: Row[] | undefined;
  // the key whose value names a line (a person, a machine, a site); a reference is written by its title
  row: string;
  // the key whose value names a column: an ISO day stands for its week or month (`period`)
  column: string;
  // the key whose figures are added up in a cell; without it the entries are counted
  value?: string;
  // what a column of days is. Default: `week`
  period?: "week" | "month";
  // every column in its order, also those without entries (the next twelve weeks); else those in `data`
  columns?: string[];
  // how much fits in one cell: one figure for every line, or one per line (by its name)
  limit?: number | Record<string, number>;
  // the column that is now, written in blue. Default: the one that holds today
  current?: string;
  // how figures are written. Default: `number`, or `count` without `value`
  format?: Format;
  // makes cells typeable: called with the line, the column (its first day) and the typed figure, null when emptied
  onChange?: (line: string, column: string, value: number | null) => void;
  // what the (i) explains besides the colours: where the figures come from
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

// a ghost without columns or lines of its own has these many
const GHOST_COLUMNS = 8;
const GHOST_LINES = 5;
// a view card is this tall at most (tokens.json `height.view-card`); lines that do not fit go behind „+N weitere“, and
// the line that says so takes this much
const VIEW_PX = 704;
const MORE_PX = 24;

// How full a cell is against its limit (ported from module-platform shell, lib/grid.ts): over it, well used (80 to
// 100 %), room left, or nothing planned; without a limit only its value, drawn the stronger the more it holds.
type Load = "over" | "full" | "under" | "empty" | "plain";
const FULL_FROM = 0.8;
const loadOf = (value: number, count: number, limit: number | null): Load => {
  if (!count && !value) return "empty";
  if (!limit || limit <= 0) return "plain";
  const share = value / limit;
  return share > 1 ? "over" : share >= FULL_FROM ? "full" : "under";
};
const LOAD_TEXT: Record<Load, string> = { over: "text-(--ui-bad-text)", full: "text-(--ui-good-text)", under: "text-(--ui-warn-text)", empty: "text-(--ui-muted)", plain: "text-(--ui-ink)" };
const MIXED: Record<"over" | "full" | "under", [string, number]> = { over: [colour.bad, 15], full: [colour.good, 14], under: [colour.warn, 12] };
const tintOf = (load: Load, value = 0, largest = 0): CSSProperties | undefined => {
  if (load === "empty") return undefined;
  const [tone, share] = load === "plain" ? [colour.now, largest > 0 ? Math.round(5 + 17 * (value / largest)) : 5] : MIXED[load];
  return { backgroundColor: `color-mix(in srgb, ${tone} ${share}%, transparent)` };
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;
const MONTH = new Intl.DateTimeFormat("de-DE", { month: "short", year: "2-digit", timeZone: "UTC" });
const today = () => new Date().toISOString().slice(0, 10);
const firstOf = (period: "week" | "month", key: string) => (!ISO_DAY.test(key) ? key : period === "week" ? mondayOf(key.slice(0, 10)) : `${key.slice(0, 7)}-01`);

// ISO 8601: the week that holds the year's first Thursday is week 1.
function weekNumber(day: string): number {
  const date = new Date(`${day}T12:00:00Z`);
  const thursday = new Date(date.getTime() + (3 - ((date.getUTCDay() + 6) % 7)) * 86_400_000);
  const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  return 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / 86_400_000 / 7 - (3 - ((firstThursday.getUTCDay() + 6) % 7)) / 7);
}

// A column's head: „KW 50“ over „07.12.“, a month as „Dez. 26“, anything else as it is.
function headOf(period: "week" | "month", key: string): { head: string; under: string } {
  if (!ISO_DAY.test(key)) return { head: key, under: "" };
  if (period === "month") return { head: MONTH.format(new Date(`${key}T12:00:00Z`)), under: "" };
  return { head: `KW ${weekNumber(key)}`, under: `${key.slice(8, 10)}.${key.slice(5, 7)}.` };
}

type Cell = { value: number; count: number; limit: number | null };
type Line = { key: string; limit: number | null; cells: Cell[] };

// Entries added up per line (a person, a machine) and week or month, the way a planner reads a load (ported from
// module-platform shell, screens/GridScreen.tsx): the lines' names stay while the grid scrolls sideways, the totals
// stand on top, a cell is tinted by how full it is against its limit (red over it, green well used, amber with room
// left; nothing planned stays blank with a dashed edge). With `onChange` a cell takes a typed figure.
export function CapacityGrid({ title, rows, row, column, value, period = "week", columns, limit, current, format = value ? "number" : "count", onChange, info, ghost: asked = false }: CapacityGridProps) {
  const [typing, setTyping] = useState<string | null>(null);
  // how many lines fit in a view card, with and without „+N weitere“ under them: measured from the grid's place in the
  // card and its rows; all until measured
  const [fit, setFit] = useState({ all: Infinity, some: Infinity });
  const frame = useRef<HTMLDivElement>(null);
  const narrow = useNarrow();
  const ghost = asked || !rows;
  const entries = rows ?? [];
  const keys = (columns ?? [...new Set(entries.map((one) => textOf(one, column)))].sort()).map((key) => firstOf(period, key));
  const order = [...new Set(keys)];
  const limitOf = (line: string) => (typeof limit === "number" ? limit : (limit?.[line] ?? null));
  const lines: Line[] = [];
  for (const one of entries) {
    const key = textOf(one, row);
    const at = order.indexOf(firstOf(period, textOf(one, column)));
    if (at < 0) continue;
    let line = lines.find((each) => each.key === key);
    if (!line) {
      line = { key, limit: limitOf(key), cells: order.map(() => ({ value: 0, count: 0, limit: limitOf(key) })) };
      lines.push(line);
    }
    const cell = line.cells[at] as Cell;
    cell.value += value ? numberOf(one[value]) : 1;
    cell.count += 1;
  }
  const now = current ? firstOf(period, current) : firstOf(period, today());
  const totals = order.map((_, index) => {
    const cells = lines.map((line) => line.cells[index] as Cell);
    const limited = cells.some((cell) => cell.limit !== null);
    return { value: cells.reduce((sum, cell) => sum + cell.value, 0), count: cells.reduce((sum, cell) => sum + cell.count, 0), limit: limited ? cells.reduce((sum, cell) => sum + (cell.limit ?? 0), 0) : null };
  });
  const largest = Math.max(0, ...lines.flatMap((line) => line.cells.map((cell) => cell.value)));
  const shown = (figure: number) => formatFigure(format, figure);
  const nowAt = order.indexOf(now);
  const nowTotal = totals[nowAt >= 0 ? nowAt : 0];
  const statement = nowTotal && (
    <>
      {`${headOf(period, order[nowAt >= 0 ? nowAt : 0] ?? "").head}: `}
      <span className={STRONG}>{nowTotal.limit ? `${shown(nowTotal.value)} von ${shown(nowTotal.limit)} · ${Math.round((nowTotal.value / nowTotal.limit) * 100)} %` : shown(nowTotal.value)}</span>
    </>
  );
  // the busiest lines of the current column first: what is over its limit or nearly full is what to look at
  const busy = (line: Line) => {
    const cell = line.cells[nowAt >= 0 ? nowAt : 0];
    return cell ? cell.value / (cell.limit || largest || 1) : 0;
  };
  const { shown: standing, hidden } = fitToSpace(lines, lines.length <= fit.all ? lines.length : fit.some, busy);
  useLayoutEffect(() => {
    const element = frame.current;
    const card = element?.closest("section");
    const line = element?.querySelector("tbody tr");
    if (!element || !card || !line) return;
    const look = getComputedStyle(card);
    const room = VIEW_PX - (element.getBoundingClientRect().top - card.getBoundingClientRect().top) - parseFloat(look.paddingBottom) - parseFloat(look.borderBottomWidth) - (element.querySelector("thead")?.getBoundingClientRect().height ?? 0);
    const height = line.getBoundingClientRect().height;
    const all = Math.max(1, Math.floor(room / height));
    const some = Math.max(1, Math.floor((room - MORE_PX) / height));
    setFit((old) => (old.all === all && old.some === some ? old : { all, some }));
  }, [narrow, ghost, lines.length]);
  const limited = lines.some((line) => line.limit !== null);
  const explained = [info, limited ? "Rot: über 100 %. Grün: 80 bis 100 %. Braun: unter 80 %. Gestrichelt: nichts geplant." : "Je kräftiger das Blau, desto mehr steht im Feld.", onChange ? "Tipp auf ein Feld und gib eine Zahl ein; leer gemacht, ist der Eintrag weg." : ""].filter(Boolean).join(" ");

  // the grid of `some` lines under the heads and the totals of all
  const grid = (some: Line[], ref?: Ref<HTMLDivElement>) => (
    <div ref={ref} className="-mx-7 overflow-x-auto overscroll-x-contain narrow:-mx-4">
      <table className="w-full border-separate border-spacing-0 text-small">
        <thead>
          <tr>
            <th scope="col" className={cn(STICKY, FIRST, "border-b border-(--ui-line) py-2")} />
            {order.map((key) => {
              const { head, under } = headOf(period, key);
              const isNow = key === now;
              return (
                <th key={key} scope="col" aria-current={isNow ? "date" : undefined} className={cn("min-w-[4.5rem] border-b border-(--ui-line) px-1 pt-1 pb-2 text-center font-normal", LAST)}>
                  <span className={cn("block font-semibold whitespace-nowrap", isNow ? "text-(--ui-ramp-4)" : "text-(--ui-ink)")}>{head}</span>
                  {under && <span className={cn("block", isNow ? "text-(--ui-ramp-4)" : "text-(--ui-muted)")}>{under}</span>}
                </th>
              );
            })}
          </tr>
          <tr>
            <th scope="row" className={cn(STICKY, FIRST, "border-b border-(--ui-line-strong) py-2 font-semibold text-(--ui-ink)")}>
              Zusammen
            </th>
            {totals.map((total, index) => (
              <td key={order[index]} className={cn("border-b border-(--ui-line-strong) px-1 py-2 text-center whitespace-nowrap tabular-nums", LAST)}>
                <span className={cn("block font-semibold", LOAD_TEXT[loadOf(total.value, total.count, total.limit)])}>{total.count || total.value ? shown(total.value) : "–"}</span>
                {total.limit !== null && total.limit > 0 && <span className="block text-(--ui-muted)">{`${Math.round((total.value / total.limit) * 100)} %`}</span>}
              </td>
            ))}
          </tr>
        </thead>
        <tbody>
          {some.map((line) => (
            <tr key={line.key}>
              <th scope="row" className={cn(STICKY, FIRST, "border-b border-(--ui-line) py-1.5 font-normal")}>
                <span className="block truncate font-medium text-(--ui-ink)" title={line.key}>
                  {line.key}
                </span>
                {line.limit !== null && <span className="block truncate text-(--ui-muted)">{`${shown(line.limit)} je ${period === "week" ? "Woche" : "Monat"}`}</span>}
              </th>
              {line.cells.map((cell, index) => {
                const key = `${line.key}:${order[index]}`;
                const said = `${line.key}, ${headOf(period, order[index] ?? "").head}`;
                return (
                  <td key={key} className={cn("border-b border-(--ui-line) p-1", LAST)}>
                    {typing === key ? (
                      <CellInput
                        cell={cell}
                        shown={shown}
                        label={said}
                        onCancel={() => setTyping(null)}
                        onSave={(text) => {
                          setTyping(null);
                          const typed = text.trim() ? parseNumber(text) : null;
                          if (typed !== cell.value && (typed !== null || cell.count)) onChange?.(line.key, order[index] ?? "", typed);
                        }}
                      />
                    ) : (
                      <CellButton cell={cell} said={said} shown={shown} largest={largest} onPress={onChange ? () => setTyping(key) : undefined} />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <Card title={title} statement={statement ?? ""} info={explained} ghost={ghost}>
      {ghost ? (
        <Ghost columns={order.length || GHOST_COLUMNS} lines={lines.length || GHOST_LINES} />
      ) : !lines.length ? (
        <Empty height={160} />
      ) : (
        <>
          {grid(standing, frame)}
          <More hidden={hidden} title={title} all={() => <div className="px-3 narrow:px-0">{grid(lines)}</div>} />
        </>
      )}
    </Card>
  );
}

// The grid's shape with nothing in it: heads and names as grey boxes, every cell a grey field of a cell's size.
function Ghost({ columns, lines }: { columns: number; lines: number }) {
  const box = <span className="ui-ghost-text inline-block w-10">&nbsp;</span>;
  return (
    <div aria-hidden className="-mx-7 overflow-hidden narrow:-mx-4">
      <table className="w-full border-separate border-spacing-0 text-small">
        <thead>
          <tr>
            <th className={cn(STICKY, FIRST, "border-b border-(--ui-line) py-2")} />
            {Array.from({ length: columns }, (_, index) => (
              <th key={index} className={cn("min-w-[4.5rem] border-b border-(--ui-line) px-1 pt-1 pb-2 text-center font-normal", LAST)}>
                <span className="block">{box}</span>
                <span className="block">&nbsp;</span>
              </th>
            ))}
          </tr>
          <tr>
            <th className={cn(STICKY, FIRST, "border-b border-(--ui-line-strong) py-2")}>
              <span className="ui-ghost-text inline-block w-20">&nbsp;</span>
            </th>
            {Array.from({ length: columns }, (_, index) => (
              <td key={index} className={cn("border-b border-(--ui-line-strong) px-1 py-2 text-center", LAST)}>
                <span className="block">{box}</span>
                <span className="block">&nbsp;</span>
              </td>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: lines }, (_, line) => (
            <tr key={line}>
              <th className={cn(STICKY, FIRST, "border-b border-(--ui-line) py-1.5 font-normal")}>
                <span className="block">
                  <span className="ui-ghost-text inline-block w-28">&nbsp;</span>
                </span>
                <span className="block">&nbsp;</span>
              </th>
              {Array.from({ length: columns }, (_, index) => (
                <td key={index} className={cn("border-b border-(--ui-line) p-1", LAST)}>
                  <span className={cn(CELL, "ui-ghost")} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const STICKY = "sticky left-0 z-[2] bg-(--ui-card)";
// the first and last column keep the card's margin, as the rest of the card does
const LAST = "last:pr-7 narrow:last:pr-4";
const FIRST = "w-44 min-w-44 pl-7 pr-3 text-left narrow:w-32 narrow:min-w-32 narrow:pl-4";
const CELL = "flex h-12 w-full flex-col items-center justify-center rounded-inner px-1 whitespace-nowrap tabular-nums";

function CellButton({ cell, said, shown, largest, onPress }: { cell: Cell; said: string; shown: (value: number) => string; largest: number; onPress?: () => void }) {
  const load = loadOf(cell.value, cell.count, cell.limit);
  const empty = load === "empty";
  const small = cell.limit === null ? "" : empty ? `${shown(cell.limit)} frei` : `von ${shown(cell.limit)}`;
  return (
    <button
      type="button"
      disabled={!onPress}
      onClick={onPress}
      aria-label={`${said}: ${empty ? "nichts geplant" : shown(cell.value)}${small ? `, ${small}` : ""}`}
      style={tintOf(load, cell.value, largest)}
      className={cn(CELL, "press transition-[box-shadow] duration-100 disabled:cursor-default", empty ? "border border-dashed border-(--ui-line-strong) text-(--ui-muted)" : LOAD_TEXT[load], onPress && (empty ? "hover:bg-(--ui-ground)" : "hover:shadow-[inset_0_0_0_1px_currentColor]"))}
    >
      <span className={cn("leading-tight", empty ? "font-normal" : "font-semibold")}>{empty ? "–" : shown(cell.value)}</span>
      {small && <span className={cn("leading-tight", empty && "text-(--ui-muted)")}>{small}</span>}
    </button>
  );
}

function CellInput({ cell, shown, label, onSave, onCancel }: { cell: Cell; shown: (value: number) => string; label: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(cell.count ? shown(cell.value) : "");
  const input = useRef<HTMLInputElement>(null);
  // the cell just pressed turns into this input: typing goes on in it
  useEffect(() => input.current?.focus(), []);
  return (
    <input
      ref={input}
      inputMode="decimal"
      size={1}
      aria-label={label}
      value={text}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setText(numberText(event.target.value))}
      onBlur={() => onSave(text)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") onCancel();
      }}
      className={cn(CELL, "bg-(--ui-card) text-center font-semibold text-(--ui-ink) shadow-[inset_0_0_0_2px_var(--ui-ramp-4)] outline-none")}
    />
  );
}

