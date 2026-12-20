import type { Action, DataRecord, DeclaredTone, Entity, Field, Meta, Module, RecordScreen, RelatedGroup, RelatedSpec, Screen, Section, Value } from "../api";
import { evaluate } from "./expressions";
import { dayAhead, formatValue, localDay, NUMERIC } from "./format";
import { textWidth } from "./measure";
import { wordTone } from "../sdk/ui/table/values";

// A page of a module: one of its navigation items. An item of a further entry (`navigation.more`) carries the
// group that entry names („Lager“) as `under` and the entry's title („Rücklieferungen“) as `entry`.
export type Subpage = { screen: string; label: string; icon?: string; under?: string; entry?: string };

// The address of a module's settings page: no screen is called so, for a screen's name starts with a letter.
export const SETTINGS = "_settings";

// Up to this many pages of a module stand as tabs above the page; a module with more lists them beside it.
export const MOST_TABS = 3;

const START_KINDS: Screen["kind"][] = ["canvas", "dashboard", "grid", "map", "list", "board", "tree", "custom"];

// A module's pages as this person gets them: its navigation items, those of its further entries after the main ones;
// a module without navigation has every screen but the record screens.
export function moduleSubpages(meta: Meta, module: string): Subpage[] {
  const found = meta.modules[module];
  if (!found) return [];
  // A module that did not load may come without its screens; its declared items still lead to its notice.
  const declared = meta.navigation.flatMap(({ group, items }) =>
    items.filter((item) => item.module === module && (found.state !== "ok" || found.screens[item.screen])).map(({ screen, label, icon, entry }) => ({ screen, label, ...(icon ? { icon } : {}), ...(entry && group ? { under: group, entry } : {}) })),
  );
  if (declared.length || found.unlisted) return declared.toSorted((first, second) => Number(Boolean(first.under)) - Number(Boolean(second.under)));
  return Object.entries(found.screens).flatMap(([name, shown]) => (shown.kind === "record" ? [] : [{ screen: name, label: shown.title }]));
}

// What a page of a module is called: as its navigation names it („Tauchplan“), else its screen's own title.
export function pageTitle(meta: Meta, module: string, screen: string | undefined): string | null {
  if (!screen) return null;
  return moduleSubpages(meta, module).find((page) => page.screen === screen)?.label ?? meta.modules[module]?.screens[screen]?.title ?? null;
}

// The module's main list as its navigation shows it: the first of its main pages, else one further down. An empty
// module's examples offer its first record (frame/preview.tsx).
export function mainList(meta: Meta, module: string): { screen: string; entity: string; under: boolean } | null {
  const found = meta.modules[module];
  const lists = moduleSubpages(meta, module).flatMap(({ screen, under }) => {
    const shown = found?.screens[screen];
    return shown?.kind === "list" ? [{ screen, entity: shown.entity, under: Boolean(under) }] : [];
  });
  return lists.find(({ under }) => !under) ?? lists[0] ?? null;
}

// Whether every page of a module is written as code, as a workshop writes an app (docs/SCREENS.md, "The workshop's
// pages"): such pages read through the SDK alone, so the examples can feed them.
export function writtenAsCode(meta: Meta, module: string): boolean {
  const found = meta.modules[module];
  const pages = moduleSubpages(meta, module);
  return pages.length > 0 && pages.every(({ screen }) => found?.screens[screen]?.kind === "custom");
}

// The entity an empty module's first record is of: its main list's, else (an app written as code has no list) the
// first top entity the person may add to that no other points at, a plan's jobs rather than its fitters.
export function mainEntity(meta: Meta, module: string): string | null {
  const list = mainList(meta, module);
  if (list) return list.entity;
  const entities = Object.entries(meta.modules[module]?.entities ?? {});
  const pointedAt = new Set(entities.flatMap(([, entity]) => Object.values(entity.fields).flatMap((field) => (field.to ? [field.to.split(".").pop()!] : []))));
  const tops = entities.filter(([, entity]) => !entity.parent && entity.can.create).map(([name]) => name);
  return tops.find((name) => !pointedAt.has(name)) ?? tops[0] ?? null;
}

// Whether a screen has nothing this person may read: everyone opens every module and its screens, the person's
// rights decide the records. A dashboard reads nothing when none of its parts does; a table or custom screen
// asks its module, which applies the rights itself.
export function readsNothing(found: Module, screen: Screen): boolean {
  const reads = (entity: string) => found.entities[entity]?.can.read ?? false;
  if ("entity" in screen) return !reads(screen.entity);
  if (screen.kind !== "dashboard") return false;
  const parts = [...screen.tiles, ...(screen.charts ?? []), ...screen.lists];
  return parts.length > 0 && !parts.some((part) => reads(part.entity));
}

