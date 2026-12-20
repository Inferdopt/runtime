import { ArrowDown, ArrowUp, Check, X } from "lucide-react";
import { useState } from "react";
import { Avatar, Pill } from "./Cell";
import { OPTION, OPTION_ON, RULE, SEARCH } from "./look";
import { parseDate, parseNumber } from "./format";
import { filterActive, type Filter, type Sort } from "./order";
import { Popover } from "./Popover";
import type { Anchor } from "./Editor";
import type { TableColumn } from "./types";
import { numberKind, optionLabel, toneOf, typeOf } from "./values";

// What a press on a column's header opens: sort up or down, and a filter that fits the type (letters, from … to,
// days, or the steps and people to keep).

export function HeaderMenu({ column, about, anchor, sort, filter, onSort, onFilter, onClose }: { column: TableColumn; about?: string; anchor: Anchor; sort: Sort; filter: Filter | undefined; onSort: (sort: Sort) => void; onFilter: (filter: Filter | undefined) => void; onClose: () => void }) {
  const sorted = sort?.key === column.key ? sort.direction : null;
  const item = (direction: "asc" | "desc", word: string, Icon: typeof ArrowUp) => (
    <button
      type="button"
      className={OPTION}
      onClick={() => {
        onSort(sorted === direction ? null : { key: column.key, direction });
        onClose();
      }}
    >
      <Icon size={14} strokeWidth={1.75} aria-hidden />
      {word}
      {sorted === direction && <Check className={OPTION_ON} size={14} strokeWidth={2} aria-hidden />}
    </button>
  );
  return (
    <Popover anchor={anchor} onClose={onClose} width={248} label={`${column.label}: sortieren und filtern`}>
      <div
        role="presentation"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") onClose();
        }}
      >
        {item("asc", "Aufsteigend", ArrowUp)}
        {item("desc", "Absteigend", ArrowDown)}
        <div className={RULE} />
        <FilterControl column={column} filter={filter} onFilter={onFilter} />
        {filterActive(filter) && (
          <button type="button" className={OPTION} onClick={() => onFilter(undefined)}>
            <X size={14} strokeWidth={1.75} aria-hidden />
            Filter aufheben
          </button>
        )}
        {about && (
          <>
            <div className={RULE} />
            <p className="m-0 px-2 pt-2 pb-1 text-meta leading-[1.45] whitespace-normal text-(--ui-muted)">{about}</p>
          </>
        )}
      </div>
    </Popover>
  );
}


// the filter's first field takes the keys as the menu opens
const focusOnMount = (element: HTMLInputElement | null) => element?.focus();

function FilterControl({ column, filter, onFilter }: { column: TableColumn; filter: Filter | undefined; onFilter: (filter: Filter | undefined) => void }) {
  const type = typeOf(column);
  if (numberKind(column)) return <RangeFilter column={column} filter={filter?.kind === "range" ? filter : undefined} onFilter={onFilter} />;
  if (type === "date") return <DaysFilter filter={filter?.kind === "days" ? filter : undefined} onFilter={onFilter} />;
  if (type === "check" || type === "status" || type === "labels" || type === "person") {
    const picked = filter?.kind === "pick" ? filter.values : [];
    const choices =
      type === "check"
        ? [
            { value: "true", draw: <span>ja</span> },
            { value: "false", draw: <span>nein</span> },
          ]
        : type === "person"
          ? (column.people ?? []).map((person) => ({
              value: person.id,
              draw: (
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Avatar name={person.name} />
                  {person.name}
                </span>
              ),
            }))
          : (column.options ?? []).map((option) => ({
              value: option.value,
              draw: type === "status" ? <Pill tone={toneOf(column, option.value)}>{optionLabel(option)}</Pill> : <span>{optionLabel(option)}</span>,
            }));
    return (
      <div role="group" aria-label={`${column.label} filtern`}>
        {choices.map((choice) => {
          const on = picked.includes(choice.value);
          return (
            <button
              key={choice.value}
              type="button"
              role="checkbox"
              aria-checked={on}
              className={OPTION}
              onClick={() => {
                const values = on ? picked.filter((value) => value !== choice.value) : [...picked, choice.value];
                onFilter(values.length ? { kind: "pick", values } : undefined);
              }}
            >
              <span className="inline-grid size-4 flex-none place-items-center text-(--ui-ramp-4)" aria-hidden>
                {on && <Check size={12} strokeWidth={2.5} />}
              </span>
              {choice.draw}
            </button>
          );
        })}
      </div>
    );
  }
  return <TextFilter filter={filter?.kind === "text" ? filter : undefined} label={column.label} onFilter={onFilter} />;
}

function TextFilter({ filter, label, onFilter }: { filter: Extract<Filter, { kind: "text" }> | undefined; label: string; onFilter: (filter: Filter | undefined) => void }) {
  return (
    <input
      className={SEARCH}
      ref={focusOnMount}
      placeholder="Enthält …"
      aria-label={`${label} enthält`}
      defaultValue={filter?.text ?? ""}
      onChange={(event) => onFilter(event.target.value.trim() ? { kind: "text", text: event.target.value } : undefined)}
    />
  );
}

function RangeFilter({ column, filter, onFilter }: { column: TableColumn; filter: Extract<Filter, { kind: "range" }> | undefined; onFilter: (filter: Filter | undefined) => void }) {
  const [min, setMin] = useState(filter?.min === null || filter?.min === undefined ? "" : String(filter.min).replace(".", ","));
  const [max, setMax] = useState(filter?.max === null || filter?.max === undefined ? "" : String(filter.max).replace(".", ","));
  const apply = (low: string, high: string) => {
    const next = { kind: "range" as const, min: parseNumber(low), max: parseNumber(high) };
    onFilter(next.min === null && next.max === null ? undefined : next);
  };
  const unit = numberKind(column) === "money" ? "€" : numberKind(column) === "percent" ? "%" : "";
  return (
    <div className="flex gap-1.5">
      <input className={SEARCH} ref={focusOnMount} inputMode="decimal" placeholder={`von ${unit}`.trim()} aria-label={`${column.label} von`} value={min} onChange={(event) => (setMin(event.target.value), apply(event.target.value, max))} />
      <input className={SEARCH} inputMode="decimal" placeholder={`bis ${unit}`.trim()} aria-label={`${column.label} bis`} value={max} onChange={(event) => (setMax(event.target.value), apply(min, event.target.value))} />
    </div>
  );
}

function DaysFilter({ filter, onFilter }: { filter: Extract<Filter, { kind: "days" }> | undefined; onFilter: (filter: Filter | undefined) => void }) {
  const [from, setFrom] = useState(filter?.from ? filter.from.split("-").reverse().join(".") : "");
  const [to, setTo] = useState(filter?.to ? filter.to.split("-").reverse().join(".") : "");
  const apply = (low: string, high: string) => {
    const next = { kind: "days" as const, from: parseDate(low), to: parseDate(high) };
    onFilter(next.from === null && next.to === null ? undefined : next);
  };
  return (
    <div className="flex gap-1.5">
      <input className={SEARCH} ref={focusOnMount} placeholder="ab" aria-label="ab Tag" value={from} onChange={(event) => (setFrom(event.target.value), apply(event.target.value, to))} />
      <input className={SEARCH} placeholder="bis" aria-label="bis Tag" value={to} onChange={(event) => (setTo(event.target.value), apply(from, event.target.value))} />
    </div>
  );
}
