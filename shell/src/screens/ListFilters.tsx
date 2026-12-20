import { ArrowDown, ArrowUp, ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import { useRef, useState } from "react";
import type { Entity, Field, ListScreen } from "../api";
import { copy } from "../copy";
import { DateInput } from "../fields/DayInput";
import { choiceOptions, FieldPicker } from "../fields/pickers";
import { formatDate } from "../lib/format";
import { fieldPathOf } from "../lib/livePaths";
import { rangeOf, rangeText, sortOf, type ListState } from "../lib/where";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { FIELD } from "../ui/controls";
import { Picker } from "../ui/Picker";
import { Popover } from "../ui/Popover";
import { Sheet } from "../ui/Sheet";
import { useInPage } from "../sdk/host";
import { STEP, STEP_OFF, STEP_ON, TRACK } from "../sdk/ui/style";
import { useNarrow } from "../ui/width";
import type { Segments } from "./reads";

const SEARCH_WAIT_MS = 250;
const PILLS_AT_MOST = 5;
const CONTROL = "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control border px-3 text-small whitespace-nowrap press touch:h-11";
export const PILL = "h-8 rounded-full px-3 text-small whitespace-nowrap press touch:h-11 touch:px-4";
export const PILL_ON = "bg-ink font-medium text-white";
export const PILL_OFF = "text-ink-body hover:bg-surface-tint hover:text-ink touch:bg-surface-sunken";
const CONTROL_OFF = "border-hairline text-ink-body hover:border-line-strong hover:text-ink";
const CONTROL_ON = "border-ink font-medium text-ink";

type FilterProps = { module: string; name: string; field: Field; label: string; value: string; title?: string; counts?: Segments; onChange: (value: string, title?: string) => void };

export function SearchBox({ q, onSearch }: { q: string; onSearch: (q: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const timer = useRef<number>(undefined);
  const type = (text: string) => {
    setTyped(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      onSearch(text.trim());
      setTyped(null);
    }, SEARCH_WAIT_MS);
  };
  return (
    // the magnifier sits beside the text, not over it: whatever padding a browser gives a search field
    <label className={cn(FIELD, "flex h-8 w-56 shrink-0 items-center gap-2 px-2.5 focus-within:border-brand-strong narrow:w-auto narrow:min-w-0 narrow:flex-1")}>
      <Search className="size-4 shrink-0 text-ink-faint" aria-hidden />
      <input type="search" aria-label={copy.list.search} placeholder={copy.list.search} value={typed ?? q} onChange={(event) => type(event.target.value)} className="h-full min-w-0 flex-1 appearance-none bg-transparent text-small text-ink placeholder:text-ink-faint focus:outline-none [&::-webkit-search-cancel-button]:appearance-none" />
    </label>
  );
}

// The list's leading choice (its status, mostly) stands open as pills: one click, and what is chosen stays visible.
// where the list stands on a page, they are the catalog's switch, as a table's filter by its status
function ChoicePills({ field, label, value, counts, onChange }: FilterProps) {
  const inPage = useInPage();
  // on a page each step says how many it holds, as the table's switch does
  const counted = (option: string) => (counts ? (option ? (counts.by[option] ?? 0) : counts.all) : null);
  const options = [{ value: "", label: copy.list.all }, ...(field.options ?? [])];
  return (
    <div role="radiogroup" aria-label={label} className={inPage ? cn(TRACK, "shrink-0 overflow-x-auto [scrollbar-width:none]") : "flex shrink-0 items-center gap-1 narrow:flex-wrap narrow:gap-2"}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={inPage ? cn(STEP, "flex-none", option.value === value ? STEP_ON : STEP_OFF) : cn(PILL, option.value === value ? PILL_ON : PILL_OFF)}
        >
          {option.label}
          {inPage && counted(option.value) !== null && <span className="text-meta font-normal text-ink-muted tabular-nums">{counted(option.value)}</span>}
        </button>
      ))}
    </div>
  );
}

function FilterButton({ label, value, shown, open, onOpen, anchor }: { label: string; value: string; shown: string; open: boolean; onOpen: () => void; anchor: React.RefObject<HTMLButtonElement | null> }) {
  return (
    <button ref={anchor} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={onOpen} className={cn(CONTROL, "max-w-64 narrow:max-w-none narrow:justify-between", value ? CONTROL_ON : CONTROL_OFF)}>
      <span className="truncate">{value ? `${label}: ${shown}` : label}</span>
      <ChevronDown className="size-3.5 shrink-0 text-ink-muted" aria-hidden />
    </button>
  );
}