// Where a click on a module leads: its first page, else its first screen that stands on its own; nowhere for a
// module whose navigation leaves this person no entry.
export function moduleStart(meta: Meta, module: string): string | null {
  if (meta.modules[module]?.unlisted) return null;
  const first = moduleSubpages(meta, module)[0];
  if (first) return first.screen;
  const screens = Object.entries(meta.modules[module]?.screens ?? {});
  for (const kind of START_KINDS) {
    const found = screens.find(([, screen]) => screen.kind === kind);
    if (found) return found[0];
  }
  return null;
}

export function entityAt(meta: Meta, ownModule: string, reference: string): { module: string; name: string; entity: Entity } | null {
  const [first = "", second] = reference.split(".");
  const [module, name] = second === undefined ? [ownModule, first] : [first, second];
  const entity = meta.modules[module]?.entities[name];
  return entity ? { module, name, entity } : null;
}

// The record screen draws field sections side by side as columns and everything with rows of its own as tabs.
const MAX_COLUMNS = 3;

export function recordLayout(screen: RecordScreen): { columns: Section[]; tabs: Section[] } {
  const fieldSections = screen.sections.filter((section) => section.fields?.length);
  const columns = fieldSections.slice(0, MAX_COLUMNS);
  return { columns, tabs: screen.sections.filter((section) => !columns.includes(section)) };
}

// What the record screen declares for a group of records that point here (`related`), if anything.
export function relatedSpec(screen: RecordScreen, module: string, group: RelatedGroup): RelatedSpec | undefined {
  return screen.related?.find((spec) => (spec.entity.includes(".") ? spec.entity : `${module}.${spec.entity}`) === `${group.module}.${group.entity}` && (!spec.via || spec.via === group.via));
}

// The groups of records that point here, as tabs: those the screen declares first, in its order, then the others as
// they come. An entity declared with its `via` shows through that reference only (an order's returns, not the
// returns it is charged for).
export function relatedGroups(screen: RecordScreen, module: string, groups: RelatedGroup[]): RelatedGroup[] {
  const declared = screen.related ?? [];
  const named = (group: RelatedGroup) => declared.some((spec) => spec.via && (spec.entity.includes(".") ? spec.entity : `${module}.${spec.entity}`) === `${group.module}.${group.entity}`);
  const at = (group: RelatedGroup) => {
    const spec = relatedSpec(screen, module, group);
    return spec ? declared.indexOf(spec) : declared.length;
  };
  return groups.filter((group) => relatedSpec(screen, module, group) || (screen.others !== false && !named(group))).toSorted((one, other) => at(one) - at(other));
}

// Whether a manifest's condition (`when` of a related group: returns only of an order that rented something) holds
// for a record as this person sees it. The runtime decides what may be done; this only decides what is offered.
export function holdsFor(condition: string, entity: Entity, record: DataRecord, me: string): boolean {
  const values = Object.fromEntries(Object.entries(record).map(([name, value]) => [name, NUMERIC.has(entity.fields[name]?.type ?? "") && value !== null && value !== "" ? Number(value) : value]));
  return evaluate(condition, { record: values, me, now: new Date() }) === true;
}

export function isEditable(field: Field | undefined): field is Field {
  return Boolean(field) && !field?.readonly;
}

// The fields of the "anlegen" form: what the record screen shows, in its order, then required fields it leaves out.
// A field that actions set (a status) is not asked for: a new record starts at its default and moves by its actions;
// without a default a required one is asked all the same, or the record could not be made.
export function formFields(entity: Entity, screen: RecordScreen | undefined, actions: Record<string, Action> = {}): string[] {
  const shown = (screen?.sections ?? []).flatMap((section) => section.fields ?? []);
  const required = Object.keys(entity.fields).filter((name) => entity.fields[name]?.required);
  const order = screen ? [...shown, ...required] : Object.keys(entity.fields);
  const moved = new Set(Object.values(actions).filter((action) => action.entity === screen?.entity).flatMap((action) => Object.keys(action.set ?? {})));
  const startsBy = (name: string) => moved.has(name) && !(entity.fields[name]?.required && entity.fields[name]?.default == null);
  return [...new Set(order)].filter((name) => name !== entity.parent && isEditable(entity.fields[name]) && !startsBy(name));
}

type Person = Pick<Meta["me"], "id" | "name">;

