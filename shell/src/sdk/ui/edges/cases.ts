import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import type { CatalogEntry } from "../contract";
import { COLUMNS, orders, PEOPLE } from "../table/example";

// The Grenzfall-Bank's hard data (scripts/grenzfall-bank.mjs): every catalog entry's example turned into the cases
// that break pictures, derived from the example's own props (its rows, options, numbers, words and dates), with a few
// tables of our own where an example cannot show the case (a gantt around today, a table's people). Names stay those
// of the neutral Musterfirma.

export type Props = Record<string, unknown>;
// `many`: entries the case holds where more than fit is the question; `today`: the day the page pretends it is
export type Case = { id: string; title: string; many?: number; today?: string; props: Props };

export const TODAY = "2026-12-10";
export const NEW_YEAR_EVE = "2026-12-30";

// German compound without a space, as a long name of a customer, a service or a step
const LONG = "Grundstücksentwässerungsanlagenwartungsvertrag";
const NAMES = ["Lena Hartmann", "Jonas Weber", "Mia Schulz", "Tim Becker", "Sara Klein", "Paul Wagner", "Emma Wolf", "Noah Schröder", "Lea Neumann", "Ben Schwarz", "Hannah Zimmermann", "Elias Braun"];
// keys whose strings are a choice from a fixed set or a field's name, never words to read
const FIXED = new Set(["type", "tone", "format", "lineFormat", "xFormat", "yFormat", "variant", "kind", "icon", "period", "layout", "justify", "gap", "size", "unit", "per", "align", "multiline", "mode", "selected"]);
// props that hold choices keyed by field or role (who may read what), never words to read
const FIXED_PROPS = new Set(["rights"]);
// keys that identify an entry; widened in scaled copies so they stay unique, else left alone
const IDS = new Set(["id", "key", "value"]);
// numbers that shape the picture, not data
const SHAPE = new Set(["columns", "height", "max", "min", "step", "limit", "width", "gap"]);
const DATE = /^\d{4}-\d{2}-\d{2}/;
const DAY_MS = 86_400_000;

type Plain = Record<string, unknown>;
const isPlain = (value: unknown): value is Plain => typeof value === "object" && value !== null && !Array.isArray(value) && !isValidElement(value);
const isRowList = (value: unknown): value is Plain[] => Array.isArray(value) && value.length > 0 && value.every(isPlain);

// the list of entries a component draws: `rows`, else its first list of objects (`options`, `roles`)
function mainKey(props: Props): string | undefined {
  if (Array.isArray(props.rows)) return "rows";
  return Object.keys(props).find((key) => isRowList(props[key]));
}

// strings at the top that name a field of the rows (`x: "group"`) are never changed
function fieldNames(props: Props): Set<string> {
  const names = new Set<string>();
  for (const value of Object.values(props)) if (isRowList(value)) for (const row of value) for (const key of Object.keys(row)) names.add(key);
  return names;
}

// Walks props, the objects in them and the props of React elements in them, and lets `leaf` replace each string or
// number it may change; functions, field names and fixed choices stay.
type Leaf = (value: string | number, key: string, path: string[]) => unknown;
function walk(value: unknown, leaf: Leaf, key = "", path: string[] = [], fields = new Set<string>()): unknown {
  if (typeof value === "function" || value === null || value === undefined || typeof value === "boolean") return value;
  if (typeof value === "string" || typeof value === "number") {
    if (FIXED.has(key) || FIXED_PROPS.has(path[0] ?? "") || (typeof value === "string" && path.length === 1 && fields.has(value))) return value;
    return leaf(value, key, path);
  }
  if (Array.isArray(value)) return value.map((item, at) => walk(item, leaf, key, [...path, String(at)], fields));
  if (isValidElement(value)) {
    const element = value as ReactElement<Plain>;
    const next: Plain = {};
    for (const [name, inner] of Object.entries(element.props)) next[name] = walk(inner, leaf, name, [...path, "el", name], fields);
    // children go back as separate arguments, as JSX wrote them, so React does not take them for a list without keys
    const { children, ...rest } = next;
    return Array.isArray(children) ? cloneElement(element, rest, ...(children as ReactNode[])) : cloneElement(element, next);
  }
  if (isPlain(value)) return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, walk(inner, leaf, name, [...path, name], fields)]));
  return value;
}

