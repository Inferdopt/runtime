import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router";
import { messageOf, type Field, type Grid, type GridCell, type GridPeriod, type GridRow, type GridScreen as GridSpec } from "../api";
import { copy } from "../copy";
import { addDays, mondayOf } from "../lib/calendar";
import { formatDate, formatValue, numberText, parseNumber } from "../lib/format";
import { LOAD_TEXT, loadOf, nextPeriod, periodHead, shiftPeriod, tintOf, type Load } from "../lib/grid";
import { useLoad } from "../lib/useLoad";
import { behindOf } from "../lib/where";
import { entityOf, listPath, useModule, useOrg } from "../org";
import { CreateDialog } from "../record/CreateDialog";
import { useStartCreate } from "../record/CreatePage";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { LoadProblem, Notice, SkeletonRows } from "../ui/layout";
import { useToast } from "../ui/Toast";
import { PILL, PILL_OFF, PILL_ON } from "./ListFilters";
import { ModuleBar } from "./ModuleBar";
import type { ScreenProps } from "./ModuleScreen";
import { gridRead } from "./reads";

const PERIODS: GridPeriod[] = ["week", "month"];
const LEGEND: Load[] = ["over", "full", "under"];
const SWATCH = "size-3 shrink-0 rounded-[3px]";

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

const currentOf = (period: GridPeriod) => (period === "week" ? mondayOf(today()) : `${today().slice(0, 7)}-01`);

