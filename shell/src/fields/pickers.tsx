import { useEffect, useRef, useState, type RefObject } from "react";
import type { DataRecord, Entity, Field, FieldType, ListScreen, Meta, Option, Value, Where } from "../api";
import { copy } from "../copy";
import { Thumbnail } from "../files/Viewer";
import { formatValue } from "../lib/format";
import { entityAt, nameField } from "../lib/screens";
import { useLoad } from "../lib/useLoad";
import { useOrg } from "../org";
import { CreateDialog } from "../record/CreateDialog";
import { Picker, type PickOption } from "../ui/Picker";
import { StatusMark } from "../ui/StatusMark";
import type { Form } from "./useForm";

const SEARCH_WAIT_MS = 150;
const FOUND_PER_PAGE = 50;
// what such a field holds is an id: ordered by it, records would stand in no order a person sees
const HOLDS_ID = new Set<FieldType>(["ref", "person", "file"]);
// columns of the target's list that say nothing beside a title in one line
const NO_HINT = new Set<FieldType>(["file", "longtext", "bool"]);
const HINT_FIELDS = 2;

type PickerProps = { anchor: RefObject<HTMLElement | null>; module: string; field: Field; label: string; selected: Value; findOnly?: boolean; values?: Record<string, Value>; onPick: (value: Value, title: string) => void; onClose: () => void };

function useTyped(): { text: string; onSearch: (text: string) => void } {
  const [text, setText] = useState("");
  const timer = useRef<number>(undefined);
  const onSearch = (next: string) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setText(next.trim()), SEARCH_WAIT_MS);
  };
  return { text, onSearch };
}

type Paged<T> = { key: string; items: T[]; total: number; full: boolean };

// What a search finds, a page at a time. `more` asks for the next page while there is one; while a page loads it
// does nothing, and `loading` speaks only of the first page, so the list does not dim while it grows.
export function usePaged<T>(key: string, load: (page: { limit: number; offset: number }, signal: AbortSignal) => Promise<{ items: T[]; total: number }>) {
  const [asked, setAsked] = useState<{ key: string; before: T[] }>({ key, before: [] });
  const before = asked.key === key ? asked.before : [];
  const offset = before.length;
  const found = useLoad(`${offset}:${key}`, async (signal): Promise<Paged<T>> => {
    const page = await load({ limit: FOUND_PER_PAGE, offset }, signal);
    return { key, items: [...before, ...page.items], total: page.total, full: page.items.length === FOUND_PER_PAGE };
  });
  const held = found.data?.key === key ? found.data : undefined;
  const more = held?.full && held.items.length < held.total ? () => !found.loading && setAsked({ key, before: held.items }) : undefined;
  return { items: found.data?.items ?? [], loading: found.loading && offset === 0, more };
}

// The target's own list, whose order and columns its picker follows.
function ownList(meta: Meta, module: string, entity: Entity): ListScreen | undefined {
  const list = entity.list_screen ? meta.modules[module]?.screens[entity.list_screen] : undefined;
  return list?.kind === "list" ? list : undefined;
}

// The order a person looks for a record in: as the target's own list has it, else by what its title is made of,
// else by its name.
export function pickOrder(meta: Meta, module: string, entity: Entity): string | undefined {
  return ownList(meta, module, entity)?.sort || titleOrder(entity);
}

function titleOrder(entity: Entity): string | undefined {
  const titled = (entity.titled_by ?? []).filter((name) => entity.fields[name] && !HOLDS_ID.has(entity.fields[name].type));
  const named = nameField(entity);
  return (titled.length ? titled : named ? [named] : []).join(",") || undefined;
}

// A quiet line that tells records with similar titles apart: the first columns of the target's own list beside it.
function hintFields(meta: Meta, module: string, entity: Entity): string[] {
  return (ownList(meta, module, entity)?.columns ?? []).filter((name) => entity.fields[name] && !NO_HINT.has(entity.fields[name].type) && !entity.titled_by?.includes(name)).slice(0, HINT_FIELDS);
}

function hintOf(entity: Entity, fields: string[], record: DataRecord): string {
  return fields.flatMap((name) => formatValue(entity.fields[name] as Field, record[name], record, name) || []).join(" · ");
}

// The records a reference offers (`where`), and of them those whose fields hold what this record's fields hold
// (`match`: a contact of the customer chosen).
function offered(field: Field, values: Record<string, Value>): Where {
  return { ...field.where, ...Object.fromEntries(Object.entries(field.match ?? {}).map(([theirs, ours]) => [theirs, values[ours] ?? null])) };
}