function mapProps(props: Props, leaf: Leaf): Props {
  const fields = fieldNames(props);
  return Object.fromEntries(Object.entries(props).map(([key, value]) => [key, walk(value, leaf, key, [key], fields)]));
}

// Dates keep their form: a month stays the first of a month, a week its weekday; time of day stays.
type Grain = "month" | "week" | "day";
function datesOf(props: Props): string[] {
  const found: string[] = [];
  mapProps(props, (value) => {
    if (typeof value === "string" && DATE.test(value)) found.push(value);
    return value;
  });
  return found;
}
const timeOf = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
function grainOf(dates: string[]): Grain {
  if (dates.every((date) => date.slice(8, 10) === "01")) return "month";
  const weekday = new Date(timeOf(dates[0] ?? TODAY)).getUTCDay();
  return dates.every((date) => new Date(timeOf(date)).getUTCDay() === weekday) ? "week" : "day";
}
function shiftDate(date: string, steps: number, grain: Grain): string {
  const day = new Date(timeOf(date));
  if (grain === "month") day.setUTCMonth(day.getUTCMonth() + steps);
  else day.setUTCDate(day.getUTCDate() + steps * (grain === "week" ? 7 : 1));
  return day.toISOString().slice(0, 10) + date.slice(10);
}
// steps of the grain from one date to another, rounded
function stepsBetween(from: number, to: number, grain: Grain): number {
  if (grain === "month") {
    const a = new Date(from);
    const b = new Date(to);
    return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  }
  return Math.round((to - from) / DAY_MS / (grain === "week" ? 7 : 1));
}
// all dates moved together so that their middle lands on `target`
function centreDates(props: Props, target: string): Props | null {
  const dates = datesOf(props);
  if (!dates.length) return null;
  const times = dates.map(timeOf);
  const grain = grainOf(dates);
  const middle = (Math.min(...times) + Math.max(...times)) / 2;
  const steps = stepsBetween(middle, timeOf(target), grain);
  return mapProps(props, (value) => (typeof value === "string" && DATE.test(value) ? shiftDate(value, steps, grain) : value));
}

// a fixed sequence of factors between 0.5 and 1.5, so a scaled copy is not a repetition
const factor = (at: number) => 0.5 + ((at * 7919) % 1000) / 1000;
const like = (template: number, value: number) => (Number.isInteger(template) ? Math.round(value) : Math.round(value * 100) / 100);

// `count` entries from the example's entries: copies of round `c` widen names and ids by „ c+1“, vary numbers and
// move dates back by the example's span, so a series grows into the past.
function scaled(props: Props, key: string, count: number, keepDates: boolean): Props {
  const base = props[key] as Plain[];
  const dates = datesOf({ [key]: base });
  const grain = dates.length ? grainOf(dates) : "day";
  const times = dates.map(timeOf);
  const span = dates.length ? stepsBetween(Math.min(...times), Math.max(...times), grain) + 1 : 0;
  const rows = Array.from({ length: count }, (_, at) => {
    const round = Math.floor(at / base.length);
    const row = base[at % base.length] ?? {};
    if (!round) return row;
    return walk(row, (value) => {
      if (typeof value === "number") return like(value, value * factor(at));
      if (DATE.test(value)) return keepDates ? value : shiftDate(value, -round * span, grain);
      return `${value} ${round + 1}`;
    }) as Plain;
  });
  // as a query returns them: oldest first
  const first = Object.keys(base[0] ?? {}).find((name) => typeof base[0]?.[name] === "string" && DATE.test(String(base[0]?.[name])));
  if (first && !keepDates) rows.sort((a, b) => String(a[first]).localeCompare(String(b[first])));
  return { ...props, [key]: rows };
}

// the numbers a case changes: those of the entries and a figure's own value
const isData = (key: string, path: string[]) => !path.some((part) => SHAPE.has(part)) && (path.length > 1 || ["value", "previous", "target"].includes(key));
function numbers(props: Props, change: (value: number, at: number) => number | null): Props | null {
  let seen = 0;
  const next = mapProps(props, (value, key, path) => {
    if (typeof value !== "number" || !isData(key, path)) return value;
    seen += 1;
    return change(value, Number(path[1] ?? 0));
  });
  return seen ? next : null;
}

