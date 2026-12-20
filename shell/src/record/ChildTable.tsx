import { Plus, Trash2 } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ApiError, messageOf, type DataRecord, type Entity, type Field, type FieldType, type Value } from "../api";
import { copy } from "../copy";
import { DayInput, SpanButton, spanOf, spanText } from "../fields/DayInput";
import { newDraft, readDraft, toDraft, type Draft } from "../fields/draft";
import { FieldEditor, INPUT_MODES } from "../fields/FieldEditor";
import { FormFields } from "../fields/FormFields";
import { FieldPicker, isPicked } from "../fields/pickers";
import { useForm } from "../fields/useForm";
import { usePreview } from "../fields/usePreview";
import { alignOf, FieldValue } from "../fields/FieldValue";
import { editText, formatDate, isBlank, NUMERIC, parseDate, parseInput, typedText, typingProblem } from "../lib/format";
import { evaluate, formulaInput, namesIn } from "../lib/formula";
import { fieldPathOf } from "../lib/livePaths";
import { columnWeights, fitLines, isEditable } from "../lib/screens";
import { useOrg } from "../org";
import { SHARING } from "../screens/Fitted";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { ErrorText, FIELD, Switch } from "../ui/controls";
import { ConfirmDialog, Dialog } from "../ui/Dialog";
import { Notice } from "../ui/layout";
import { useToast } from "../ui/Toast";
import { useNarrow } from "../ui/width";

const FIRST_AT_LEAST = 20;
// a span column a line can be picked into keeps room for „15.–18.12., 4 Tage“ beside its calendar
const SPAN_AT_LEAST = 160;
const REMOVE_PX = 40;
// The last cell is the narrow one for removing a line; where there is none, the last column ends at the edge.
const CELL = "px-3 first:pl-0 last:pr-0";
// a span column: its text with a calendar, picked like the other cells are clicked
const SPAN_CELL = "-mx-2 h-8 w-[calc(100%+1rem)] rounded-inner px-2 transition-colors duration-100 hover:bg-surface-sunken";

type Editing = { id: string; column: string; text: string };

