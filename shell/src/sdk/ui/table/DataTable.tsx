import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ActiveCell, CELL_PX, CellValue } from "./Cell";
import { parseTSV, toTSV } from "./clipboard";
import { cn } from "../../../ui/cn";
import { PartContext } from "../basics";
import { editTextOf, isPicked, PickEditor, TextEditor, type Move } from "./Editor";
import { fitWidth, grows, PAD, spread } from "./fit";
import { formatNumber } from "./format";
import { forgetWidths, textWidth } from "./lines";
import { GhostGrid } from "./Ghost";
import { HeaderMenu } from "./HeaderMenu";
import { TypeIcon } from "./icons";
import { filterActive, rowPasses, useOrder, type Filter, type Filters, type Sort } from "./order";
import { CELL, FILLER, FIRST, FOCUS, FOOT_CELL, FOOT_EDGE, FOOT_ROW, GHOST_BOX, GUTTER, GUTTER_NARROW, HEADER_CELL, HEADER_ROW, HOVERED, INK, LINK, PINNED_EDGE, RANGED, RIGHT, ROW, ROW_ACTION as ACTION, STATEMENT } from "./look";
import { STEP, STEP_OFF, STEP_ON, TITLE, TRACK } from "../style";
import { anchorOf, InfoTip, type Anchor } from "./Popover";
import { columnAccess, headerInfo, ownerFieldOf, rowEditable } from "./rights";
import type { Access, DataTableProps, Row, TableColumn } from "./types";
import { useVirtualRows } from "./virtual";
import { defaultTotal, isEmpty, isRightAligned, numberKind, numericOf, optionLabel, parseText, textOf, totalText, typeOf, valueOf, formatNumberValue } from "./values";

// A table that feels like Excel and looks like the shell's list (ListScreen.tsx and TableCells.tsx on
// proto/workshop-overhaul, the look of 9./10.12.): cells to select and ranges to drag or extend with Shift,
// arrows, Tab, Enter or typing to change a value, Escape to leave, Cmd/Ctrl+Z to go back, ranges copied and pasted as
// Excel and Google Sheets do, columns to widen, sorted and filtered, the header and the first column staying put, a
// footer with the count and the sums. On the card, as every part has them, the title and, for the first status, its
// switch with counts. It only shows: rows and columns come in, every change goes out through the callbacks, and what
// the rights do not allow cannot be changed.

const ROW_PX = 40;
// the table's height when nothing says it, and what its title, header row and foot take of it
const TALLEST = 704;
const OWN_PX = 152;
const HEAD_PX = 36;
const FOOT_PX = 40;
// a sideways track fades over this many px where more stands beyond its edge
const FADE = 32;
const MIN_WIDTH = 64;
// a row's steps at its end: measured on the first rows, as the columns are
const ACTIONS_SAMPLE = 300;
const ACTION_PX = 13;
const ACTION_PAD = 20 + 6;

type Pos = { r: number; c: number };
// `id`: the row the active cell stood in when it was chosen, so the choice moves with its row when the order changes
type Selection = { a: Pos; b: Pos; rows?: boolean; id?: string };
// the row by its id (NEW for the empty last row), so the editor stays with its entry while rows move or scroll away;
// `anchor` is where the cell stands on the screen, once it is drawn; `settle`: the table scrolls to the cell first
type Editing = { id: string; c: number; replace: boolean; initial: string; anchor: Anchor | null; settle: boolean };
type Shown = { column: TableColumn; access: Access };

// „stunden * satz * (1 - rabatt)“ in the words of the headers: „Stunden × Stundensatz × (1 − Rabatt)“
const formulaWords = (column: TableColumn, columns: Map<string, TableColumn>) =>
  column.formula
    ?.replace(/[A-Za-z_][A-Za-z0-9_]*/g, (name) => columns.get(name)?.label ?? name)
    .replace(/\*/g, "×")
    .replace(/ - /g, " − ");

type Step = { changes: { id: string; field: string; before: unknown }[]; deleted: Row[]; known: Set<string> | null };

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const blank = (column: TableColumn) => parseText("", column);
// no rows while they are on their way, the same array on every draw
const NONE: Row[] = [];
const NEW = "new";