function long(props: Props): Props {
  return mapProps(props, (value, key) => {
    if (typeof value !== "string" || DATE.test(value) || IDS.has(key) || !value.trim()) return value;
    return `${LONG}${value.replace(/\s+/g, "")}`;
  });
}

// every entry without some of its values: numbers null, words and dates gone
function missing(props: Props, key: string | undefined): Props | null {
  if (!key) return numbers(props, () => null);
  const rows = (props[key] as Plain[]).map((row, at) =>
    Object.fromEntries(
      Object.entries(row).flatMap(([name, value], field) => {
        if (IDS.has(name) || (at + field) % 2 === 1) return [[name, value]];
        return typeof value === "number" ? [[name, null]] : [];
      }),
    ),
  );
  return { ...props, [key]: rows };
}

// many people and labels in one entry: lists of words in an entry grow to twelve
function crowded(props: Props, key: string | undefined): Props | null {
  if (!key) return null;
  let grew = false;
  const rows = (props[key] as Plain[]).map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([name, value]) => {
        if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return [name, value];
        grew = true;
        return [name, Array.from({ length: 12 }, (_, at) => (value as string[])[at] ?? `${value[0] ?? "Person"} ${at + 1}`)];
      }),
    ),
  );
  return grew ? { ...props, [key]: rows } : null;
}

// What the example cannot show, per component: a case's props, or undefined where the generic case stands.
type Own = (id: string, example: Props) => Props | undefined;
// cases that make no sense for a component: an icon's name is a choice, not a word
const SKIP = new Set(["icon:lang"]);

const day = (offset: number) => new Date(timeOf(TODAY) + offset * DAY_MS).toISOString().slice(0, 10);
function phases(count: number, people = false): Plain[] {
  return Array.from({ length: count }, (_, at) => {
    const from = ((at * 37) % 160) - 90;
    return { id: `p${at + 1}`, _title: people ? NAMES.slice(0, 6 + (at % 6)).join(", ") : `Phase ${at + 1}`, baustelle: `Baustelle Musterweg ${(at % 9) + 1}`, beginn: day(from), ende: day(from + 2 + ((at * 13) % 40)) };
  });
}
// a table's order with everyone and every label on it
const LABELS = (COLUMNS.find((column) => column.key === "leistung")?.options ?? []).map((option) => option.value);
const LINKED = new Set(COLUMNS.filter((column) => ["link", "person", "status", "labels", "date"].includes(column.type ?? "")).map((column) => column.key));

const OWN: Record<string, Own> = {
  gantt: (id) => {
    const counts: Record<string, number> = { n34: 34, n500: 500, n5000: 5000 };
    if (counts[id]) return { rows: phases(counts[id]) };
    if (id === "personen") return { rows: phases(8, true) };
    if (id === "heute") return { rows: Array.from({ length: 6 }, (_, at) => ({ id: `h${at}`, _title: `Phase ${at + 1}`, baustelle: "Neubau Musterstraße 4", beginn: day(-3 * at - 1), ende: day(2 * at + 1) })) };
    return undefined;
  },
  table: (id, example) => {
    const counts: Record<string, number> = { leer: 0, eins: 1, n34: 34, n500: 500, n5000: 5000 };
    if (counts[id] !== undefined) return { rows: orders(counts[id]) };
    if (id === "personen") return { rows: orders(34).map((row) => ({ ...row, team: PEOPLE.map((person) => person.id), leistung: LABELS })) };
    if (id === "lang") return { rows: (example.rows as Plain[]).map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, typeof value === "string" && !LINKED.has(name) && !IDS.has(name) ? `${LONG}${value.replace(/\s+/g, "")}` : value]))) };
    return undefined;
  },
};
OWN["role-view"] = (id, example) => {
  const counts: Record<string, number> = { leer: 0, eins: 1, n34: 34, n500: 500, n5000: 5000 };
  if (counts[id] !== undefined) return { rows: orders(counts[id]) };
  return OWN.table?.(id, example);
};