// A required reference of a new record with exactly one record to pick is filled with it and stays changeable: an
// employee with one leave account files a request without picking it.
export function useOnlyChoice(module: string, fields: Record<string, Field>, names: string[], form: Form) {
  const { api, meta } = useOrg();
  const { values } = form.draft;
  const open = names.filter((name) => fields[name]?.type === "ref" && fields[name]?.required && values[name] == null);
  const asked = JSON.stringify(open.map((name) => [name, offered(fields[name] as Field, values)]));
  useEffect(() => {
    const control = new AbortController();
    for (const [name, where] of JSON.parse(asked) as [string, Where][]) {
      const target = entityAt(meta, module, fields[name]?.to ?? "");
      if (!target) continue;
      api.list(target.module, target.name, { where, limit: 2 }, control.signal).then(
        ({ items: [only, other] }) => only && !other && form.change(name, only.id, only._title),
        () => undefined,
      );
    }
    return () => control.abort();
    // `form` changes with every keystroke; what is asked depends only on the open references and what they match
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, meta, module, asked]);
}

// Finds a record of another entity while typing, among those the field offers (`where`), in the order of the
// target's own list and page by page to the last; a target with a photo shows it beside each. Whoever may create
// one can do it right here, with the typed name.
function RefPicker({ anchor, module, field, label, selected, findOnly = false, values = {}, onPick, onClose }: PickerProps) {
  const { api, meta } = useOrg();
  const target = entityAt(meta, module, field.to ?? "");
  const { text, onSearch } = useTyped();
  const [creating, setCreating] = useState<string | null>(null);
  const matched = Object.fromEntries(Object.entries(field.match ?? {}).map(([theirs, ours]) => [theirs, values[ours] ?? null]));
  const where = offered(field, values);
  const found = usePaged(`${field.to}?${text}&${JSON.stringify(where)}`, (page, signal) => (target ? api.list(target.module, target.name, { q: text, where, sort: pickOrder(meta, target.module, target.entity), ...page }, signal) : Promise.resolve({ items: [], total: 0 })));
  if (!target) return null;
  const photo = Object.entries(target.entity.fields).find(([, shown]) => shown.images)?.[0];
  const hinted = hintFields(meta, target.module, target.entity);
  if (creating !== null) {
    const named = nameField(target.entity);
    return <CreateDialog module={target.module} entityName={target.name} initial={{ ...(named && creating ? { [named]: creating } : {}), ...Object.fromEntries(Object.entries(matched).filter(([, wanted]) => wanted !== null)) }} onClose={onClose} onCreated={(record) => onPick(record.id, record._title)} />;
  }
  return (
    <Picker
      anchor={anchor}
      label={label}
      options={found.items.map((record) => ({
        value: record.id,
        label: record._title,
        hint: hintOf(target.entity, hinted, record) || undefined,
        picture: photo && (record[photo] ? <Thumbnail api={api} file={{ id: String(record[photo]), name: record._title }} className="size-11" /> : <span aria-hidden className="size-11 shrink-0 rounded-inner bg-surface-tint" />),
      }))}
      selected={selected === null ? null : String(selected)}
      loading={found.loading}
      searched={text}
      width={photo || hinted.length ? 420 : 320}
      onSearch={onSearch}
      onMore={found.more}
      onPick={(option) => onPick(option.value, option.label)}
      onClear={field.required ? undefined : () => onPick(null, "")}
      onClose={onClose}
      create={target.entity.can.create && !findOnly ? { label: (typed) => (typed ? copy.picker.create(typed) : copy.picker.createBlank(target.entity.label.one)), run: setCreating } : undefined}
    />
  );
}

function PersonPicker({ anchor, field, label, selected, onPick, onClose }: PickerProps) {
  const { api } = useOrg();
  const { text, onSearch } = useTyped();
  const found = usePaged(`people?${text}`, (page, signal) => api.people(text, page, signal));
  return (
    <Picker
      anchor={anchor}
      label={label}
      options={found.items.map((person) => ({ value: person.id, label: person.name, hint: person.email || undefined }))}
      selected={selected === null ? null : String(selected)}
      loading={found.loading}
      searched={text}
      width={340}
      onSearch={onSearch}
      onMore={found.more}
      onPick={(option) => onPick(option.value, option.label)}
      onClear={field.required ? undefined : () => onPick(null, "")}
      onClose={onClose}
    />
  );
}

export function choiceOptions(field: Field, options: Option[] = field.options ?? []): PickOption[] {
  return options.map((option) => ({ value: option.value, label: option.label, mark: <StatusMark field={field} value={option.value} /> }));
}

function ChoicePicker({ anchor, field, label, selected, onPick, onClose }: PickerProps) {
  return (
    <Picker
      anchor={anchor}
      label={label}
      options={choiceOptions(field)}
      selected={selected === null ? null : String(selected)}
      width={200}
      onPick={(option) => onPick(option.value, option.label)}
      onClear={field.required || field.default != null ? undefined : () => onPick(null, "")}
      onClose={onClose}
    />
  );
}

const PICKERS: Partial<Record<Field["type"], (props: PickerProps) => React.ReactNode>> = { ref: RefPicker, person: PersonPicker, choice: ChoicePicker };

export function isPicked(field: Field): boolean {
  return field.type in PICKERS;
}

export function FieldPicker(props: PickerProps) {
  const Chosen = PICKERS[props.field.type];
  return Chosen ? <Chosen {...props} /> : null;
}