// Records added up per row (a person, a machine, a choice) and week or month, the way a planner reads a load: the
// first column and the heads stay while the grid scrolls, the totals stand on top, and a cell is tinted by how full
// it is against its limit (red over it, green well used, amber with room left; nothing planned stays blank with a
// dashed edge). The runtime adds up only what the person may read. With `edit` a cell takes a number: it makes the
// record there, changes the only one or deletes it when emptied; a cell of several records leads to their list.
export function GridScreen({ module, name, screen }: ScreenProps<GridSpec>) {
  const org = useOrg();
  const navigate = useNavigate();
  const toast = useToast();
  const entity = entityOf(useModule(module), screen.entity);
  const [period, setPeriod] = useState<GridPeriod>(screen.period);
  const [start, setStart] = useState<string | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const startCreate = useStartCreate();
  const grid = useLoad(...gridRead(org.api, module, name, period, start));
  const field: Field = screen.value.field ? (entity.fields[screen.value.field] ?? { type: "decimal" }) : { type: "int" };
  const shown = (value: number) => formatValue(field, value) || "0";
  const editable = Boolean(screen.edit && screen.value.field && entity.can.create);
  const data = grid.data;
  const step = (by: number) => data && setStart(shiftPeriod(period, data.periods[0] ?? currentOf(period), by * Math.max(1, Math.floor(data.periods.length / 2))));

  const within = (row: GridRow, first: string) => ({ ...screen.where, [screen.rows]: row.key, [screen.date]: { gte: first, lt: nextPeriod(period, first) } });

  async function save(row: GridRow, cell: GridCell, first: string, text: string) {
    setTyping(null);
    const typed = text.trim() ? parseNumber(text) : 0;
    if (typed === null) return toast({ message: copy.grid.invalid, tone: "danger" });
    if (typed === cell.value) return;
    const value = screen.value.field ?? "";
    try {
      if (!cell.count) await org.api.create(module, screen.entity, { [screen.rows]: row.key, [screen.date]: first, [value]: String(typed) });
      else {
        const [record] = (await org.api.list(module, screen.entity, { where: within(row, first), limit: 2 })).items;
        if (!record) return grid.reload();
        if (typed) await org.api.update(module, screen.entity, record.id, { [value]: String(typed) });
        else await org.api.remove(module, screen.entity, record.id);
      }
      toast({ message: typed ? copy.grid.saved : copy.grid.removed });
    } catch (error) {
      toast({ message: messageOf(error), tone: "danger" });
    }
    grid.reload();
  }

  // a cell with records leads to them; with `edit` an empty cell or one of a single record takes a number instead
  function press(row: GridRow, cell: GridCell, first: string, key: string) {
    if (editable && row.key !== null && cell.count <= 1) return setTyping(key);
    if (editable && cell.count > 1) toast({ message: copy.grid.several(cell.count) });
    const to = cell.count ? listPath(org, module, screen.entity, behindOf(within(row, first), `${row.title}, ${periodHead(period, first).head}`)) : null;
    if (to) void navigate(to);
  }

  return (
    <>
      <ModuleBar
        module={module}
        screen={name}
        action={
          entity.can.create && (
            <Button variant="primary" data-create={screen.entity} onClick={() => startCreate(module, screen.entity) || setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              {copy.record.create(entity.label.one)}
            </Button>
          )
        }
      />
      <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-hairline px-6 py-2 narrow:px-4">
        {data && (
          <span className="flex items-baseline gap-2 whitespace-nowrap">
            <span className="text-body font-semibold text-ink">{range(data)}</span>
            <span className="text-small text-ink-muted">{days(data)}</span>
          </span>
        )}
        <span className="ml-auto flex items-center gap-2 narrow:ml-0 narrow:w-full narrow:justify-between">
          <span role="radiogroup" aria-label={copy.grid.show} className="flex items-center gap-1">
            {PERIODS.map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                data-browse
                aria-checked={option === period}
                onClick={() => {
                  setPeriod(option);
                  setStart(null);
                }}
                className={cn(PILL, option === period ? PILL_ON : PILL_OFF)}
              >
                {copy.grid.periods[option]}
              </button>
            ))}
          </span>
          <Button variant="ghost" size="icon" data-browse aria-label={copy.calendar.previous} onClick={() => step(-1)}>
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <Button variant="ghost" size="sm" data-browse onClick={() => setStart(null)}>
            {copy.calendar.today}
          </Button>
          <Button variant="ghost" size="icon" data-browse aria-label={copy.calendar.next} onClick={() => step(1)}>
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </span>
      </div>
      {grid.error ? (
        <LoadProblem error={grid.error} onRetry={grid.reload} />
      ) : !data ? (
        <SkeletonRows rows={6} className="px-6" />
      ) : !data.rows.length ? (
        <Notice title={copy.grid.empty} text={entity.fields[screen.rows]?.label ? copy.grid.emptyRows(entity.fields[screen.rows]?.label ?? "") : undefined} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <Table data={data} shown={shown} typing={typing} editable={editable} summed={Boolean(screen.value.field)} onPress={press} onSave={save} onCancel={() => setTyping(null)} />
          <Legend data={data} sum={screen.value.field ? field.label || screen.value.field : null} editable={editable} />
        </div>
      )}
      {creating && (
        <CreateDialog
          module={module}
          entityName={screen.entity}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            grid.reload();
          }}
        />
      )}
    </>
  );
}

function days(data: Grid): string {
  const first = data.periods[0];
  const last = data.periods.at(-1);
  return first && last ? `${formatDate(first)} – ${formatDate(addDays(nextPeriod(data.period, last), -1))}` : "";
}

function range(data: Grid): string {
  const first = data.periods[0];
  const last = data.periods.at(-1);
  return first && last ? `${periodHead(data.period, first).head} – ${periodHead(data.period, last).head}` : "";
}

type TableProps = {
  data: Grid;
  shown: (value: number) => string;
  typing: string | null;
  editable: boolean;
  summed: boolean;
  onPress: (row: GridRow, cell: GridCell, first: string, key: string) => void;
  onSave: (row: GridRow, cell: GridCell, first: string, text: string) => Promise<void>;
  onCancel: () => void;
};