// after a case, what keeps a component's props consistent: the capacity grid's limits follow its people
const AFTER: Record<string, (props: Props, caseId: string) => Props> = {
  capacity: (props, caseId) => {
    const rows = Array.isArray(props.rows) ? (props.rows as Plain[]) : [];
    const old = (props.limit ?? {}) as Record<string, unknown>;
    if (caseId === "fehlend") return props;
    const limit = Object.fromEntries(rows.map((row) => [String(row.monteur), old[String(row.monteur)] ?? 40]));
    return { ...props, limit };
  },
};

type Maker = { id: string; title: string; many?: number; today?: string; make: (example: Props, key: string | undefined, id: string) => Props | null };

const COUNT = (count: number): Maker => ({
  id: `n${count}`,
  title: `${count.toLocaleString("de-DE")} Einträge`,
  many: count,
  make: (example, key, id) => (key ? scaled(example, key, count, id === "capacity") : null),
});

const MAKERS: Maker[] = [
  { id: "beispiel", title: "Beispiel aus meta.ts", make: (example) => example },
  { id: "leer", title: "0 Einträge", make: (example, key) => (key ? { ...example, [key]: [] } : null) },
  { id: "eins", title: "1 Eintrag", make: (example, key) => (key ? { ...example, [key]: (example[key] as Plain[]).slice(0, 1) } : null) },
  COUNT(34),
  COUNT(500),
  COUNT(5000),
  { id: "lang", title: "Lange Wörter ohne Leerzeichen", make: long },
  { id: "personen", title: "Viele Personen und Labels je Zeile", make: crowded },
  { id: "millionen", title: "Beträge ab 10 Mio.", make: (example) => numbers(example, (value) => (value ? value * 1000 + Math.sign(value) * 10_000_000 : 0)) },
  { id: "negativ", title: "Negative Beträge", make: (example) => numbers(example, (value, at) => (at % 2 === 0 ? -Math.abs(value) || -1 : value)) },
  { id: "fehlend", title: "Fehlende Werte", make: missing },
  { id: "jahreswechsel", title: "Über den Jahreswechsel", make: (example) => centreDates(example, "2027-01-01") },
  { id: "heute", title: "Einträge, die heute laufen", make: (example) => centreDates(example, TODAY) },
  { id: "silvester", title: "Heute ist der 30.12.", today: NEW_YEAR_EVE, make: (example) => centreDates(example, NEW_YEAR_EVE) },
  { id: "null", title: "Alles 0", make: (example) => numbers(example, () => 0) },
  {
    id: "gleich",
    title: "Alle gleich",
    make: (example) => {
      let first: number | undefined;
      return numbers(example, (value) => (first ??= value || 1));
    },
  },
  {
    id: "ausreisser",
    title: "Ein Ausreißer",
    make: (example, key) => {
      const middle = key ? Math.floor((example[key] as Plain[]).length / 2) : 0;
      return numbers(example, (value, at) => (at === middle ? (value || 1) * 1000 : value));
    },
  },
];

// A stable text of props, to drop cases that change nothing; elements by their type's name, functions as „fn“.
function fingerprint(value: unknown): string {
  if (typeof value === "function") return "fn";
  if (isValidElement(value)) {
    const type = value.type as { name?: string } | string;
    return `<${typeof type === "string" ? type : (type.name ?? "?")} ${fingerprint(value.props)}>`;
  }
  if (Array.isArray(value)) return `[${value.map(fingerprint).join(",")}]`;
  if (isPlain(value)) return `{${Object.entries(value).map(([key, inner]) => `${key}:${fingerprint(inner)}`).join(",")}}`;
  return JSON.stringify(value) ?? "u";
}

// The cases of one catalog entry, without those that change nothing or cannot apply.
export function casesOf(entry: CatalogEntry): Case[] {
  const example = entry.example as Props;
  const key = mainKey(example);
  const plain = fingerprint(example);
  const cases: Case[] = [];
  for (const maker of MAKERS) {
    if (SKIP.has(`${entry.id}:${maker.id}`)) continue;
    const own = OWN[entry.id]?.(maker.id, example);
    const made = own ? { ...example, ...own } : maker.make(example, key, entry.id);
    if (!made) continue;
    const props = AFTER[entry.id]?.(made, maker.id) ?? made;
    if (maker.id !== "beispiel" && !maker.today && fingerprint(props) === plain) continue;
    cases.push({ id: maker.id, title: maker.title, many: maker.many, today: maker.today, props });
  }
  return cases;
}