// A line changed or added on a narrow frame, where cells are too small to type into: its fields in a form.
export function LineDialog({ module, child, entity, columns, line, parent, parentId, onDone, onClose }: { module: string; child: string; entity: Entity; columns: string[]; line: DataRecord | null; parent: string; parentId: string; onDone: () => void; onClose: () => void }) {
  const { api, meta } = useOrg();
  // a span column is shown and picked into its days; what is sent are the fields a person fills
  const sent = columns.filter((column) => isEditable(entity.fields[column]));
  const form = useForm(entity.fields, sent, () => (line ? toDraft(entity.fields, sent, line, line._refs) : newDraft(entity.fields, sent, meta.me)));
  usePreview(module, child, entity.fields, sent, form, line ? {} : { [parent]: parentId }, line?.id);
  const [removing, setRemoving] = useState(false);
  const [asking, setAsking] = useState(false);
  const toast = useToast();
  const send = () =>
    form.submit(async (values) => {
      if (line) await api.update(module, child, line.id, values);
      else await api.create(module, child, { ...form.typed(values), [parent]: parentId });
      onDone();
    });
  const remove = async () => {
    if (!line) return;
    setRemoving(true);
    try {
      await api.remove(module, child, line.id);
      onDone();
    } catch (error) {
      toast({ message: messageOf(error), tone: "danger" });
    } finally {
      setRemoving(false);
    }
  };
  return (
    <Dialog
      title={line ? copy.record.edit(entity.label.one) : copy.record.addLine(entity.label.one)}
      onClose={onClose}
      onSubmit={() => void send()}
      footer={
        <>
          {line?._can?.delete && (
            <Button variant="ghost" loading={removing} disabled={form.busy} onClick={() => setAsking(true)} className="mr-auto text-danger">
              {copy.record.removeLine(entity.label.one)}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose} disabled={form.busy}>
            {copy.record.cancel}
          </Button>
          <Button type="submit" variant="primary" loading={form.busy}>
            {line ? copy.record.save : copy.record.addLineSubmit}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormFields module={module} fields={entity.fields} names={columns} draft={form.draft} errors={form.errors} onChange={form.change} />
        {form.problem && <ErrorText>{form.problem}</ErrorText>}
      </div>
      {asking && line && <ConfirmDialog title={copy.record.removeLine(entity.label.one)} text={copy.record.removeLineText(line._title)} confirmLabel={copy.record.removeLine(entity.label.one)} busy={removing} onConfirm={() => void remove()} onClose={() => setAsking(false)} />}
    </Dialog>
  );
}

// Values of a line beside their labels, in one muted row: what has no column of its own.
function LineFacts({ entity, names, line }: { entity: Entity; names: string[]; line: DataRecord }) {
  return (
    <span className="text-small text-ink-muted">
      {names.map((name, index) => (
        <Fragment key={name}>
          {index > 0 && <span aria-hidden> · </span>}
          <span className="whitespace-nowrap">
            {entity.fields[name]?.label || name} <span className="text-ink-body">{entity.fields[name]?.type === "bool" ? (line[name] ? copy.list.yes : copy.list.no) : <FieldValue field={entity.fields[name] as Field} name={name} record={line} />}</span>
          </span>
        </Fragment>
      ))}
    </span>
  );
}

// Narrow, each line is two rows: what it is with its amount (the last figure, its total) beside it, and its other
// values under that; a tap opens it to change.
function LineRows({ entity, columns, items, canWrite, onOpen, onAdd }: { entity: Entity; columns: string[]; items: DataRecord[]; canWrite: boolean; onOpen: (line: DataRecord) => void; onAdd: () => void }) {
  const [first, ...others] = columns;
  const amount = [...others].reverse().find((name) => NUMERIC.has(entity.fields[name]?.type ?? ""));
  const rest = others.filter((name) => name !== amount);
  return (
    <div className="flex flex-col">
      {canWrite && (
        <Button variant="ghost" onClick={onAdd} className="-ml-2 self-start text-ink-muted">
          <Plus className="size-4" aria-hidden />
          {copy.record.addLine(entity.label.one)}
        </Button>
      )}
      <ul>
        {items.map((line) => {
          const content = (
            <>
              <span className="flex items-baseline gap-3">
                <span className="min-w-0 flex-1 font-medium text-ink [overflow-wrap:anywhere]">{first && <FieldValue field={entity.fields[first] as Field} name={first} record={line} />}</span>
                {amount && (
                  <span className="shrink-0 font-medium text-ink">
                    <FieldValue field={entity.fields[amount] as Field} name={amount} record={line} />
                  </span>
                )}
              </span>
              {rest.length > 0 && <LineFacts entity={entity} names={rest} line={line} />}
            </>
          );
          const row = "flex w-full flex-col gap-0.5 border-b border-hairline py-2.5 text-left";
          return (
            <li key={line.id}>
              {canWrite && line._can?.update ? (
                <button type="button" onClick={() => onOpen(line)} className={cn(row, "min-h-14 transition-colors duration-100 active:bg-surface-sunken")}>
                  {content}
                </button>
              ) : (
                <div className={row}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// The lines of a record (an offer's positions), changed in place: click a cell, type, Enter. Computed columns are
// read-only and show what the server answers; every change also refreshes the record above, whose totals follow.
export function ChildTable({ module, child, entity, parent, parentId, columns, items, canWrite, onChanged }: { module: string; child: string; entity: Entity; parent: string; parentId: string; columns: string[]; items: DataRecord[]; canWrite: boolean; onChanged: () => void }) {
  const { api, meta, report } = useOrg();
  const toast = useToast();
  const addButton = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  // a choice, a reference or a person is picked from its list, like on the record above
  const [picking, setPicking] = useState<{ line: DataRecord; column: string } | null>(null);
  const pickedFrom = useRef<HTMLButtonElement | null>(null);
  const [adding, setAdding] = useState<Draft | null>(null);
  const [invalid, setInvalid] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const narrow = useNarrow();
  const [opened, setOpened] = useState<DataRecord | "new" | null>(null);
  const [removing, setRemoving] = useState<{ line: DataRecord; busy: boolean } | null>(null);
  // the new line as the runtime would save it: what the person left open is filled from it (an article's name)
  const [worked, setWorked] = useState<Record<string, unknown>>({});
  const [typedIn, setTypedIn] = useState<ReadonlySet<string>>(() => new Set());
  const shown = columns.filter((column) => entity.fields[column]);
  const writable = shown.filter((column) => isEditable(entity.fields[column]));
  // a span column (`dates`) is picked in one calendar into two days that need no column of their own
  const fillable = Object.keys(entity.fields).filter((name) => isEditable(entity.fields[name]));
  const days = [...new Set(shown.flatMap((column) => spanOf(entity.fields[column], fillable) ?? []))].filter((name) => !writable.includes(name));
  const typed = [...writable, ...days];
  const about = `${module}.${child}`;
  const wrap = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  useEffect(() => {
    const element = wrap.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setRoom(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [narrow]);
  // The first column names the line; it keeps room to write in while the table is still empty, and a table that
  // takes new lines room to type each value in. Where the columns do not fit, texts shorten and the last columns
  // that are no amount stand under the line's first value.
  const spans = (name: string) => canWrite && Boolean(entity.fields[name]?.dates);
  const needs = columnWeights(entity.fields, shown, items, canWrite).map((weight, index) => Math.max(weight, index === 0 ? FIRST_AT_LEAST : 0, spans(shown[index] ?? "") ? SPAN_AT_LEAST : 0));
  const fitted = fitLines(
    shown.map((name, index) => ({ name, need: needs[index] ?? 0, text: SHARING.has(entity.fields[name]?.type as FieldType) && !spans(name), keep: index === 0 || NUMERIC.has(entity.fields[name]?.type ?? "") })),
    room === null ? null : room - (canWrite ? REMOVE_PX : 0),
  );
  const inline = fitted.shown;
  const under = shown.filter((column) => !inline.includes(column));
  const shareSum = fitted.widths.reduce((sum, share) => sum + share, 0);

  const complain = (error: unknown) => toast({ message: messageOf(error), tone: "danger" });

  // `text`: a day picked from the month, saved before the typed text has caught up
  const commit = async (text = editing?.text ?? "") => {
    if (!editing) return;
    const field = entity.fields[editing.column] as Field;
    const line = items.find((item) => item.id === editing.id);
    const parsed = parseInput(field, text);
    if (!parsed.ok) return toast({ message: parsed.message, tone: "danger" });
    setEditing(null);
    const before = (line?.[editing.column] ?? null) as Value;
    if (parsed.value === before || (isBlank(parsed.value) && isBlank(before)) || editText(field, before) === text.trim()) return;
    try {
      await api.update(module, child, editing.id, { [editing.column]: parsed.value });
      onChanged();
    } catch (error) {
      complain(error);
    }
  };

  const pick = async (line: DataRecord, column: string, value: Value) => {
    setPicking(null);
    pickedFrom.current?.focus();
    if (value === (line[column] ?? null)) return;
    await save(line, { [column]: value });
  };

  const save = async (line: DataRecord, values: Record<string, Value>) => {
    try {
      await api.update(module, child, line.id, values);
      onChanged();
    } catch (error) {
      complain(error);
    }
  };

  const cellId = (column: string) => `new-${child}-${column}`;
  // the cell of the new line after `column` that takes a value (all of them for none), its text selected to be typed over
  const focusAfter = (column: string | null): boolean => {
    const cell = writable.slice(column ? writable.indexOf(column) + 1 : 0).map((name) => document.getElementById(cellId(name))).find(Boolean);
    cell?.focus();
    if (cell instanceof HTMLInputElement) cell.select();
    return Boolean(cell);
  };

  const startAdding = () => {
    // a value that has no column is filled in a form
    if (under.some((column) => writable.includes(column) || spanOf(entity.fields[column], typed))) return setOpened("new");
    setAdding(newDraft(entity.fields, typed, meta.me));
    setInvalid({});
    setWorked({});
    setTypedIn(new Set());
    report({ type: "form.opened", module, attrs: { form: "line", entity: about } });
    window.setTimeout(() => focusAfter(null));
  };

  const stopAdding = (cancelled: boolean) => {
    setAdding(null);
    if (cancelled) report({ type: "form.cancelled", module, attrs: { form: "line", entity: about } });
    window.setTimeout(() => addButton.current?.focus());
  };

  // `next`: the line was added from the keyboard, so the next one is typed right away
  const add = async (next = false) => {
    if (!adding || busy) return;
    const read = readDraft(entity.fields, typed, adding);
    setInvalid(Object.fromEntries(Object.keys(read.errors).map((name) => [name, true])));
    const [firstProblem] = Object.values(read.errors);
    if (firstProblem) return toast({ message: firstProblem, tone: "danger" });
    setBusy(true);
    try {
      await api.create(module, child, { ...typedOnly(read.values), [parent]: parentId });
      if (next) startAdding();
      else stopAdding(false);
      onChanged();
    } catch (error) {
      if (error instanceof ApiError && error.field) setInvalid({ [error.field]: true });
      complain(error);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (line: DataRecord) => {
    setRemoving({ line, busy: true });
    try {
      await api.remove(module, child, line.id);
      onChanged();
    } catch (error) {
      complain(error);
    } finally {
      setRemoving(null);
    }
  };

  // a formula column of the new line (its amount) follows what is typed at once, before the runtime answers
  const lineValue = (column: string): unknown => {
    const formula = entity.fields[column]?.formula;
    if (!formula || !adding) return worked[column];
    const read = Object.fromEntries(
      namesIn(formula).map((name) => {
        const typed = adding.values[name];
        return [name, isBlank(typed) ? formulaInput(entity.fields[name], worked[name], Number) : formulaInput(entity.fields[name], typed)];
      }),
    );
    return evaluate(formula, read) ?? worked[column];
  };
  const typedOnly = (values: Record<string, Value>) => Object.fromEntries(Object.entries(values).filter(([name]) => typedIn.has(name)));
  // a line nobody typed into yet is not asked about: the module would only refuse it (no article yet)
  const asked = adding && typedIn.size > 0 && JSON.stringify(typedOnly(readDraft(entity.fields, typed, adding).values));
  useEffect(() => {
    if (!asked) return;
    const control = new AbortController();
    const timer = window.setTimeout(() => {
      api.preview(module, child, { ...(JSON.parse(asked) as Record<string, Value>), [parent]: parentId }, undefined, control.signal).then((record) => {
        if (record._refused) return;
        setWorked(record);
        const open = typed.filter((name) => !typedIn.has(name) && name in record);
        if (!open.length) return;
        const titles = Object.fromEntries(Object.entries(record._refs ?? {}).map(([name, ref]) => [name, ref]));
        const filled = toDraft(entity.fields, open, record, titles);
        setAdding((current) => current && { values: { ...current.values, ...filled.values }, titles: { ...current.titles, ...filled.titles } });
      }, () => undefined);
    }, 300);
    return () => {
      window.clearTimeout(timer);
      control.abort();
    };
    // the columns and the record only change with the screen; what is asked depends on what is typed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  // Enter in the new line goes on to its next cell and, in the last, adds it and opens the next line; Esc lets it go.
  // A picker (in the page's top layer) keeps its own keys.
  const onAddKeys = (event: KeyboardEvent<HTMLTableRowElement>) => {
    const target = event.target as HTMLElement;
    if (event.defaultPrevented || !adding || !event.currentTarget.contains(target)) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      return stopAdding(true);
    }
    const column = writable.find((name) => target.id === cellId(name));
    if (event.key !== "Enter" || !column) return;
    // a list nothing is picked from yet opens, as on a click
    if (target.tagName !== "INPUT" && !(isPicked(entity.fields[column] as Field) && !isBlank(adding.values[column]))) return;
    event.preventDefault();
    if (!focusAfter(column)) void add(true);
  };

  if (items.length === 0 && !adding && !canWrite) return <Notice title={copy.record.linesEmpty(entity.label.many)} />;
  const dialog = opened && (
    <LineDialog
      module={module}
      child={child}
      entity={entity}
      columns={[...shown.filter((column) => isEditable(entity.fields[column]) || spanOf(entity.fields[column], typed)), ...days]}
      line={opened === "new" ? null : opened}
      parent={parent}
      parentId={parentId}
      onClose={() => setOpened(null)}
      onDone={() => {
        setOpened(null);
        onChanged();
      }}
    />
  );
  if (narrow)
    return (
      <>
        <LineRows entity={entity} columns={shown} items={items} canWrite={canWrite} onOpen={setOpened} onAdd={() => setOpened("new")} />
        {dialog}
      </>
    );

  // Where even the kept columns do not fit, the lines scroll sideways: an amount is never cut.
  return (
    // room on both sides, so the first and last cells' controls (wider than their cell) are not cut
    <div ref={wrap} className="-mx-2 overflow-x-auto px-2">
      {canWrite && (
        <div className="flex h-10 items-center">
          {adding ? (
            <span className="flex items-center gap-2">
              <Button size="sm" loading={busy} onClick={() => void add()}>
                {copy.record.addLineSubmit}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => stopAdding(true)}>
                {copy.record.cancel}
              </Button>
            </span>
          ) : (
            <button ref={addButton} type="button" onClick={startAdding} className="-ml-2 inline-flex h-8 items-center gap-1.5 rounded-inner px-2 text-small font-medium text-ink-muted transition-colors duration-100 hover:bg-surface-tint hover:text-ink">
              <Plus className="size-4" aria-hidden />
              {copy.record.addLine(entity.label.one)}
            </button>
          )}
        </div>
      )}
      <table className="w-full table-fixed border-collapse text-body" style={{ minWidth: shareSum + (canWrite ? REMOVE_PX : 0) }}>
        <colgroup>
          {inline.map((column, index) => (
            <col key={column} style={{ width: `${((fitted.widths[index] ?? 1) / shareSum) * 100}%` }} />
          ))}
          {canWrite && <col style={{ width: `${REMOVE_PX}px` }} />}
        </colgroup>
        <thead>
          <tr className="h-9 border-b border-hairline">
            {inline.map((column) => (
              <th key={column} scope="col" data-live-path={fieldPathOf(child, column)} title={entity.fields[column]?.label || column} className={cn(CELL, "truncate text-meta font-medium text-ink-muted", alignOf(entity.fields[column]))}>
                {entity.fields[column]?.label || column}
              </th>
            ))}
            {canWrite && <th />}
          </tr>
        </thead>
        <tbody>
          {adding && (
            <tr className="h-13 border-b border-hairline" onKeyDown={onAddKeys}>
              {inline.map((column) => {
                const field = entity.fields[column] as Field;
                const [first, last] = spanOf(field, typed) ?? [];
                return (
                  <td key={column} className={cn(CELL, alignOf(field))}>
                    {first && last ? (
                      <SpanButton
                        id={cellId(column)}
                        text={(lineValue(column) as string | null) || spanText(adding.values[first], adding.values[last])}
                        from={parseDate(String(adding.values[first] ?? ""))}
                        to={parseDate(String(adding.values[last] ?? ""))}
                        invalid={Boolean(invalid[first] ?? invalid[last])}
                        onPick={(from, to) => {
                          setTypedIn((current) => new Set(current).add(first).add(last));
                          setAdding({ ...adding, values: { ...adding.values, [first]: from && formatDate(from), [last]: to && formatDate(to) } });
                        }}
                        className={cn(SPAN_CELL, "data-[invalid=true]:text-danger")}
                      />
                    ) : isEditable(field) ? (
                      <span className={cn("-mx-2 block", NUMERIC.has(field.type) && "[&_input]:text-right")}>
                        <FieldEditor
                          id={cellId(column)}
                          module={module}
                          field={field}
                          label={field.label || column}
                          value={adding.values[column] ?? null}
                          title={adding.titles[column]}
                          invalid={invalid[column]}
                          first={column === writable[0]}
                          values={{ ...adding.values, [parent]: parentId }}
                          onChange={(value, title) => {
                            setTypedIn((current) => new Set(current).add(column));
                            setAdding({ values: { ...adding.values, [column]: value }, titles: title === undefined ? adding.titles : { ...adding.titles, [column]: title } });
                            // what is picked from a list moves on, as Enter does; after the picker gave the focus back
                            if (isPicked(field) && !isBlank(value)) window.setTimeout(() => focusAfter(column));
                          }}
                        />
                      </span>
                    ) : isBlank(lineValue(column) as Value) ? (
                      <span className="text-ink-faint">–</span>
                    ) : (
                      <span className="text-ink-body">
                        <FieldValue field={field} name={column} record={{ ...worked, [column]: lineValue(column), _refs: worked._refs } as DataRecord} />
                      </span>
                    )}
                  </td>
                );
              })}
              <td />
            </tr>
          )}
          {items.map((line) => {
            const mayChange = canWrite && Boolean(line._can?.update);
            return (
              <tr key={line.id} className="group/line h-11 border-b border-hairline">
                {inline.map((column, index) => {
                  const field = entity.fields[column] as Field;
                  const active = editing?.id === line.id && editing.column === column;
                  const value = <FieldValue field={field} name={column} record={line} />;
                  const [first, last] = spanOf(field, typed) ?? [];
                  return (
                    <td key={column} data-live-path={fieldPathOf(child, column)} className={cn(CELL, alignOf(field), "text-ink")}>
                      {active && field.type === "date" ? (
                        <span className="-mx-2 block">
                          <DayInput
                            // eslint-disable-next-line jsx-a11y/no-autofocus -- the person just chose to change this cell
                            autoFocus
                            aria-label={field.label || column}
                            value={editing.text}
                            onFocus={(event) => event.target.select()}
                            aria-invalid={Boolean(typingProblem(field, editing.text))}
                            onChange={(text) => setEditing({ ...editing, text })}
                            onPicked={(text) => void commit(text)}
                            onBlur={() => void commit()}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") void commit();
                              if (event.key === "Escape") {
                                event.stopPropagation();
                                setEditing(null);
                              }
                            }}
                            className="h-8 px-2 pr-9"
                          />
                        </span>
                      ) : active ? (
                        <input
                          // eslint-disable-next-line jsx-a11y/no-autofocus -- the person just chose to change this cell
                          autoFocus
                          aria-label={field.label || column}
                          inputMode={INPUT_MODES[field.type]}
                          value={editing.text}
                          onFocus={(event) => event.target.select()}
                          aria-invalid={Boolean(typingProblem(field, editing.text))}
                          onChange={(event) => setEditing({ ...editing, text: typedText(field, event.target.value) })}
                          onBlur={() => void commit()}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") void commit();
                            if (event.key === "Escape") {
                              event.stopPropagation();
                              setEditing(null);
                            }
                          }}
                          className={cn(FIELD, "-mx-2 h-8 w-[calc(100%+1rem)] px-2", alignOf(field))}
                        />
                      ) : field.type === "bool" ? (
                        <Switch label={field.label || column} checked={Boolean(line[column])} disabled={!mayChange || !isEditable(field)} onChange={(checked) => void api.update(module, child, line.id, { [column]: checked }).then(onChanged, complain)} />
                      ) : mayChange && first && last ? (
                        <SpanButton text={editText(field, line[column]) || null} placeholder="–" from={(line[first] ?? null) as string | null} to={(line[last] ?? null) as string | null} onPick={(from, to) => void save(line, { [first]: from, [last]: to })} className={SPAN_CELL} />
                      ) : mayChange && isEditable(field) ? (
                        <button
                          type="button"
                          aria-label={copy.record.edit(field.label || column)}
                          aria-haspopup={isPicked(field) ? "listbox" : undefined}
                          onClick={(event) => {
                            pickedFrom.current = event.currentTarget;
                            if (isPicked(field)) setPicking({ line, column });
                            else setEditing({ id: line.id, column, text: editText(field, line[column]) });
                          }}
                          className={cn("-mx-2 block h-8 w-[calc(100%+1rem)] cursor-text truncate rounded-inner px-2 transition-colors duration-100 hover:bg-surface-sunken", isPicked(field) && "cursor-pointer", alignOf(field))}
                        >
                          {value}
                        </button>
                      ) : (
                        <span className={cn("block truncate", !isEditable(field) && "text-ink-body")}>{value}</span>
                      )}
                      {index === 0 && under.length > 0 &&
                        (mayChange ? (
                          <button type="button" aria-label={copy.record.edit(line._title)} onClick={() => setOpened(line)} className="-mx-2 mb-1.5 block w-[calc(100%+1rem)] truncate rounded-inner px-2 text-left transition-colors duration-100 hover:bg-surface-sunken">
                            <LineFacts entity={entity} names={under} line={line} />
                          </button>
                        ) : (
                          <span className="mb-1.5 block truncate">
                            <LineFacts entity={entity} names={under} line={line} />
                          </span>
                        ))}
                    </td>
                  );
                })}
                {canWrite && (
                  <td className="text-right">
                    {line._can?.delete && (
                      <button type="button" aria-label={copy.record.removeLine(entity.label.one)} title={copy.record.removeLine(entity.label.one)} onClick={() => setRemoving({ line, busy: false })} className="inline-grid size-7 place-items-center rounded-inner text-ink-muted opacity-0 transition-opacity duration-100 group-hover/line:opacity-100 hover:bg-surface-tint hover:text-ink focus-visible:opacity-100 touch:size-11 touch:opacity-100">
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {picking && (
        <FieldPicker
          anchor={pickedFrom}
          module={module}
          field={entity.fields[picking.column] as Field}
          label={entity.fields[picking.column]?.label || picking.column}
          selected={(picking.line[picking.column] ?? null) as Value}
          values={picking.line as Record<string, Value>}
          onClose={() => setPicking(null)}
          onPick={(value) => void pick(picking.line, picking.column, value)}
        />
      )}
      {dialog}
      {removing && <ConfirmDialog title={copy.record.removeLine(entity.label.one)} text={copy.record.removeLineText(removing.line._title)} confirmLabel={copy.record.removeLine(entity.label.one)} busy={removing.busy} onConfirm={() => void remove(removing.line)} onClose={() => setRemoving(null)} />}
    </div>
  );
}