const STICKY = "sticky left-0 z-[2] bg-surface-raised";
// the last column keeps the screen's margin on its right, as the first keeps it on the left
const LAST = "last:pr-6 narrow:last:pr-4";
const FIRST = "w-48 min-w-48 px-6 text-left narrow:w-32 narrow:min-w-32 narrow:px-4";

function Table({ data, shown, typing, editable, summed, onPress, onSave, onCancel }: TableProps) {
  const now = currentOf(data.period);
  const totals = data.periods.map((_, index) => {
    const cells = data.rows.map((row) => row.cells[index]);
    const limits = cells.map((cell) => cell?.limit);
    return {
      value: cells.reduce((sum, cell) => sum + (cell?.value ?? 0), 0),
      count: cells.reduce((sum, cell) => sum + (cell?.count ?? 0), 0),
      limit: limits.some((limit) => limit !== null && limit !== undefined) ? limits.reduce<number>((sum, limit) => sum + (limit ?? 0), 0) : null,
    };
  });
  const largest = Math.max(0, ...data.rows.flatMap((row) => row.cells.map((cell) => cell.value)));
  return (
    <div className="overflow-x-auto overscroll-x-contain">
      <table className="w-full border-separate border-spacing-0 text-small">
        <thead className="sticky top-0 z-[3] bg-surface-raised">
          <tr>
            <th scope="col" className={cn(STICKY, FIRST, "z-[4] border-b border-hairline py-2 align-bottom font-medium text-ink-muted")} />
            {data.periods.map((first) => {
              const { head, under } = periodHead(data.period, first);
              const current = first === now;
              return (
                <th key={first} scope="col" aria-current={current ? "date" : undefined} className={cn("min-w-[4.5rem] border-b border-hairline px-1 pt-2.5 pb-2 text-center font-normal", LAST)}>
                  <span className={cn("block font-semibold whitespace-nowrap", current ? "text-brand-strong" : "text-ink")}>{head}</span>
                  {under && <span className={cn("block text-meta", current ? "text-brand-strong" : "text-ink-muted")}>{under}</span>}
                </th>
              );
            })}
          </tr>
          <tr>
            <th scope="row" className={cn(STICKY, FIRST, "border-b border-line-strong py-2 font-semibold text-ink")}>
              {copy.grid.total}
            </th>
            {totals.map((total, index) => {
              const load = loadOf(total.value, total.count, total.limit);
              return (
                <td key={data.periods[index]} className={cn("border-b border-line-strong px-1 py-2 text-center whitespace-nowrap tabular-nums", LAST)}>
                  <span className={cn("block font-semibold", LOAD_TEXT[load])}>{total.count || total.value ? shown(total.value) : "–"}</span>
                  {total.limit !== null && total.limit > 0 && <span className="block text-meta text-ink-muted">{copy.grid.share(Math.round((total.value / total.limit) * 100))}</span>}
                </td>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr key={row.key ?? ""}>
              <th scope="row" className={cn(STICKY, FIRST, "border-b border-hairline py-1.5 font-normal")}>
                <span className="block truncate font-medium text-ink" title={row.title}>
                  {row.title}
                </span>
                {row.limit !== null && <span className="block truncate text-meta text-ink-muted">{copy.grid.perWeek(shown(row.limit))}</span>}
              </th>
              {row.cells.map((cell, index) => {
                const first = data.periods[index] ?? "";
                const key = `${row.key}:${first}`;
                return (
                  <td key={first} className={cn("border-b border-hairline p-1", LAST)}>
                    {typing === key ? (
                      <CellInput cell={cell} shown={shown} onSave={(text) => void onSave(row, cell, first, text)} onCancel={onCancel} label={copy.grid.cell(row.title, periodHead(data.period, first).head)} />
                    ) : (
                      <Cell row={row} cell={cell} first={first} period={data.period} shown={shown} largest={largest} editable={editable} summed={summed} onPress={() => onPress(row, cell, first, key)} />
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
}

const CELL = "flex h-12 w-full flex-col items-center justify-center rounded-inner px-1 whitespace-nowrap tabular-nums";

function Cell({ row, cell, first, period, shown, largest, editable, summed, onPress }: { row: GridRow; cell: GridCell; first: string; period: GridPeriod; shown: (value: number) => string; largest: number; editable: boolean; summed: boolean; onPress: () => void }) {
  const load = loadOf(cell.value, cell.count, cell.limit);
  const empty = load === "empty";
  // a sum of several records says how many; a count says it already
  const small = cell.limit === null ? (summed && cell.count > 1 ? copy.grid.entries(cell.count) : "") : empty ? copy.grid.free(shown(cell.limit)) : copy.grid.of(shown(cell.limit));
  const said = empty ? [copy.grid.nothing, small].filter(Boolean).join(", ") : [shown(cell.value), cell.limit ? `${copy.grid.of(shown(cell.limit))} (${Math.round((cell.value / cell.limit) * 100)} %)` : "", copy.grid.entries(cell.count)].filter(Boolean).join(", ");
  const style: CSSProperties | undefined = tintOf(load, cell.value, largest);
  const pressable = editable ? row.key !== null || cell.count > 0 : cell.count > 0;
  return (
    <button
      type="button"
      disabled={!pressable}
      onClick={onPress}
      aria-label={copy.grid.cell(row.title, periodHead(period, first).head, said)}
      data-load={load}
      style={style}
      className={cn(
        CELL,
        "press transition-[box-shadow] duration-100 disabled:cursor-default",
        empty ? "border border-dashed border-line-strong text-ink-faint" : LOAD_TEXT[load],
        pressable && (empty ? "hover:border-ink-faint hover:bg-surface-sunken" : "hover:shadow-[inset_0_0_0_1px_currentColor]"),
      )}
    >
      <span className={cn("text-body leading-tight", empty ? "font-normal" : "font-semibold")}>{empty ? "–" : shown(cell.value)}</span>
      {small && <span className={cn("text-meta leading-tight", empty ? "text-ink-faint" : "opacity-80")}>{small}</span>}
    </button>
  );
}

function CellInput({ cell, shown, label, onSave, onCancel }: { cell: GridCell; shown: (value: number) => string; label: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(cell.count ? shown(cell.value) : "");
  const input = useRef<HTMLInputElement>(null);
  // the cell just pressed turns into this input: typing goes on in it
  useEffect(() => input.current?.focus(), []);
  return (
    <input
      ref={input}
      inputMode="decimal"
      // the input's own width would widen its column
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
      className={cn(CELL, "bg-surface-raised text-center text-body font-semibold text-ink shadow-[inset_0_0_0_2px_var(--color-brand-strong)] outline-none")}
    />
  );
}

function Legend({ data, sum, editable }: { data: Grid; sum: string | null; editable: boolean }) {
  const limited = data.rows.some((row) => row.cells.some((cell) => cell.limit !== null));
  return (
    <div className="flex flex-col gap-1.5 px-6 py-3 text-meta text-ink-muted narrow:px-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span className="flex items-center gap-1.5">
          <span className={cn(SWATCH, "border border-dashed border-line-strong")} aria-hidden />
          {copy.grid.nothing}
        </span>
        {limited ? (
          LEGEND.map((load) => (
            <span key={load} className="flex items-center gap-1.5">
              <span className={SWATCH} style={tintOf(load)} aria-hidden />
              {copy.grid[load as "over" | "full" | "under"]}
            </span>
          ))
        ) : (
          <span className="flex items-center gap-1.5">
            {copy.grid.less}
            {[0.15, 0.5, 1].map((share) => (
              <span key={share} className={SWATCH} style={tintOf("plain", share, 1)} aria-hidden />
            ))}
            {copy.grid.more}
          </span>
        )}
      </div>
      <p>
        {sum ? copy.grid.sum(sum) : copy.grid.count} {editable && copy.grid.typing}
      </p>
    </div>
  );
}