const YES_NO = [{ value: "true", label: copy.list.yes }, { value: "false", label: copy.list.no }];

function PickedFilter({ module, field, label, value, title, onChange }: FilterProps) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const pick = (picked: string, pickedTitle?: string) => {
    onChange(picked, pickedTitle);
    setOpen(false);
  };
  const options = field.type === "bool" ? YES_NO : field.type === "choice" ? choiceOptions(field) : null;
  const shown = options?.find((option) => option.value === value)?.label ?? title ?? "…";
  return (
    <>
      <FilterButton anchor={anchor} label={label} value={value} shown={shown} open={open} onOpen={() => setOpen(true)} />
      {open &&
        (options ? (
          <Picker anchor={anchor} label={label} options={options} selected={value || null} width={200} onPick={(option) => pick(option.value)} onClear={() => pick("")} onClose={() => setOpen(false)} />
        ) : (
          <FieldPicker findOnly anchor={anchor} module={module} field={{ ...field, required: false }} label={label} selected={value || null} onPick={(picked, pickedTitle) => pick(picked === null ? "" : String(picked), pickedTitle)} onClose={() => setOpen(false)} />
        ))}
    </>
  );
}

function DateLabeled({ label, value, onChange }: { label: string; value: string; onChange: (iso: string) => void }) {
  return (
    <label className="flex flex-col gap-1.5 text-small font-medium text-ink">
      {label}
      <DateInput value={value || null} onChange={(iso) => onChange(iso ?? "")} className="w-40" />
    </label>
  );
}

function DateFilter({ label, value, onChange }: FilterProps) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { from, to } = rangeOf(value);
  const shown = [from ? formatDate(from) : "", to ? formatDate(to) : ""].join(" – ").trim();
  return (
    <>
      <FilterButton anchor={anchor} label={label} value={value} shown={shown} open={open} onOpen={() => setOpen(true)} />
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} width={336} label={label}>
          <div className="flex items-end gap-3 p-3 narrow:px-4 narrow:[&>label]:flex-1 narrow:[&_input]:w-full">
            <DateLabeled label={copy.list.from} value={from} onChange={(iso) => onChange(rangeText(iso, to))} />
            <DateLabeled label={copy.list.to} value={to} onChange={(iso) => onChange(rangeText(from, iso))} />
          </div>
          {value && (
            <div className="flex justify-end border-t border-hairline bg-surface-sunken px-3 py-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
              >
                {copy.picker.clear}
              </Button>
            </div>
          )}
        </Popover>
      )}
    </>
  );
}

// The choice a list's switch stands for: its first choice filter, while it has few enough steps to stand open.
// The fields a list filters by: its own and those the address holds, but not the choice an overview's step row on the
// same page filters by (sdk/creating.tsx `steps`): the row above stands for it.
// a field the screen's own where holds to one value (`status: "geplant"`) is no filter: its other values never come
function pinned(screen: ListScreen, name: string): boolean {
  const held = screen.where?.[name];
  if (held === undefined || held === null) return false;
  if (typeof held !== "object" || Array.isArray(held)) return true;
  const ops = held as Record<string, unknown>;
  return "eq" in ops || (Array.isArray(ops.in) && ops.in.length === 1);
}

function filterNames(entity: Entity, screen: ListScreen, state: ListState, stepped: string | null): string[] {
  return [...new Set([...screen.filters, ...Object.keys(state.filters)])].filter((name) => entity.fields[name] && name !== stepped && !pinned(screen, name));
}

export function pillsOf(entity: Entity, screen: ListScreen, state: ListState, stepped: string | null): string | null {
  const names = filterNames(entity, screen, state, stepped);
  const leading = names.find((name) => entity.fields[name]?.type === "choice");
  return leading && (entity.fields[leading]?.options?.length ?? 0) <= PILLS_AT_MOST ? leading : null;
}

function filterFor(field: Field, leading: boolean): ((props: FilterProps) => React.ReactNode) | null {
  if (field.type === "choice" && leading && (field.options?.length ?? 0) <= PILLS_AT_MOST) return ChoicePills;
  if (field.type === "date" || field.type === "datetime") return DateFilter;
  if (field.type === "choice" || field.type === "bool" || field.type === "ref" || field.type === "person") return PickedFilter;
  return null;
}