// The words a manifest may write as a default (the runtime's VALUE_KEYWORDS), as what they stand for when a form opens;
// a date's default may also be some days from today (`today+7`).
const DEFAULT_WORDS: Partial<Record<Field["type"], Record<string, (me: Person, now: Date) => Value>>> = {
  date: { today: (_, now) => localDay(now) },
  datetime: { now: (_, now) => new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString() },
  person: { me: (me) => me.id },
};

// The declared defaults of a new form; a person picked by default is shown by name.
export function defaultValues(fields: Record<string, Field>, names: string[], me: Person, now = new Date()): { values: Record<string, Value>; titles: Record<string, string> } {
  const values: Record<string, Value> = {};
  const titles: Record<string, string> = {};
  for (const name of names) {
    const field = fields[name];
    if (field?.default == null) continue;
    const word = DEFAULT_WORDS[field.type]?.[String(field.default)];
    const day = field.type === "date" ? dayAhead(String(field.default), now) : undefined;
    values[name] = word?.(me, now) ?? day ?? field.default;
    if (word && field.type === "person") titles[name] = me.name;
  }
  return { values, titles };
}

// The field a typed name goes into when a record is created from a picker.
export function nameField(entity: Entity): string | null {
  const texts = Object.entries(entity.fields).filter(([, field]) => field.type === "text" && !field.readonly);
  return (texts.find(([, field]) => field.required) ?? texts[0])?.[0] ?? null;
}

export function recordActions(module: Module, entity: string, record: DataRecord): [string, Action][] {
  const available = new Set(record._actions ?? []);
  return Object.entries(module.actions).filter(([name, action]) => action.entity === entity && available.has(name));
}

export function needsDialog(action: Action): boolean {
  return Boolean(action.confirm || action.preview) || Object.keys(action.params ?? {}).length > 0;
}

export type FieldMove =
  | { kind: "action"; action: string }
  | { kind: "write" }
  | { kind: "refused"; reason: "not_now"; action: string }
  | { kind: "refused"; reason: "not_allowed" };

// Giving a choice field another value: a card dragged to another column, a status picked on the record. If an
// action declares that it sets this value, the change is that action (its rules, mail and events apply) and is
// refused while the action is not available. Only a value no action sets is written directly, and only by someone
// who may change the record.
export function fieldMove(module: Module, entity: string, field: string, record: DataRecord, target: Value): FieldMove {
  const setters = Object.entries(module.actions).filter(([, action]) => action.entity === entity && action.set?.[field] === target);
  const [first] = setters;
  if (first) {
    const available = setters.find(([name]) => record._actions?.includes(name));
    return available ? { kind: "action", action: available[0] } : { kind: "refused", reason: "not_now", action: first[1].label };
  }
  return isEditable(module.entities[entity]?.fields[field]) && record._can?.update ? { kind: "write" } : { kind: "refused", reason: "not_allowed" };
}

// A board's columns: one per option of a choice, yes and no, or for a reference or a person one per record or person
// its cards point at, by name, with the cards that point at none last. `key` is what a card's value reads as.
export type BoardColumn = { key: string; value: Value; label: string };

export function boardColumns(field: Field, name: string, records: DataRecord[], without: string): BoardColumn[] {
  if (field.type === "choice") return (field.options ?? []).map((option) => ({ key: option.value, value: option.value, label: option.label }));
  if (field.type === "bool") return [true, false].map((value) => ({ key: String(value), value, label: formatValue(field, value) }));
  const found = new Map<string, BoardColumn>();
  for (const record of records) {
    const value = (record[name] ?? null) as Value;
    const key = boardKey(field, value);
    if (!found.has(key)) found.set(key, { key, value, label: value === null ? without : formatValue(field, value, record, name) });
  }
  return [...found.values()].sort((one, other) => Number(one.value === null) - Number(other.value === null) || one.label.localeCompare(other.label, "de"));
}

// The column a value stands in: an empty yes-or-no is a no.
export function boardKey(field: Field, value: unknown): string {
  if (field.type === "bool") return String(Boolean(value));
  return value === null || value === undefined ? "" : String(value);
}

export function rowsThatFit(height: number, rowHeight: number, least = 3): number {
  return Math.max(least, Math.floor(height / rowHeight));
}

export function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / size));
}

// A tone a manifest gives an option wins; without one the platform keeps marks calm by itself.
export type Tone = "open" | "neutral" | "quiet" | "good" | "bad" | DeclaredTone;

// Status marks stay calm: the first option is where things start (a ring), the rest is filled ink. Only values that
// plainly mean won or lost get the one green and the one red.
const TONE_WORDS: Record<string, Tone> = {
  accepted: "good", won: "good", done: "good", paid: "good", completed: "good", approved: "good", active: "good",
  declined: "bad", lost: "bad", rejected: "bad", cancelled: "bad", overdue: "bad", failed: "bad",
  paused: "quiet", expired: "quiet", former: "quiet", inactive: "quiet", archived: "quiet",
};