export function DataTable({
  title,
  statement,
  info,
  rows: given,
  columns,
  rowKey = "id",
  noun = ["Eintrag", "Einträge"],
  rights,
  ghost: asked = false,
  height: givenHeight,
  onChange,
  onCreate,
  onDelete,
  onOpen,
  tone,
  actions,
}: DataTableProps) {
  const ghost = asked || !given;
  // in a page's part that fills, the table takes the height left there; in another part it is as tall as its rows
  const part = useContext(PartContext);
  const fills = givenHeight === undefined && Boolean(part?.fill);
  const height = givenHeight ?? (part ? Math.min(TALLEST, OWN_PX + Math.max(3, given?.length ?? 3) * ROW_PX) : TALLEST);
  // a row worked out in code may come without its key: its place names it, or every such row were the same one
  const rows = useMemo(() => {
    const all = given ?? NONE;
    return all.every((row) => row[rowKey] != null) ? all : all.map((row, place) => (row[rowKey] == null ? { ...row, [rowKey]: `#${place}` } : row));
  }, [given, rowKey]);
  const canWrite = Boolean(onChange);
  const canCreate = (rights?.create ?? true) && Boolean(onCreate);
  const canDelete = (rights?.delete ?? true) && Boolean(onDelete);

  const card = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const sink = useRef<HTMLTextAreaElement>(null);

  // narrow cards (a phone) keep the first column small, so there is room to scroll the rest past it
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const element = card.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setNarrow(element.clientWidth < 640));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // the row numbers stand in the card's left padding (20 px as every card's, 16 on a phone); they show only for the row
  // under the pointer or a chosen one
  const gutter = narrow ? 16 : 20;

  // the widths are measured in the page's font: once it is there, again
  const [fonts, setFonts] = useState(0);
  useEffect(() => {
    let live = true;
    const again = () => {
      if (!live) return;
      forgetWidths();
      setFonts((count) => count + 1);
    };
    void document.fonts?.ready.then(again);
    // a face that comes later (a weight first drawn after the table)
    document.fonts?.addEventListener?.("loadingdone", again);
    return () => {
      live = false;
      document.fonts?.removeEventListener?.("loadingdone", again);
    };
  }, []);

  const byKey = useMemo(() => new Map(columns.map((column) => [column.key, column])), [columns]);
  const shown: Shown[] = useMemo(() => columns.map((column) => ({ column, access: columnAccess(column, rights, canWrite) })).filter((entry) => entry.access !== "hidden"), [columns, rights, canWrite]);

  // each column as wide as its content needs (fit.ts), measured once there are rows; a typed word does not move them
  const hasRows = rows.length > 0;
  const fitted = useMemo(
    () => new Map(columns.map((column, index) => [column.key, fitWidth(column, index === 0, hasRows ? rows : [], byKey)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns, hasRows, fonts],
  );
  // numbers follow their values: a sum a typed amount makes wider is never cut
  const counted = useMemo(
    () => new Map(columns.flatMap((column, index) => (numberKind(column) ? [[column.key, fitWidth(column, index === 0, rows, byKey)] as const] : []))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns, rows, byKey, fonts],
  );
  const [widths, setWidths] = useState<Record<string, number>>({});
  // the room the columns stand in; where they need less, the columns of words share what is over (fit.ts `spread`)
  const frame = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const element = scroller.current ?? frame.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setRoom(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ghost]);
  // a row's steps stand at its end, in room the columns leave them
  const offered = actions && !ghost ? rows.slice(0, ACTIONS_SAMPLE).map((row) => actions(row)) : [];
  const actionsWidth = Math.max(0, ...offered.map((list) => list.reduce((sum, one) => sum + textWidth(one.label, ACTION_PX, 500) + ACTION_PAD, 0))) + (offered.some((list) => list.length) ? PAD : 0);
  const sized = useMemo(() => {
    const fits = shown.map(({ column }, index) => {
      const width = Math.max(fitted.get(column.key) ?? 120, counted.get(column.key) ?? 0);
      return widths[column.key] ?? (index === 0 && narrow ? Math.min(width, 148) : width);
    });
    return spread(
      fits,
      room - gutter - actionsWidth,
      shown.map(({ column }) => grows(column)),
      shown.map(({ column }) => column.key in widths),
    );
  }, [shown, fitted, counted, widths, narrow, room, gutter, actionsWidth]);
  const widthOf = useCallback((index: number) => sized[index] ?? MIN_WIDTH, [sized]);
  const lefts = useMemo(() => sized.map((_, index) => gutter + sized.slice(0, index).reduce((sum, width) => sum + width, 0)), [sized, gutter]);

  const [sort, setSort] = useState<Sort>(null);
  const [filters, setFilters] = useState<Filters>({});
  const order = useOrder(rows, rowKey, byKey, sort, filters);
  const rowById = useMemo(() => new Map(rows.map((row) => [String(row[rowKey]), row])), [rows, rowKey]);
  const count = order.length;
  const lines = count + (canCreate && !ghost ? 1 : 0);
  const filtered = Object.values(filters).some(filterActive);

  const [chosen, setChosen] = useState<Selection | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [menu, setMenu] = useState<{ key: string; anchor: Anchor } | null>(null);
  const [focused, setFocused] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const noteTimer = useRef(0);
  const say = useCallback((text: string) => {
    setNote(text);
    window.clearTimeout(noteTimer.current);
    noteTimer.current = window.setTimeout(() => setNote(null), 3200);
  }, []);
  useEffect(() => () => window.clearTimeout(noteTimer.current), []);

  // a selection outside the table after rows or columns went away moves back inside
  const lastCol = shown.length - 1;
  const clampPos = useCallback((pos: Pos): Pos => ({ r: Math.max(0, Math.min(lines - 1, pos.r)), c: Math.max(0, Math.min(lastCol, pos.c)) }), [lines, lastCol]);
  const sel = chosen && lines > 0 && lastCol >= 0 ? { ...chosen, a: clampPos(chosen.a), b: clampPos(chosen.b) } : null;

  // a new sort or filter says nothing of what was said before it
  const [heard, setHeard] = useState({ sort, filters });
  if (heard.sort !== sort || heard.filters !== filters) {
    setHeard({ sort, filters });
    setNote(null);
  }

  const rowAt = (r: number): Row | null => (r < count ? (rowById.get(order[r] as string) ?? null) : null);
  const idAt = (r: number) => (r < count ? (order[r] as string) : NEW);
  const indexOf = (id: string) => (id === NEW ? count : order.indexOf(id));
  const setSel = (next: Selection | null) => setChosen(next && { ...next, id: idAt(next.a.r) });

  // a sort, a filter or rows changed by others move the chosen row: the choice goes with it (a range keeps its shape);
  // a row a filter hides takes the choice with it; where a row was deleted the choice stays in its place
  if (chosen?.id && chosen.id !== NEW && idAt(chosen.a.r) !== chosen.id) {
    const now = order.indexOf(chosen.id);
    const shift = now - chosen.a.r;
    if (now >= 0) setChosen({ ...chosen, a: { r: now, c: chosen.a.c }, b: { r: chosen.b.r + shift, c: chosen.b.c } });
    else if (rowById.has(chosen.id)) setChosen(null);
    else setChosen({ ...chosen, id: idAt(Math.min(chosen.a.r, Math.max(0, lines - 1))) });
  }
  // the row being edited, where it stands now; gone (a filter, deleted by someone), its editor closes
  const editRow = editing ? indexOf(editing.id) : -1;
  if (editing && editRow < 0) setEditing(null);
  const valueAt = (r: number, c: number) => {
    const row = rowAt(r);
    const entry = shown[c];
    return row && entry ? valueOf(row, entry.column, byKey) : null;
  };
  const editable = (r: number, c: number) => {
    const entry = shown[c];
    if (!entry || entry.access !== "edit") return false;
    if (r >= count) return canCreate;
    const row = rowAt(r);
    return row !== null && rowEditable(row, rights);
  };
  const ownRow = (r: number) => {
    const row = rowAt(r);
    return row !== null && rowEditable(row, rights);
  };

  const range = sel ? { r0: Math.min(sel.a.r, sel.b.r), r1: Math.max(sel.a.r, sel.b.r), c0: Math.min(sel.a.c, sel.b.c), c1: Math.max(sel.a.c, sel.b.c) } : null;

  // ---- writing ------------------------------------------------------------------------------------------------

  // ---- undo: every change, paste, clear, add and delete is one step back with Cmd/Ctrl+Z ------------------------

  const history = useRef<Step[]>([]);
  const batch = useRef<Step | null>(null);
  const record = (part: Partial<Step>) => {
    const step = batch.current ?? { changes: [], deleted: [], known: null };
    if (part.changes) step.changes.push(...part.changes);
    if (part.deleted) step.deleted.push(...part.deleted);
    if (part.known && !step.known) step.known = part.known;
    if (!batch.current) history.current.push(step);
  };
  // the writes inside `run` undo as one step
  const together = (run: () => void) => {
    batch.current = { changes: [], deleted: [], known: null };
    try {
      run();
    } finally {
      const step = batch.current;
      batch.current = null;
      if (step && (step.changes.length || step.deleted.length || step.known)) history.current.push(step);
    }
  };
  const undo = () => {
    const step = history.current.pop();
    if (!step) {
      say("Nichts zum Rückgängigmachen.");
      return;
    }
    for (const change of [...step.changes].reverse()) onChange?.(change.id, change.field, change.before);
    if (step.known) {
      const known = step.known;
      const made = rows.map((row) => String(row[rowKey])).filter((id) => !known.has(id));
      if (made.length) onDelete?.(made);
    }
    for (const row of step.deleted) onCreate?.(row);
    say("Rückgängig gemacht");
  };

  const create = (values: Row) => {
    record({ known: new Set(rows.map((row) => String(row[rowKey]))) });
    onCreate?.(values);
  };

  const write = (r: number, c: number, value: unknown) => {
    const entry = shown[c];
    if (!entry) return;
    if (r >= count) {
      if (!isEmpty(value) && value !== false) create({ [entry.column.key]: value });
      return;
    }
    const id = order[r];
    if (id === undefined || same(valueAt(r, c), value)) return;
    record({ changes: [{ id, field: entry.column.key, before: rowAt(r)?.[entry.column.key] ?? null }] });
    onChange?.(id, entry.column.key, value);
  };

  const whyNot = (r: number, c: number) => {
    const entry = shown[c];
    if (!entry) return;
    if (typeOf(entry.column) === "formula") say(`„${entry.column.label}“ wird berechnet.`);
    else if (!canWrite) say("Diese Tabelle ist nur zum Lesen.");
    else if (entry.access === "read") say(`„${entry.column.label}“ ist für dich nur lesbar.`);
    else if (r >= count) say(`Neue ${noun[1]} legt deine Rolle nicht an.`);
    else if (isEmpty(rowAt(r)?.[ownerFieldOf(rights)])) say("Bei dieser Zeile steht nicht, wer sie angelegt hat. Du kannst sie lesen.");
    else say("Diese Zeile hat jemand anderes angelegt. Du kannst sie lesen.");
  };

  const focusSink = () => sink.current?.focus({ preventScroll: true });

  // scrolls the cell into the room between the header, the footer and the pinned column; true when it had to
  const ensureVisible = useCallback(
    (pos: Pos) => {
      const element = scroller.current;
      if (!element) return false;
      const before = { top: element.scrollTop, left: element.scrollLeft };
      const top = pos.r * ROW_PX;
      const room = element.clientHeight - HEAD_PX - FOOT_PX;
      if (top < element.scrollTop) element.scrollTop = top;
      else if (top + ROW_PX > element.scrollTop + room) element.scrollTop = top + ROW_PX - room;
      if (pos.c > 0) {
        const left = lefts[pos.c] ?? 0;
        const entry = shown[pos.c];
        const width = entry ? widthOf(pos.c) : 0;
        const pinned = gutter + (shown[0] ? widthOf(0) : 0);
        if (left - pinned < element.scrollLeft) element.scrollLeft = left - pinned;
        else if (left + width > element.scrollLeft + element.clientWidth) element.scrollLeft = left + width - element.clientWidth;
      }
      return element.scrollTop !== before.top || element.scrollLeft !== before.left;
    },
    [lefts, shown, widthOf, gutter],
  );

  const select = (a: Pos, b: Pos = a, rowsMode = false) => {
    const next = { a: clampPos(a), b: clampPos(b), rows: rowsMode || undefined };
    setSel(next);
    ensureVisible(next.b);
  };

  // where the edited cell stands on the screen, for a list or a month under it, once it is drawn. A list or a month
  // closes when the table scrolls under it: where the table scrolled to the cell, it is read a frame later, after that
  // scroll's event (which comes before the next frame); the cell's own editor takes the keys at once either way.
  useLayoutEffect(() => {
    if (!editing || editing.anchor || editRow < 0) return;
    const place = () => {
      const element = scroller.current?.querySelector(`[data-r="${editRow}"][data-c="${editing.c}"]`);
      if (element) setEditing((now) => (now?.id === editing.id && now.c === editing.c ? { ...now, anchor: anchorOf(element) } : now));
    };
    if (!editing.settle) return place();
    const frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [editing, editRow]);

  const startEdit = (r: number, c: number, typed?: string) => {
    const entry = shown[c];
    if (!entry) return;
    if (!editable(r, c)) {
      whyNot(r, c);
      return;
    }
    if (typeOf(entry.column) === "check") {
      write(r, c, !valueAt(r, c));
      return;
    }
    setEditing({ id: idAt(r), c, replace: typed !== undefined, initial: typed ?? (isPicked(entry.column) ? "" : editTextOf(valueAt(r, c), entry.column)), anchor: null, settle: ensureVisible({ r, c }) });
  };

  const move = (from: Pos, step: Move, wrap = false): Pos => {
    if (!step) return from;
    if (step === "down") return clampPos({ r: from.r + 1, c: from.c });
    if (step === "up") return clampPos({ r: from.r - 1, c: from.c });
    if (step === "right") {
      if (from.c < lastCol) return { r: from.r, c: from.c + 1 };
      return wrap && from.r < lines - 1 ? { r: from.r + 1, c: 0 } : from;
    }
    if (from.c > 0) return { r: from.r, c: from.c - 1 };
    return wrap && from.r > 0 ? { r: from.r - 1, c: lastCol } : from;
  };

  const finishEdit = (value: unknown, step: Move) => {
    const current = editing;
    setEditing(null);
    if (!current || editRow < 0) return;
    write(editRow, current.c, value);
    focusSink();
    if (step) select(move({ r: editRow, c: current.c }, step, step === "left" || step === "right"));
  };

  const cancelEdit = () => {
    setEditing(null);
    focusSink();
  };

  // ---- ranges: copy, cut, paste, clear ------------------------------------------------------------------------

  const rangeText = () => {
    if (!range) return "";
    const matrix: string[][] = [];
    for (let r = range.r0; r <= Math.min(range.r1, count - 1); r += 1) {
      const line: string[] = [];
      for (let c = range.c0; c <= range.c1; c += 1) {
        const entry = shown[c];
        line.push(entry ? textOf(valueAt(r, c), entry.column) : "");
      }
      matrix.push(line);
    }
    return toTSV(matrix);
  };

  const clearRange = () => {
    if (!range) return;
    let skipped = 0;
    for (let r = range.r0; r <= Math.min(range.r1, count - 1); r += 1) {
      for (let c = range.c0; c <= range.c1; c += 1) {
        const entry = shown[c];
        if (!entry) continue;
        if (!editable(r, c)) {
          if (!isEmpty(valueAt(r, c))) skipped += 1;
          continue;
        }
        write(r, c, blank(entry.column));
      }
    }
    if (skipped) say(`${skipped} ${skipped === 1 ? "Zelle ist" : "Zellen sind"} nur lesbar und ${skipped === 1 ? "bleibt" : "bleiben"}.`);
  };

  const paste = (text: string) => {
    if (!range) return;
    const matrix = parseTSV(text);
    if (!matrix.length) return;
    // one value into a larger range fills it, as in Excel; else the block starts at the range's top left
    const fill = matrix.length === 1 && matrix[0]?.length === 1 && (range.r1 > range.r0 || range.c1 > range.c0);
    const height = fill ? range.r1 - range.r0 + 1 : matrix.length;
    const width = fill ? range.c1 - range.c0 + 1 : Math.max(...matrix.map((line) => line.length));
    let written = 0;
    let readOnly = 0;
    let wrong = 0;
    let created = 0;
    for (let i = 0; i < height; i += 1) {
      const r = range.r0 + i;
      const fresh: Row = {};
      for (let j = 0; j < width; j += 1) {
        const c = range.c0 + j;
        const entry = shown[c];
        if (!entry) continue;
        const cell = fill ? (matrix[0]?.[0] ?? "") : (matrix[i]?.[j] ?? "");
        if (r >= count) {
          if (!canCreate || entry.access !== "edit") {
            if (cell.trim()) readOnly += 1;
            continue;
          }
          const value = parseText(cell, entry.column);
          if (value === undefined) wrong += 1;
          else if (!isEmpty(value)) fresh[entry.column.key] = value;
          continue;
        }
        if (!editable(r, c)) {
          readOnly += 1;
          continue;
        }
        const value = parseText(cell, entry.column);
        if (value === undefined) {
          wrong += 1;
          continue;
        }
        write(r, c, value);
        written += 1;
      }
      if (r >= count && Object.keys(fresh).length) {
        create(fresh);
        created += 1;
      }
    }
    setSel({ a: { r: range.r0, c: range.c0 }, b: clampPos({ r: range.r0 + height - 1, c: range.c0 + width - 1 }) });
    const parts = [created ? `${created} ${created === 1 ? noun[0] : noun[1]} angelegt` : `${written} ${written === 1 ? "Zelle" : "Zellen"} eingefügt`];
    if (readOnly) parts.push(`${readOnly} nur lesbar`);
    if (wrong) parts.push(`${wrong} ${wrong === 1 ? "passte" : "passten"} nicht`);
    say(parts.join(" · "));
  };

  // ---- keys ---------------------------------------------------------------------------------------------------

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!sel || editing) return;
    const meta = event.metaKey || event.ctrlKey;
    const key = event.key;
    const arrows: Record<string, Move> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
    if (arrows[key] !== undefined) {
      event.preventDefault();
      const step = arrows[key];
      const from = event.shiftKey ? sel.b : sel.a;
      let to = move(from, step);
      if (meta) to = step === "up" ? { r: 0, c: from.c } : step === "down" ? { r: lines - 1, c: from.c } : step === "left" ? { r: from.r, c: 0 } : { r: from.r, c: lastCol };
      if (event.shiftKey) select(sel.a, to, sel.rows);
      else select(to);
      return;
    }
    if (key === "Tab") {
      event.preventDefault();
      select(move(sel.a, event.shiftKey ? "left" : "right", true));
      return;
    }
    if (key === "Enter" || key === "F2") {
      event.preventDefault();
      if (key === "Enter" && sel.a.c === 0 && onOpen && sel.a.r < count && !editable(sel.a.r, 0)) {
        onOpen(order[sel.a.r] as string);
        return;
      }
      startEdit(sel.a.r, sel.a.c);
      return;
    }
    if (key === "Escape") {
      if (sel.a.r !== sel.b.r || sel.a.c !== sel.b.c) select(sel.a);
      return;
    }
    if (key === "Backspace" || key === "Delete") {
      event.preventDefault();
      together(clearRange);
      return;
    }
    if (meta && key.toLowerCase() === "z" && !event.shiftKey) {
      event.preventDefault();
      undo();
      return;
    }
    if (meta && key.toLowerCase() === "a") {
      event.preventDefault();
      setSel({ a: { r: 0, c: 0 }, b: { r: Math.max(0, count - 1), c: lastCol } });
      return;
    }
    if (meta && (key.toLowerCase() === "c" || key.toLowerCase() === "x")) {
      // the range as text in the focused field, selected, so the browser's own copy takes it (Safari needs that)
      const element = sink.current;
      if (element) {
        element.value = rangeText();
        element.select();
      }
      return;
    }
    if (key === " " && shown[sel.a.c] && typeOf((shown[sel.a.c] as Shown).column) === "check") {
      event.preventDefault();
      startEdit(sel.a.r, sel.a.c);
      return;
    }
    if (key.length === 1 && !meta) {
      event.preventDefault();
      startEdit(sel.a.r, sel.a.c, key);
    }
  };

  const onCopy = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!sel) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", rangeText());
    window.setTimeout(() => sink.current && (sink.current.value = ""), 0);
  };
  const onCut = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    onCopy(event);
    together(clearRange);
  };
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain");
    together(() => paste(text));
  };

  // ---- pointer ------------------------------------------------------------------------------------------------

  const dragging = useRef<null | "cells" | "rows">(null);
  useEffect(() => {
    const up = () => (dragging.current = null);
    document.addEventListener("mouseup", up);
    return () => document.removeEventListener("mouseup", up);
  }, []);

  const posOf = (target: EventTarget | null): (Pos & { gutter: boolean }) | null => {
    const element = (target as HTMLElement | null)?.closest?.("[data-r]") as HTMLElement | null;
    if (!element) return null;
    return { r: Number(element.dataset.r), c: Number(element.dataset.c ?? 0), gutter: element.dataset.gutter !== undefined };
  };

  const onMouseDown = (event: ReactMouseEvent) => {
    if (event.button !== 0 || ghost) return;
    const pos = posOf(event.target);
    if (!pos) return;
    event.preventDefault();
    focusSink();
    if (pos.gutter) {
      const anchorRow = event.shiftKey && sel ? sel.a.r : pos.r;
      select({ r: anchorRow, c: 0 }, { r: pos.r, c: lastCol }, true);
      dragging.current = "rows";
      return;
    }
    if (event.shiftKey && sel) {
      select(sel.a, pos);
      dragging.current = "cells";
      return;
    }
    const entry = shown[pos.c];
    const wasActive = sel && sel.a.r === pos.r && sel.a.c === pos.c && sel.b.r === pos.r && sel.b.c === pos.c;
    const onBox = (event.target as HTMLElement).closest("[data-check]");
    select(pos);
    dragging.current = "cells";
    // a tick is set where it is clicked; a second click on the chosen cell edits it, as in Attio (and on a phone)
    if (entry && typeOf(entry.column) === "check" && onBox && editable(pos.r, pos.c)) startEdit(pos.r, pos.c);
    else if (wasActive && entry && typeOf(entry.column) !== "check" && !(event.target as HTMLElement).closest("a, button")) startEdit(pos.r, pos.c);
  };

  const stretchTo = (pos: Pos) => {
    if (!dragging.current || !sel) return;
    if (dragging.current === "rows") setSel({ a: sel.a, b: { r: pos.r, c: lastCol }, rows: true });
    else if (sel.b.r !== pos.r || sel.b.c !== pos.c) setSel({ a: sel.a, b: { r: pos.r, c: pos.c } });
  };
  const onMouseOver = (event: ReactMouseEvent) => {
    const pos = posOf(event.target);
    if (pos) stretchTo(pos);
  };
  // the cell under the pointer worked out from the scroll, not the drawn rows: while a drag scrolls with the wheel,
  // the rows under the pointer may not be drawn yet
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const posAt = (x: number, y: number): Pos | null => {
    const element = scroller.current;
    if (!element) return null;
    const box = element.getBoundingClientRect();
    const inside = x - box.left;
    const across = inside < (lefts[1] ?? Infinity) ? inside : inside + element.scrollLeft;
    const c = Math.max(0, lefts.findLastIndex((left) => left <= across));
    return clampPos({ r: Math.floor((y - box.top + element.scrollTop - HEAD_PX) / ROW_PX), c });
  };

  const onDoubleClick = (event: ReactMouseEvent) => {
    const pos = posOf(event.target);
    if (!pos || pos.gutter || ghost) return;
    const entry = shown[pos.c];
    if (entry && typeOf(entry.column) === "check") return;
    startEdit(pos.r, pos.c);
  };

  // ---- columns: widen, sort, filter ---------------------------------------------------------------------------

  const startResize = (event: ReactPointerEvent, column: TableColumn, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = widthOf(index);
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const onMove = (moveEvent: PointerEvent) => setWidths((old) => ({ ...old, [column.key]: Math.max(MIN_WIDTH, Math.round(startWidth + moveEvent.clientX - startX)) }));
    const onUp = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
  };

  const setFilter = (key: string, filter: Filter | undefined) =>
    setFilters((old) => {
      const next = { ...old };
      if (filter) next[key] = filter;
      else delete next[key];
      return next;
    });

  // ---- scroll edges: a shadow under the header and beside the pinned column once something is behind them -------

  // a table wider than its card fades at the edge where more columns stand (the shell's `fade-edges`); on the left
  // the fade starts after the pinned first column. The footer (above a sideways scrollbar, `bar`) never fades: its
  // words run past the first column.
  const [scrolled, setScrolled] = useState({ x: false, y: false, left: false, right: false, bar: 0 });
  const onScroll = () => {
    const element = scroller.current;
    if (!element) return;
    const at = pointer.current && dragging.current ? posAt(pointer.current.x, pointer.current.y) : null;
    if (at) stretchTo(at);
    const next = { x: element.scrollLeft > 0, y: element.scrollTop > 0, left: element.scrollLeft > 1, right: element.scrollLeft + element.clientWidth < element.scrollWidth - 1, bar: element.offsetHeight - element.clientHeight };
    if (next.x !== scrolled.x || next.y !== scrolled.y || next.left !== scrolled.left || next.right !== scrolled.right || next.bar !== scrolled.bar) setScrolled(next);
  };
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => onScroll());
    observer.observe(element);
    return () => observer.disconnect();
  });

  // ---- ghost → real: the ghost stays on top and fades out over the real table, at the same size ------------------

  const [wasGhost, setWasGhost] = useState(ghost);
  const [fading, setFading] = useState(false);
  if (wasGhost !== ghost) {
    setWasGhost(ghost);
    setFading(!ghost);
    if (ghost) {
      setSel(null);
      setEditing(null);
    }
  }

  const win = useVirtualRows(scroller, ghost ? 0 : lines, ROW_PX);
  // the rows drawn: those in view, and the one being edited wherever it is, so its editor never goes away while the
  // table scrolls (it stands at its own place, outside the window)
  const drawn = Array.from({ length: win.end - win.start }, (_, index) => win.start + index);
  if (editRow >= 0 && (editRow < win.start || editRow >= win.end)) drawn.splice(editRow < win.start ? 0 : drawn.length, 0, editRow);

  // ---- what the footer and the statement say --------------------------------------------------------------------

  const totals = useMemo(() => {
    if (ghost) return [];
    return shown.map(({ column }, index) => {
      const total = defaultTotal(column, index === 0);
      if (total === "none") return "";
      const values = order.map((id) => {
        const row = rowById.get(id);
        return row ? valueOf(row, column, byKey) : null;
      });
      return totalText(values, column, total, noun);
    });
  }, [shown, order, rowById, byKey, noun, ghost]);

  const selectionWords = (() => {
    if (!focused || !range || (range.r0 === range.r1 && range.c0 === range.c1)) return null;
    const cells = (Math.min(range.r1, count - 1) - range.r0 + 1) * (range.c1 - range.c0 + 1);
    if (cells <= 1) return null;
    // the sum of what is selected, as Excel's status bar shows it, when every number in it is of one kind
    let sum = 0;
    let numbers = 0;
    const kinds = new Set<string>();
    for (let c = range.c0; c <= range.c1; c += 1) {
      const entry = shown[c];
      const kind = entry ? numberKind(entry.column) : null;
      if (!entry || !kind) continue;
      for (let r = range.r0; r <= Math.min(range.r1, count - 1); r += 1) {
        const value = numericOf(valueAt(r, c));
        if (value === null) continue;
        sum += value;
        numbers += 1;
        kinds.add(kind);
      }
    }
    const kind = kinds.size === 1 ? ([...kinds][0] as "number" | "money" | "percent") : null;
    const firstNumeric = shown.slice(range.c0, range.c1 + 1).find((entry) => numberKind(entry.column) === kind);
    if (kind && numbers > 1 && firstNumeric && kind !== "percent") return `${cells} Zellen · Summe ${formatNumberValue(kind, sum, firstNumeric.column)}`;
    return `${cells} Zellen`;
  })();

  const deletable = (() => {
    if (!sel?.rows || !range || !canDelete) return [];
    const ids: string[] = [];
    for (let r = range.r0; r <= Math.min(range.r1, count - 1); r += 1) if (ownRow(r)) ids.push(order[r] as string);
    return ids;
  })();

  const total = rows.length;
  const defaultStatement = filtered ? (
    <>
      <strong>{formatNumber(count)}</strong> von {formatNumber(total)}
    </>
  ) : (
    <>
      <strong>{formatNumber(total)}</strong> {total === 1 ? noun[0] : noun[1]}
    </>
  );
  const statementNode = note ? (
    <span className="text-(--ui-ink)">{note}</span>
  ) : deletable.length ? (
    <>
      {`${deletable.length} ausgewählt · `}
      <button
        type="button"
        className={LINK}
        onClick={() => {
          const gone = deletable.map((id) => rowById.get(id)).filter((row): row is Row => Boolean(row));
          record({ deleted: gone });
          onDelete?.(deletable);
          setSel(null);
          say(`${deletable.length} ${deletable.length === 1 ? noun[0] : noun[1]} gelöscht`);
        }}
      >
        Löschen
      </button>
    </>
  ) : selectionWords ? (
    selectionWords
  ) : (
    <>
      {statement ?? defaultStatement}
      {filtered && (
        <>
          {" · "}
          <button type="button" className={LINK} onClick={() => setFilters({})}>
            Filter aufheben
          </button>
        </>
      )}
    </>
  );

  // ---- the status switch: the first status column's steps with how many rows each holds under the other filters -
  // Rows of one step (a list the page asked for one step of) get none: its other steps would all count 0.

  const statusColumn = shown.find((entry) => typeOf(entry.column) === "status")?.column;
  const stepsHeld = useMemo(() => (statusColumn ? new Set(rows.map((row) => String(row[statusColumn.key] ?? ""))).size : 0), [statusColumn, rows]);
  const switchColumn = statusColumn && (ghost || stepsHeld > 1 || filterActive(filters[statusColumn.key])) ? statusColumn : undefined;
  const switchCounts = useMemo(() => {
    if (!switchColumn || ghost) return null;
    const counts = new Map<string, number>();
    let all = 0;
    for (const row of rows) {
      if (!rowPasses(row, filters, byKey, switchColumn.key)) continue;
      all += 1;
      const value = String(row[switchColumn.key] ?? "");
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return { all, counts };
  }, [switchColumn, rows, filters, byKey, ghost]);
  const switchFilter = switchColumn ? filters[switchColumn.key] : undefined;
  const switchOn = !switchFilter || !filterActive(switchFilter) ? "" : switchFilter.kind === "pick" && switchFilter.values.length === 1 ? (switchFilter.values[0] as string) : null;
  const [trackEdges, setTrackEdges] = useState({ left: false, right: false });
  const track = useRef<HTMLDivElement>(null);
  const onTrack = () => {
    const element = track.current;
    if (!element) return;
    const next = { left: element.scrollLeft > 1, right: element.scrollLeft + element.clientWidth < element.scrollWidth - 1 };
    if (next.left !== trackEdges.left || next.right !== trackEdges.right) setTrackEdges(next);
  };
  useEffect(() => {
    const element = track.current;
    if (!element) return;
    const observer = new ResizeObserver(() => onTrack());
    observer.observe(element);
    return () => observer.disconnect();
  });

  // ---- drawing ------------------------------------------------------------------------------------------------

  const pinnedFirst = shown[0] ? widthOf(0) : 0;
  const innerWidth = gutter + sized.reduce((sum, width) => sum + width, 0) + actionsWidth;
  const ghostRows = Math.max(1, Math.ceil(height / ROW_PX));
  // `keep`: so many px at the bottom stay whole (a second layer, the two layers add up)
  const fadeMask = (left: boolean, right: boolean, lead: number, keep = 0) => {
    if (!left && !right) return undefined;
    const start = left ? `#000 ${lead}px, transparent ${lead}px, #000 ${lead + FADE}px` : "#000 0";
    const end = right ? `#000 calc(100% - ${FADE}px), transparent 100%` : "#000 100%";
    const mask = `linear-gradient(90deg, ${start}, ${end})${keep ? `, linear-gradient(0deg, #000 ${keep}px, transparent ${keep}px)` : ""}`;
    return { maskImage: mask, WebkitMaskImage: mask };
  };
  // the first sum in the footer says what it is where there is room for the word
  const firstSum = shown.findIndex((entry, index) => index > 0 && defaultTotal(entry.column, false) === "sum" && totals[index]);
  const activeText = (() => {
    if (!sel) return title;
    const entry = shown[sel.a.c];
    if (!entry) return title;
    return `${entry.column.label}, Zeile ${sel.a.r + 1}: ${sel.a.r < count ? textOf(valueAt(sel.a.r, sel.a.c), entry.column) || "leer" : `${noun[0]} anlegen`}`;
  })();

  const ring = (r: number, c: number): string | undefined => {
    if (!range || r < range.r0 || r > range.r1 || c < range.c0 || c > range.c1) return undefined;
    const ink = focused ? "var(--ui-ink)" : "var(--ui-line-strong)";
    const parts: string[] = [];
    if (sel && sel.a.r === r && sel.a.c === c) parts.push(`inset 0 0 0 2px ${ink}`);
    if (range.r0 !== range.r1 || range.c0 !== range.c1) {
      if (r === range.r0) parts.push(`inset 0 1px 0 0 ${ink}`);
      if (r === range.r1) parts.push(`inset 0 -1px 0 0 ${ink}`);
      if (c === range.c0) parts.push(`inset 1px 0 0 0 ${ink}`);
      if (c === range.c1) parts.push(`inset -1px 0 0 0 ${ink}`);
    }
    return parts.join(", ") || undefined;
  };

  // the cell under the keys shows what it had no room for, as under the pointer
  const keyed = focused && !editing && sel && sel.a.r === sel.b.r && sel.a.c === sel.b.c ? sel.a : null;

  const drawRow = (r: number) => {
    const row = rowAt(r);
    const isNew = r >= count;
    const own = isNew || ownRow(r);
    const id = idAt(r);
    const rowSelected = Boolean(range && sel?.rows && r >= range.r0 && r <= range.r1);
    const rowLit = Boolean(range && r >= range.r0 && r <= range.r1);
    const outside = r < win.start || r >= win.end;
    return (
      <div key={id} className={cn(ROW, "group/row")} role="row" aria-rowindex={r + 2} data-new={isNew || undefined} style={outside ? { position: "absolute", top: HEAD_PX + r * ROW_PX, left: 0, width: innerWidth } : undefined}>
        <div className={cn(CELL, GUTTER, (narrow || r >= 99) && GUTTER_NARROW, "cursor-pointer", (rowLit || isNew) && "text-(--ui-ink)", isNew && "text-(--ui-muted)")} data-r={r} data-gutter="" style={{ width: gutter }} role="rowheader">
          {isNew ? <Plus size={13} strokeWidth={1.75} aria-label={`${noun[0]} anlegen`} /> : <span className={cn(!rowLit && "invisible group-hover/row:visible")}>{r + 1}</span>}
        </div>
        {shown.map(({ column, access }, c) => {
          const can = access === "edit" && own && (!isNew || canCreate);
          const inRange = Boolean(range && r >= range.r0 && r <= range.r1 && c >= range.c0 && c <= range.c1);
          const isEditing = editing && editRow === r && editing.c === c;
          const shadow = ring(r, c);
          return (
            <div
              key={column.key}
              className={cn(
                CELL,
                c === 0 && FIRST,
                isRightAligned(column) && RIGHT,
                can ? "cursor-cell" : "cursor-default",
                rowSelected || inRange ? RANGED : HOVERED,
                isNew && "border-b-transparent group-hover/row:border-b-(--ui-line-soft)",
                row && tone && INK[tone(row, column.key) ?? "gray"],
              )}
              data-r={r}
              data-c={c}
              data-first={c === 0 || undefined}
              data-can={can ? (inRange ? "ranged" : "") : undefined}
              role="gridcell"
              aria-selected={inRange || undefined}
              aria-readonly={!can || undefined}
              style={{ width: widthOf(c), left: c === 0 ? gutter : undefined }}
            >
              {isEditing && !isPicked(column) ? (
                <TextEditor column={column} initial={editing.initial} replace={editing.replace} anchor={editing.anchor} onDone={finishEdit} onCancel={cancelEdit} />
              ) : isNew ? (
                c === 0 && canCreate ? <span className="font-normal text-(--ui-muted)">{`${noun[0]} anlegen`}</span> : null
              ) : (
                <ActiveCell.Provider value={keyed?.r === r && keyed.c === c}>
                  <CellValue value={row ? valueOf(row, column, byKey) : null} column={column} first={c === 0} onOpen={onOpen ? () => onOpen(id) : undefined} room={widthOf(c) - (c === 0 ? PAD / 2 : PAD)} />
                </ActiveCell.Provider>
              )}
              {shadow && <span className="pointer-events-none absolute inset-0 z-[1] rounded-[2px]" style={{ boxShadow: shadow }} aria-hidden />}
            </div>
          );
        })}
        <div className={cn(CELL, FILLER, "justify-end gap-1.5 pr-4", rowSelected ? RANGED : HOVERED, isNew && "border-b-transparent group-hover/row:border-b-(--ui-line-soft)")} style={actionsWidth ? { minWidth: actionsWidth } : undefined}>
          {row &&
            !isNew &&
            actions?.(row).map((one) => (
              <button key={one.key} type="button" disabled={one.busy} onClick={one.run} className={ACTION}>
                {one.label}
              </button>
            ))}
        </div>
      </div>
    );
  };

  const pickedEditing = editing?.anchor && editRow >= 0 && shown[editing.c] && isPicked((shown[editing.c] as Shown).column) ? editing : null;
  const shapes = shown.map(({ column }, index) => ({ column, width: widthOf(index) }));

  return (
    <section ref={card} className="rise relative flex min-w-0 flex-col overflow-hidden rounded-card border border-(--ui-line) bg-(--ui-card) text-body leading-[22px] text-(--ui-text)" style={fills ? { flex: "1 1 0%", minHeight: 0 } : { height }} data-fills={fills || undefined} aria-label={title} aria-busy={ghost || undefined} data-ghost={ghost || undefined}>
      <header className="flex min-h-7 min-w-0 flex-none items-center gap-1.5 pt-4 pr-5" style={{ paddingLeft: gutter }}>
        <h3 className={cn(TITLE, "m-0 min-w-0 truncate leading-6")}>
          <span className={ghost ? "ui-ghost-text" : fading ? "ui-fade-in" : undefined}>{title}</span>
        </h3>
        {info && !ghost && <InfoTip text={info} size={16} />}
      </header>
      {switchColumn && (
        <div
          ref={track}
          className={cn(TRACK, "mt-2 box-border flex-none items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden")}
          role="group"
          aria-label={switchColumn.label}
          onScroll={onTrack}
          style={{ marginLeft: gutter, maxWidth: `calc(100% - ${gutter + 20}px)`, ...fadeMask(trackEdges.left, trackEdges.right, 0) }}
        >
          {ghost || !switchCounts
            ? [64, 88, 80, 96, 84].map((width, index) => (
                <span key={index} className="inline-flex h-full flex-none items-center px-3">
                  <span className={GHOST_BOX} style={{ width }} />
                </span>
              ))
            : [{ value: "", label: "Alle", count: switchCounts.all }, ...(switchColumn.options ?? []).map((option) => ({ value: option.value, label: optionLabel(option), count: switchCounts.counts.get(option.value) ?? 0 }))].map((item) => (
                <button
                  key={item.value || "alle"}
                  type="button"
                  className={cn(STEP, "h-full flex-none", switchOn === item.value ? STEP_ON : STEP_OFF)}
                  aria-pressed={switchOn === item.value}
                  onClick={() => setFilter(switchColumn.key, item.value ? { kind: "pick", values: [item.value] } : undefined)}
                >
                  {item.label}
                  <span className="text-meta font-normal text-(--ui-muted) tabular-nums">{formatNumber(item.count)}</span>
                </button>
              ))}
        </div>
      )}
      <div ref={frame} className="relative mt-2 flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="relative min-h-0 flex-1">
          {ghost ? (
            <GhostGrid shapes={shapes} gutter={gutter} rows={ghostRows} />
          ) : (
            <div
              ref={scroller}
              className={cn("absolute inset-0 overflow-auto overscroll-contain outline-none", !scrolled.bar && FOOT_EDGE)}
              style={fadeMask(scrolled.left, scrolled.right, gutter + pinnedFirst, FOOT_PX + scrolled.bar)}
              role="grid"
              aria-label={title}
              aria-rowcount={lines + 1}
              aria-colcount={shown.length}
              aria-multiselectable
              onMouseDown={onMouseDown}
              onPointerOver={onMouseOver}
              tabIndex={-1}
              onDoubleClick={onDoubleClick}
              onScroll={onScroll}
            >
              <div className="relative flex min-h-full min-w-full flex-col" style={{ width: innerWidth }}>
                <div className={cn(ROW, HEADER_ROW)} role="row" aria-rowindex={1}>
                  <div className={cn(CELL, GUTTER, HEADER_CELL, PINNED_EDGE)} style={{ width: gutter }} />
                  {shown.map(({ column, access }, c) => {
                    const sorted = sort?.key === column.key ? sort.direction : null;
                    const words = headerInfo(column, access, rights, canWrite, formulaWords(column, byKey));
                    const lit = (range && c >= range.c0 && c <= range.c1) || filterActive(filters[column.key]);
                    const right = isRightAligned(column);
                    const Arrow = sorted === "asc" ? ArrowUp : ArrowDown;
                    return (
                      <div
                        key={column.key}
                        className={cn(CELL, HEADER_CELL, "group/th gap-1", c === 0 && cn(FIRST, PINNED_EDGE, "font-medium text-(--ui-muted)"), lit && "text-(--ui-ink)")}
                        role="columnheader"
                        aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                        style={{ width: widthOf(c), left: c === 0 ? gutter : undefined }}
                      >
                        <button
                          type="button"
                          className={cn("inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-[4px] p-0 text-left transition-colors duration-200 hover:text-(--ui-ink)", FOCUS, right && "ml-auto")}
                          aria-haspopup="dialog"
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={(event) => setMenu({ key: column.key, anchor: anchorOf(event.currentTarget) })}
                        >
                          <TypeIcon column={column} />
                          <span data-label="" className="line-clamp-2 min-w-0 whitespace-normal">
                            {column.label.split(" ").map((word, index) => (
                              <Fragment key={index}>
                                {index ? " " : ""}
                                <span className="whitespace-nowrap">{word}</span>
                              </Fragment>
                            ))}
                          </span>
                          {sorted && <Arrow className={cn("flex-none text-(--ui-ramp-4)", right && "-order-1")} size={12} strokeWidth={2.5} aria-hidden />}
                          {filterActive(filters[column.key]) && <span className="size-1.5 flex-none rounded-full bg-(--ui-ramp-4)" aria-label="gefiltert" />}
                        </button>
                        {words && <InfoTip text={words} size={13} quiet />}
                        <button
                          type="button"
                          tabIndex={-1}
                          className="group/edge absolute inset-y-0 right-0 z-[2] w-2 cursor-col-resize touch-none"
                          aria-label={`${column.label} breiter oder schmaler ziehen`}
                          onPointerDown={(event) => startResize(event, column, c)}
                          onMouseDown={(event) => event.stopPropagation()}
                          onDoubleClick={() =>
                            setWidths((old) => {
                              const next = { ...old };
                              delete next[column.key];
                              return next;
                            })
                          }
                        >
                          <span className="absolute inset-y-3 right-0 hidden w-0.5 rounded-[1px] bg-(--ui-line) group-hover/edge:block group-active/edge:block" />
                        </button>
                      </div>
                    );
                  })}
                  <div className={cn(CELL, FILLER, HEADER_CELL)} />
                </div>
                <div className="flex-none" style={{ height: win.before }} />
                {drawn.map(drawRow)}
                <div className="flex-none" style={{ height: win.after }} />
                <div className="flex-1" />
                <div className={cn(ROW, FOOT_ROW)} role="row">
                  <div className={cn(CELL, GUTTER, FOOT_CELL, PINNED_EDGE, "border-t-(--ui-line-soft)")} style={{ width: gutter }} />
                  {shown.map(({ column }, c) => {
                    const text = totals[c] ?? "";
                    const average = text.startsWith("Ø ");
                    const word = c === firstSum && widthOf(c) - PAD - textWidth(text, CELL_PX, 600, true) >= textWidth("Summe ", 13) + 4;
                    return (
                      <div key={column.key} className={cn(CELL, FOOT_CELL, c === 0 && cn(FIRST, PINNED_EDGE, "overflow-visible"), isRightAligned(column) && RIGHT)} style={{ width: widthOf(c), left: c === 0 ? gutter : undefined }}>
                        {c === 0 ? (
                          <p data-statement="" className={cn(STATEMENT, "absolute top-1/2 left-0 z-[1] -translate-y-1/2 bg-(--ui-card) pr-4 font-normal")} aria-live="polite">
                            {statementNode}
                          </p>
                        ) : (
                          text && (
                            <span className={cn("truncate", defaultTotal(column, false) === "count" ? "text-small font-normal text-(--ui-muted)" : "text-body font-semibold text-(--ui-ink)")}>
                              {word && <span className="text-small font-normal text-(--ui-muted)">Summe </span>}
                              {average ? (
                                <>
                                  <span className="text-small font-normal text-(--ui-muted)">Ø </span>
                                  {text.slice(2)}
                                </>
                              ) : (
                                text
                              )}
                            </span>
                          )
                        )}
                      </div>
                    );
                  })}
                  <div className={cn(CELL, FOOT_CELL, FILLER)} />
                </div>
              </div>
            </div>
          )}
          {!ghost && !count && (filtered || !canCreate) && (
            // over the table, not in it: it stays in place and whole while the columns scroll sideways
            <p className="pointer-events-none absolute m-0 text-body text-(--ui-ink)" style={{ left: gutter, top: HEAD_PX + (canCreate ? ROW_PX : 0) + 32 }}>
              {filtered ? `Keine ${noun[1]} passen zum Filter.` : `Noch keine ${noun[1]}.`}
            </p>
          )}
          {!ghost && fading && <GhostGrid shapes={shapes} gutter={gutter} rows={ghostRows} fading onFaded={() => setFading(false)} />}
          <textarea
            ref={sink}
            className="pointer-events-none absolute top-0 left-0 size-px resize-none border-0 p-0 opacity-0"
            aria-label={activeText}
            tabIndex={ghost ? -1 : 0}
            onKeyDown={onKeyDown}
            onCopy={onCopy}
            onCut={onCut}
            onPaste={onPaste}
            onFocus={() => {
              setFocused(true);
              if (!sel && lines > 0) setSel({ a: { r: 0, c: 0 }, b: { r: 0, c: 0 } });
            }}
            onBlur={() => setFocused(false)}
            defaultValue=""
          />
        </div>
      </div>
      {pickedEditing && (
        <PickEditor
          column={(shown[pickedEditing.c] as Shown).column}
          value={valueAt(editRow, pickedEditing.c)}
          query={pickedEditing.initial}
          anchor={pickedEditing.anchor as Anchor}
          onDone={finishEdit}
          onCancel={cancelEdit}
          onChange={(value) => {
            // several at once are written while they are ticked (each tick one step back); a new row is made with the first
            if (editRow < count) write(editRow, pickedEditing.c, value);
          }}
        />
      )}
      {menu && byKey.get(menu.key) && (
        <HeaderMenu
          column={byKey.get(menu.key) as TableColumn}
          about={(() => {
            const entry = shown.find((candidate) => candidate.column.key === menu.key);
            return entry ? headerInfo(entry.column, entry.access, rights, canWrite, formulaWords(entry.column, byKey)) : undefined;
          })()}
          anchor={menu.anchor}
          sort={sort}
          filter={filters[menu.key]}
          onSort={setSort}
          onFilter={(filter) => setFilter(menu.key, filter)}
          onClose={() => setMenu(null)}
        />
      )}
    </section>
  );
}