// Narrow, the headings one sorts by are gone: the columns to sort by are offered with the filters.
function SortChoice({ entity, columns, sort, onSort }: { entity: Entity; columns: string[]; sort: string; onSort: (column: string) => void }) {
  const sorted = sort ? sortOf(sort) : null;
  const Arrow = sorted?.descending ? ArrowDown : ArrowUp;
  return (
    <div role="group" aria-label={copy.list.sort} className="flex flex-wrap gap-2">
      {columns.map((name) => {
        const label = entity.fields[name]?.label || name;
        const on = sorted?.field === name;
        return (
          <button key={name} type="button" aria-pressed={on} title={copy.list.sortBy(label)} onClick={() => onSort(name)} className={cn(PILL, "inline-flex items-center gap-1.5", on ? PILL_ON : PILL_OFF)}>
            {label}
            {on && <Arrow className="size-3.5" aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}

// Search and filters of a list. A filter that came with the address (from a tile, from "alle ansehen") shows here
// too, even when the screen does not declare it, so nothing narrows the list unseen. Narrow, the search has the row
// and the filters and the sorting wait behind one button that says how many filters hold.
export function ListFilters({ module, entity, screen, state, stepped, counts, titles, columns, onSearch, onFilter, onDrop, onSort }: { module: string; entity: Entity; screen: ListScreen; state: ListState; stepped: string | null; counts?: Segments; titles: Record<string, string | undefined>; columns: string[]; onSearch: (q: string) => void; onFilter: (name: string, value: string, title?: string) => void; onDrop: () => void; onSort: (column: string) => void }) {
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const names = filterNames(entity, screen, state, stepped);
  const leading = names.find((name) => entity.fields[name]?.type === "choice");
  const filters = names.map((name) => {
    const field = entity.fields[name] as Field;
    const Filter = filterFor(field, name === leading);
    // the workshop points at a filter by its field, as at the field's column
    return (
      Filter && (
        <span key={name} data-live-path={fieldPathOf(screen.entity, name)} className="inline-flex shrink-0">
          <Filter module={module} name={name} field={field} label={field.label || name} value={state.filters[name] ?? ""} title={titles[name]} counts={name === leading ? counts : undefined} onChange={(value, title) => onFilter(name, value, title)} />
        </span>
      )
    );
  });
  const carried = state.fixed && (
    <button type="button" onClick={onDrop} title={copy.list.removeFilter(copy.list.carried(state.fixed.label))} className={cn(CONTROL, CONTROL_ON)}>
      <span className="max-w-56 truncate">{copy.list.carried(state.fixed.label)}</span>
      <X className="size-3.5 shrink-0" aria-hidden />
    </button>
  );
  if (!narrow)
    return (
      // filters that do not fit beside the search go on in a second row: none is cut off out of sight
      <div role="search" className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-hairline px-(--edge) py-2.5">
        <SearchBox q={state.q} onSearch={onSearch} />
        {filters}
        {carried}
      </div>
    );
  const holding = Object.values(state.filters).filter(Boolean).length + (state.fixed ? 1 : 0);
  return (
    <div role="search" className="flex h-16 shrink-0 items-center gap-2 border-b border-hairline px-4">
      <SearchBox q={state.q} onSearch={onSearch} />
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className={cn(CONTROL, holding ? CONTROL_ON : CONTROL_OFF)}>
        <SlidersHorizontal className="size-4 shrink-0" aria-hidden />
        {holding ? copy.list.filtered(holding) : copy.list.filters}
      </button>
      {open && (
        <Sheet label={copy.list.filters} onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-5 px-4 pt-2 pb-4">
            {names.map((name, index) => {
              const field = entity.fields[name] as Field;
              return (
                filters[index] && (
                  <section key={name} className="flex flex-col gap-2">
                    <h3 className="text-meta font-medium text-ink-faint">{field.label || name}</h3>
                    {filters[index]}
                  </section>
                )
              );
            })}
            {carried && <section className="flex flex-col items-start gap-2">{carried}</section>}
            {columns.length > 1 && (
              <section className="flex flex-col gap-2">
                <h3 className="text-meta font-medium text-ink-faint">{copy.list.sort}</h3>
                <SortChoice entity={entity} columns={columns} sort={state.sort} onSort={onSort} />
              </section>
            )}
            <Button variant="primary" onClick={() => setOpen(false)} className="mt-1 w-full">
              {copy.list.done}
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