export function toneOf(field: Field, value: string): Tone {
  const option = field.options?.find((one) => one.value === value);
  if (option?.tone) return option.tone;
  // a German step says the same as its English word (sdk/ui/table/values.ts wordTone); under way stays ink
  const said = TONE_WORDS[value] ?? { good: "good" as const, bad: "bad" as const, info: null, none: null }[wordTone(option?.label, value) ?? "none"];
  return said ?? (field.options?.[0]?.value === value ? "open" : "neutral");
}

// Room is shared by what there is to read: the longest value of a column, or its heading, as wide as it is drawn.
const HEADING_PX = 12;
const LABEL_PX = 13;
const VALUE_PX = 14;
const LEAST_PX = 40;
const MOST_PX = 300;
const CELL_PX = 32;
// what stands in front of a value: a choice's dot, a person's initials (ui/Avatar: size-5 and gap-1.5)
const MARKED_PX: Partial<Record<Field["type"], number>> = { choice: 18, person: 26 };
const SWITCH_PX = 36;
const LABEL_GAP_PX = 12;
const VALUE_PAD_PX = 12;

function longestValue(field: Field, name: string, rows: DataRecord[]): number {
  if (field.type === "bool") return SWITCH_PX;
  return Math.max(0, ...rows.map((row) => textWidth(formatValue(field, row[name], row, name), VALUE_PX))) + (MARKED_PX[field.type] ?? 0);
}

// How wide the columns of a table are against each other.
// the least room a cell needs to be filled in: a day with its calendar button, a picked title with its arrow
const TYPED_PX: Partial<Record<Field["type"], number>> = { date: 132, ref: 170, choice: 120, person: 150 };

export function columnWeights(fields: Record<string, Field>, columns: string[], rows: DataRecord[], typing = true): number[] {
  return columns.map((name) => {
    const field = fields[name];
    if (!field) return LEAST_PX + CELL_PX;
    // what is typed or picked in a new line keeps its room in an empty table too: a day with its calendar, a choice
    const typed = typing ? (TYPED_PX[field.type] ?? 0) : 0;
    return Math.min(MOST_PX, Math.max(LEAST_PX, typed, textWidth(field.label || name, HEADING_PX, 500), longestValue(field, name, rows))) + CELL_PX;
  });
}

// A text or a reference in a record's lines gives up room down to this before a column leaves the line.
const TEXT_LEAST_PX = 140;

export type LineColumn = { name: string; need: number; text: boolean; keep: boolean };

// The columns of a record's lines that fit into `room`: texts first shorten (by how much longer than the least they
// are), then the last columns that are not kept (the first, the amounts) leave the line and are shown under it.
export function fitLines(columns: LineColumn[], room: number | null): { shown: string[]; widths: number[] } {
  const least = (column: LineColumn) => (column.text ? Math.min(column.need, TEXT_LEAST_PX) : column.need);
  const sum = (some: LineColumn[], width: (column: LineColumn) => number) => some.reduce((total, column) => total + width(column), 0);
  let shown = columns;
  while (room !== null && sum(shown, least) > room) {
    const leaving = shown.findLastIndex((column, index) => index > 0 && !column.keep);
    if (leaving < 0) break;
    shown = shown.filter((_, index) => index !== leaving);
  }
  const over = room === null ? 0 : Math.max(0, sum(shown, (column) => column.need) - room);
  const spare = sum(shown, (column) => column.need - least(column));
  return { shown: shown.map((column) => column.name), widths: shown.map((column) => column.need - (spare > 0 ? (Math.min(over, spare) * (column.need - least(column))) / spare : 0)) };
}

// The room a record's section of fields needs (its longest label beside its longest value), and the least it
// can do with (the label beside a short value) before it has to go to the next row.
export function sectionNeed(section: Section, fields: Record<string, Field>, record: DataRecord): { need: number; least: number } {
  const known = (section.fields ?? []).flatMap((name) => (fields[name] ? [[name, fields[name]] as const] : []));
  const label = Math.max(0, ...known.map(([name, field]) => textWidth(field.label || name, LABEL_PX)));
  const value = Math.max(0, ...known.map(([name, field]) => longestValue(field, name, [record])));
  const fixed = label + LABEL_GAP_PX + VALUE_PAD_PX;
  return { need: fixed + Math.min(MOST_PX, Math.max(LEAST_PX * 2, value)), least: fixed + LEAST_PX * 2 };
}
