import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Avatar, Pill } from "./Cell";
import { addDays, formatNumber, isoOf, parseDate, today } from "./format";
import { cn } from "../../../ui/cn";
import { OPTION, OPTION_ON, SEARCH } from "./look";
import { Popover, type Anchor } from "./Popover";
import type { TableColumn } from "./types";
import { listOf, numberKind, numericOf, optionLabel, parseText, textOf, toneOf, typeOf } from "./values";

// One editor per kind of value. Text, numbers, amounts, percents, addresses and days are typed in the cell (a day
// with a small month beside it); status, labels, people and links are picked from a list that can be searched by
// typing. Every editor hands back the parsed value; what does not parse keeps the editor open.

export type Move = "up" | "down" | "left" | "right" | null;
export type { Anchor };

type Done = (value: unknown, move: Move) => void;

// The text a value is edited as: numbers without thousands dots or signs („1234,5“), percents as percents.
export function editTextOf(value: unknown, column: TableColumn): string {
  const kind = numberKind(column);
  if (kind) {
    const number = numericOf(value);
    if (number === null) return "";
    return formatNumber(kind === "percent" ? number * 100 : number).replace(/\./g, "");
  }
  return textOf(value, column);
}

export const isPicked = (column: TableColumn) => ["status", "labels", "person", "link"].includes(typeOf(column));

const ARROWS: Record<string, Move> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

export function TextEditor({ column, initial, replace, anchor, onDone, onCancel }: { column: TableColumn; initial: string; replace: boolean; anchor: Anchor | null; onDone: Done; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  const [bad, setBad] = useState(false);
  // the month beside a day goes when the table scrolls under it; the typed day stays
  const [month, setMonth] = useState(true);
  const done = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const isDate = typeOf(column) === "date";
  const numeric = numberKind(column) !== null;

  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    const end = element.value.length;
    element.setSelectionRange(end, end);
  }, []);

  const finish = (move: Move, value?: unknown) => {
    if (done.current) return;
    const parsed = value !== undefined ? value : parseText(text, column);
    if (parsed === undefined) {
      setBad(true);
      return;
    }
    done.current = true;
    onDone(parsed, move);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      finish(event.shiftKey ? "up" : "down");
    } else if (event.key === "Tab") {
      event.preventDefault();
      finish(event.shiftKey ? "left" : "right");
    } else if (event.key === "Escape") {
      event.preventDefault();
      done.current = true;
      onCancel();
    } else if (replace && ARROWS[event.key] !== undefined) {
      event.preventDefault();
      finish(ARROWS[event.key] ?? null);
    }
  };
  return (
    <>
      <input
        ref={input}
        className={cn(
          "absolute inset-0 z-[2] box-border w-full rounded-[2px] bg-(--ui-card) px-4 text-(--ui-ink) shadow-[inset_0_0_0_2px_var(--ui-ink)] outline-none in-data-first:pl-0 in-data-first:shadow-[inset_0_0_0_2px_var(--ui-ink),-24px_0_0_var(--ui-card)] aria-invalid:shadow-[inset_0_0_0_2px_var(--ui-bad)]",
          numeric && "text-right tabular-nums",
        )}
        value={text}
        aria-label={column.label}
        aria-invalid={bad || undefined}
        inputMode={numeric ? "decimal" : typeOf(column) === "email" ? "email" : typeOf(column) === "phone" ? "tel" : undefined}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => {
          setText(event.target.value);
          setBad(false);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          // a value that does not fit is dropped when the person leaves, never saved half
          if (parseText(text, column) === undefined) {
            if (!done.current) {
              done.current = true;
              onCancel();
            }
          } else finish(null);
        }}
        onMouseDown={(event) => event.stopPropagation()}
      />
      {isDate && month && anchor && <MonthPicker anchor={anchor} day={parseDate(text) ?? null} onPick={(iso) => finish(null, iso)} onClose={(by) => by === "scroll" && setMonth(false)} />}
    </>
  );
}

const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const MONTH_STEP = "grid size-8 cursor-pointer place-items-center rounded-inner text-(--ui-muted) hover:bg-(--ui-ground)";

