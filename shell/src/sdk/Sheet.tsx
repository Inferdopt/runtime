import { Plus, Trash2 } from "lucide-react";
import { Fragment, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../ui/cn";

// A cell's offer while typing: the value it sets, what the list shows, and a quiet hint beside it.
export type SheetOffer = { value: string; label: string; hint?: string };

export type SheetColumn<Row> = {
  key: string;
  label: string;
  // px; the last column without a width takes the rest
  width?: number;
  align?: "left" | "right";
  // worked out by the system: grey and never typed into
  computed?: boolean;
  // what the cell offers while something is typed into it; choosing one sets its value
  suggest?: (typed: string, row: Row | null) => SheetOffer[];
  // how the cell reads when nobody types into it (a colour, a chip); without it the value as text
  show?: (row: Row) => ReactNode;
  // what typing starts from; without it the value as text
  text?: (row: Row) => string;
};

export type SheetGroup<Row> = { key: string; title: ReactNode; aside?: ReactNode; rows: Row[] };

export type SheetProps<Row extends { id: string }> = {
  columns: SheetColumn<Row>[];
  groups: SheetGroup<Row>[];
  // the sentence in the empty last row of a group: typing there makes a new row
  newRow?: string;
  selected?: string | null;
  // quiet rows (a changeover the system counts) are grey and never typed into
  quiet?: (row: Row) => boolean;
  // a cell of a row that holds nothing of its own in that column (a share row under its lot): never typed into
  locked?: (row: Row, key: string) => boolean;
  // rows that belong to the row above (the shares of a lot), drawn a shade lighter
  under?: (row: Row) => boolean;
  onSelect?: (row: Row) => void;
  onChange: (row: Row, key: string, value: string) => void | Promise<void>;
  // a value typed into the empty row of a group, or into a row put in before `before`
  onCreate: (group: string, key: string, value: string, before: Row | null) => void | Promise<void>;
  onDelete?: (row: Row) => void | Promise<void>;
  label: string;
};

type Line<Row> = { group: string; row: Row | null; before: Row | null; inserted?: boolean };
type Spot = { line: number; column: number };

const text = <Row,>(column: SheetColumn<Row>, row: Row | null) => (row ? (column.text?.(row) ?? String((row as Record<string, unknown>)[column.key] ?? "")) : "");
const MOVES: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

// A table that works like a spreadsheet: a cell is chosen with a click or the arrows, typing replaces what it
// holds, Enter or Tab keep it and move on, Escape lets it be. Each group ends in an empty row that becomes a new
// row as soon as something is typed into it; "+" between two rows puts one in there. Grey columns are worked out
// by the system. The sheet itself writes nothing: it says what was typed, and the screen writes it.
export function Sheet<Row extends { id: string }>({ columns, groups, newRow = "Hier tippen für eine neue Zeile", selected, quiet, locked, under, onSelect, onChange, onCreate, onDelete, label }: SheetProps<Row>) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const [offer, setOffer] = useState(0);
  const [inserting, setInserting] = useState<{ group: string; before: Row } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const editable = (column: SheetColumn<Row>, row: Row | null) => !column.computed && !(row && (quiet?.(row) || locked?.(row, column.key)));

  const lines: Line<Row>[] = groups.flatMap((group) => [
    ...group.rows.flatMap((row) => [
      ...(inserting?.group === group.key && inserting.before.id === row.id ? [{ group: group.key, row: null, before: row, inserted: true }] : []),
      { group: group.key, row, before: null },
    ]),
    { group: group.key, row: null, before: null },
  ]);
  const line = spot ? lines[spot.line] : undefined;
  const column = spot ? columns[spot.column] : undefined;
  const offers = typing !== null && column?.suggest && line ? column.suggest(typing, line.row) : [];

  // typing anew starts the offers from the top
  const begin = (value: string) => {
    setTyping(value);
    setOffer(0);
  };

  const settle = async (value: string) => {
    if (!line || !column) return;
    setTyping(null);
    if (line.row) {
      if (value !== text(column, line.row)) await onChange(line.row, column.key, value);
      return;
    }
    if (value.trim() === "") return;
    setInserting(null);
    await onCreate(line.group, column.key, value, line.before);
  };

  const move = (lineStep: number, columnStep: number) => {
    setSpot((now) => {
      const from = now ?? { line: 0, column: 0 };
      return { line: Math.min(lines.length - 1, Math.max(0, from.line + lineStep)), column: Math.min(columns.length - 1, Math.max(0, from.column + columnStep)) };
    });
  };

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!spot || !line || !column) return;
    if (typing !== null) {
      if (event.key === "Escape") {
        event.preventDefault();
        setTyping(null);
        return;
      }
      if (offers.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        setOffer((now) => (now + (event.key === "ArrowDown" ? 1 : offers.length - 1)) % offers.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const chosen = offers[offer];
        void settle(chosen ? chosen.value : typing).then(() => (event.key === "Tab" ? move(0, event.shiftKey ? -1 : 1) : move(1, 0)));
      }
      return;
    }
    const step = MOVES[event.key];
    if (step) {
      event.preventDefault();
      move(...step);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      move(0, event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      if (editable(column, line.row)) begin(text(column, line.row));
      else if (line.row) onSelect?.(line.row);
      return;
    }
    if ((event.key === "Backspace" || event.key === "Delete") && (event.metaKey || event.ctrlKey) && line.row && onDelete) {
      event.preventDefault();
      void onDelete(line.row);
      return;
    }
    if ((event.key === "Backspace" || event.key === "Delete") && line.row && editable(column, line.row)) {
      event.preventDefault();
      void onChange(line.row, column.key, "");
      return;
    }
    if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
      // typing into a grey cell of an empty row starts the row in its first column one types into
      const target = editable(column, line.row) ? spot.column : line.row ? -1 : columns.findIndex((each) => editable(each, null));
      if (target < 0) return;
      event.preventDefault();
      setSpot({ line: spot.line, column: target });
      begin(event.key);
    }
  };

  const choose = (index: number, clicked: number) => {
    const chosen = lines[index];
    const first = columns.findIndex((each) => editable(each, null));
    const columnIndex = chosen && !chosen.row && !editable(columns[clicked] as SheetColumn<Row>, null) && first >= 0 ? first : clicked;
    box.current?.focus();
    if (spot?.line === index && spot.column === columnIndex && chosen && editable(columns[columnIndex] as SheetColumn<Row>, chosen.row)) {
      begin(text(columns[columnIndex] as SheetColumn<Row>, chosen.row));
      return;
    }
    setTyping(null);
    setSpot({ line: index, column: columnIndex });
    if (chosen?.row) onSelect?.(chosen.row);
  };

  // the column a new row starts in, where its sentence stands
  const firstTyped = Math.max(0, columns.findIndex((each) => !each.computed));
  const template = columns.map((each) => (each.width ? `${each.width}px` : "minmax(160px, 1fr)")).join(" ");
  const minimum = columns.reduce((sum, each) => sum + (each.width ?? 160), 0);
  return (
    <div className="overflow-x-auto rounded-card border border-hairline bg-surface">
      {/* one focusable grid: the arrows, Enter and typing reach the chosen cell from here */}
      <div ref={box} role="grid" aria-label={label} tabIndex={0} onKeyDown={keys} className="outline-none focus-visible:ring-2 focus-visible:ring-brand-strong/30" style={{ minWidth: minimum }}>
        <div role="row" className="sticky top-0 z-[2] grid border-b border-line bg-surface-sunken text-meta font-medium text-ink-muted" style={{ gridTemplateColumns: template }}>
          {columns.map((each) => (
            <div key={each.key} role="columnheader" className={cn("truncate border-r border-hairline px-2.5 py-2 last:border-r-0", each.align === "right" && "text-right")}>
              {each.label}
            </div>
          ))}
        </div>
        {groups.map((group) => (
          <Fragment key={group.key}>
            <div role="row" className="flex items-center justify-between gap-4 border-b border-hairline bg-surface-tint px-3 py-2">
              <span className="text-body font-semibold text-ink">{group.title}</span>
              {group.aside}
            </div>
            {lines
              .map((each, at) => ({ each, at }))
              .filter(({ each }) => each.group === group.key)
              .map(({ each, at }) => {
                const empty = each.row === null;
                const mark = each.row && each.row.id === selected;
                return (
                  <div key={each.row?.id ?? `${group.key}:${each.before?.id ?? "end"}`} role="row" aria-selected={Boolean(mark)} className={cn("group/row relative grid border-b border-hairline text-body", each.row && under?.(each.row) && "bg-surface-raised", mark && "bg-note", each.row && quiet?.(each.row) && "text-ink-muted italic")} style={{ gridTemplateColumns: template }}>
                    {columns.map((cell, columnIndex) => {
                      const here = spot?.line === at && spot.column === columnIndex;
                      const typed = here && typing !== null;
                      return (
                        <div
                          key={cell.key}
                          role="gridcell"
                          tabIndex={-1}
                          aria-selected={here}
                          onMouseDown={(event) => {
                            event.preventDefault();
                            choose(at, columnIndex);
                          }}
                          className={cn(
                            "relative min-h-9 border-r border-hairline px-2.5 py-2 last:border-r-0",
                                                        // an empty or quiet row says its sentence across the empty cells beside it
                            empty || (each.row && quiet?.(each.row)) ? "overflow-visible whitespace-nowrap" : "truncate",
                            (empty || (each.row && quiet?.(each.row))) && "border-r-transparent",
                            cell.computed && "bg-surface-sunken text-ink-muted",
                            cell.align === "right" && "text-right",
                            here && "z-[1] outline outline-2 -outline-offset-2 outline-brand-strong",
                          )}
                        >
                          {typed ? (
                            <input
                              // eslint-disable-next-line jsx-a11y/no-autofocus -- typing into a cell starts here
                              autoFocus
                              aria-label={cell.label}
                              value={typing ?? ""}
                              onChange={(event) => begin(event.target.value)}
                              onBlur={() => void settle(typing ?? "")}
                              className={cn("absolute inset-0 w-full bg-surface px-2.5 text-body text-ink outline-none", cell.align === "right" && "text-right")}
                            />
                          ) : empty ? (
                            columnIndex === firstTyped && <span className="text-ink-faint">{each.inserted ? "Neue Zeile" : newRow}</span>
                          ) : (
                            (cell.show?.(each.row as Row) ?? text(cell, each.row))
                          )}
                          {typed && offers.length > 0 && (
                            <ul role="listbox" aria-label={cell.label} className="absolute top-full left-0 z-10 mt-1 max-h-64 min-w-64 overflow-y-auto rounded-card border border-line bg-surface-raised py-1 shadow-raised">
                              {offers.map((option, offerIndex) => (
                                <li
                                  key={option.value}
                                  role="option"
                                  aria-selected={offerIndex === offer}
                                  onMouseDown={(event) => {
                                    event.preventDefault();
                                    void settle(option.value);
                                  }}
                                  className={cn("flex cursor-pointer items-center justify-between gap-4 px-3 py-1.5 text-body", offerIndex === offer && "bg-note")}
                                >
                                  <span className="truncate text-ink">{option.label}</span>
                                  {option.hint && <span className="shrink-0 text-meta text-ink-muted">{option.hint}</span>}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                    {each.row && !each.inserted && !quiet?.(each.row) && !under?.(each.row) && (
                      <>
                        <button type="button" aria-label="Zeile davor einfügen" title="Zeile davor einfügen" onMouseDown={(event) => event.preventDefault()} onClick={() => setInserting({ group: group.key, before: each.row as Row })} className="absolute -top-2.5 -left-2.5 z-[3] hidden size-5 place-items-center rounded-full bg-ink text-white group-hover/row:grid touch:grid">
                          <Plus className="size-3" aria-hidden />
                        </button>
                        {onDelete && (
                          <button type="button" aria-label="Zeile löschen" title="Zeile löschen" onMouseDown={(event) => event.preventDefault()} onClick={() => void onDelete(each.row as Row)} className="absolute top-1/2 -right-0.5 z-[3] hidden size-6 -translate-y-1/2 place-items-center rounded-full text-ink-muted hover:bg-surface-tint hover:text-danger group-hover/row:grid">
                            <Trash2 className="size-3.5" aria-hidden />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}