// A month under a day's cell: a click on a day takes it. The typed text keeps the focus, so both ways work.
function MonthPicker({ anchor, day, onPick, onClose }: { anchor: Anchor; day: string | null; onPick: (iso: string) => void; onClose: (by: "press" | "scroll") => void }) {
  const now = today();
  const [month, setMonth] = useState(() => (day ?? now).slice(0, 7));
  // a typed day turns the month to it
  const [shownDay, setShownDay] = useState(day);
  if (day !== shownDay) {
    setShownDay(day);
    if (day) setMonth(day.slice(0, 7));
  }
  const days = useMemo(() => {
    const first = `${month}-01`;
    const weekday = (new Date(`${first}T12:00:00`).getDay() + 6) % 7;
    const start = addDays(first, -weekday);
    return Array.from({ length: 42 }, (_, index) => addDays(start, index));
  }, [month]);
  const [year, monthNumber] = month.split("-").map(Number);
  const shift = (by: number) => setMonth(isoOf(new Date(year ?? 2026, (monthNumber ?? 1) - 1 + by, 1)).slice(0, 7));
  const keep = (event: { preventDefault: () => void }) => event.preventDefault();
  return (
    <Popover anchor={anchor} onClose={onClose} width={252} label="Tag wählen">
      <div className="flex h-8 items-center justify-between font-medium" onMouseDown={keep} role="presentation">
        <button type="button" className={MONTH_STEP} tabIndex={-1} aria-label="Monat davor" onClick={() => shift(-1)}>
          <ChevronLeft size={16} strokeWidth={1.75} aria-hidden />
        </button>
        <span>{`${MONTHS[(monthNumber ?? 1) - 1]} ${year}`}</span>
        <button type="button" className={MONTH_STEP} tabIndex={-1} aria-label="Monat danach" onClick={() => shift(1)}>
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 tabular-nums" onMouseDown={keep} role="presentation">
        {WEEKDAYS.map((weekday) => (
          <span key={weekday} className="py-1 text-center text-[11.5px] text-(--ui-muted)">
            {weekday}
          </span>
        ))}
        {days.map((iso) => (
          <button
            key={iso}
            type="button"
            tabIndex={-1}
            className={cn("h-[30px] cursor-pointer rounded-inner text-(--ui-ink) hover:bg-(--ui-ground)", iso.slice(0, 7) !== month && "text-(--ui-muted)", iso === now && "font-semibold", iso === day && "bg-(--ui-ink) text-(--ui-card) hover:bg-(--ui-ink)")}
            onClick={() => onPick(iso)}
          >
            {Number(iso.slice(8))}
          </button>
        ))}
      </div>
    </Popover>
  );
}

type Item = { value: string; label: string; draw: () => ReactNode };

function itemsOf(column: TableColumn): Item[] {
  const type = typeOf(column);
  if (type === "status") return (column.options ?? []).map((option) => ({ value: option.value, label: optionLabel(option), draw: () => <Pill tone={toneOf(column, option.value)}>{optionLabel(option)}</Pill> }));
  if (type === "labels") return (column.options ?? []).map((option) => ({ value: option.value, label: optionLabel(option), draw: () => <Pill tone="gray">{optionLabel(option)}</Pill> }));
  if (type === "person")
    return (column.people ?? []).map((person) => ({
      value: person.id,
      label: person.name,
      draw: () => (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Avatar name={person.name} />
          {person.name}
        </span>
      ),
    }));
  return (column.targets ?? []).map((target) => ({
    value: target.id,
    label: target.title,
    draw: () => <span>{target.title}</span>,
  }));
}

// A list to pick from, searched by typing. One value is taken at once; several are ticked one by one and written as
// they change, the list stays until Escape, Enter on nothing or a press outside.
export function PickEditor({ column, value, query: initialQuery, anchor, onDone, onCancel, onChange }: { column: TableColumn; value: unknown; query: string; anchor: Anchor; onDone: Done; onCancel: () => void; onChange: (value: unknown) => void }) {
  const many = typeOf(column) === "labels" || (typeOf(column) === "person" && Boolean(column.multiple));
  const [query, setQuery] = useState(initialQuery);
  const [chosen, setChosen] = useState<string[]>(listOf(value));
  const all = useMemo(() => itemsOf(column), [column]);
  const shown = all.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()));
  const [pointed, setLit] = useState(() => Math.max(0, shown.findIndex((item) => chosen.includes(item.value))));
  const lit = Math.min(pointed, Math.max(0, shown.length - 1));
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => input.current?.focus({ preventScroll: true }), []);

  const pick = (item: Item | undefined) => {
    if (!item) return;
    if (!many) {
      onDone(item.value, null);
      return;
    }
    const next = chosen.includes(item.value) ? chosen.filter((entry) => entry !== item.value) : [...chosen, item.value];
    setChosen(next);
    onChange(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setLit((old) => Math.min(shown.length - 1, old + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setLit((old) => Math.max(0, old - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (many && (!query || !shown.length)) onDone(chosen, null);
      else {
        pick(shown[lit]);
        if (many) setQuery("");
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (many) onDone(chosen, null);
      else onCancel();
    } else if (event.key === "Tab") {
      event.preventDefault();
      if (many) onDone(chosen, event.shiftKey ? "left" : "right");
      else onCancel();
    }
  };
  return (
    <Popover anchor={anchor} onClose={() => (many ? onDone(chosen, null) : onCancel())} width={Math.max(220, anchor.width)} label={column.label}>
      <input ref={input} className={SEARCH} value={query} placeholder="Suchen" aria-label={`${column.label} suchen`} onChange={(event) => setQuery(event.target.value)} onKeyDown={onKeyDown} />
      <div role="listbox" aria-multiselectable={many || undefined}>
        {shown.map((item, index) => {
          const on = chosen.includes(item.value);
          return (
            <button
              key={item.value}
              type="button"
              role="option"
              aria-selected={on}
              tabIndex={-1}
              className={cn(OPTION, index === lit && "bg-(--ui-ground)")}
              onMouseEnter={() => setLit(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(item)}
            >
              {item.draw()}
              {on && <Check className={OPTION_ON} size={14} strokeWidth={2} aria-hidden />}
            </button>
          );
        })}
        {!shown.length && <p className="m-0 p-2 text-(--ui-muted)">Nichts gefunden</p>}
      </div>
    </Popover>
  );
}
