import { evaluate, namesIn } from "../../../lib/formula";
import { formatDate, formatMoney, formatNumber, formatPercent, parseDate, parseNumber, parsePercent } from "./format";
import type { ColumnType, Option, Row, TableColumn, Tone, Total } from "./types";

// Per type: what a value is called in words (copying, filtering, the footer), how two compare (sorting), how typed or
// pasted text becomes a value, and what the footer works out.

export const typeOf = (column: TableColumn): ColumnType => column.type ?? "text";

// The kind of number a column holds, formulas by their format.
export function numberKind(column: TableColumn): "number" | "money" | "percent" | null {
  const type = typeOf(column);
  if (type === "formula") return column.format ?? "number";
  if (type === "number" || type === "money" || type === "percent") return type;
  return null;
}

// A row's value of a column; formulas worked out from the row (other formulas too, never in a circle).
export function valueOf(row: Row, column: TableColumn, columns: Map<string, TableColumn>, seen = new Set<string>()): unknown {
  if (typeOf(column) !== "formula") return row[column.key];
  if (!column.formula || seen.has(column.key)) return null;
  const next = new Set(seen).add(column.key);
  const numberOf = (name: string) => {
    const other = columns.get(name);
    const value = other ? valueOf(row, other, columns, next) : row[name];
    if (value === null || value === undefined || value === "") return null;
    const number = typeof value === "number" ? value : typeof value === "boolean" ? Number(value) : parseNumber(String(value));
    return number === null || !Number.isFinite(number) ? null : number;
  };
  // the shell's formulas (lib/formula.ts), so a column reads as the database's generated column will
  return evaluate(column.formula, Object.fromEntries(namesIn(column.formula).map((name) => [name, numberOf(name)])));
}

export const isEmpty = (value: unknown) => value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

const toNumber = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) return parseNumber(value);
  return null;
};

const asList = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : isEmpty(value) ? [] : [String(value)]);

export const optionLabel = (option: Option) => option.label ?? option.value;

// What a step's word says by itself, read the same in German and English: done or approved is good, rejected or
// cancelled is bad, under way is info, everything else (open, planned) stays a calm grey. The tables, the lists and
// the shell's marks (lib/screens.ts toneOf) all read it from here.
const BAD = /abgelehnt|abgesagt|storniert|verloren|überfällig|ueberfaellig|fehlgeschlagen|gekündigt|gekuendigt|gesperrt|declined|rejected|lost|overdue|failed|cancel/i;
const GOOD = /^(erledigt|genehmigt|bezahlt|abgeschlossen|angenommen|gewonnen|fertig|aktiv|freigegeben|bestätigt|bestaetigt|geliefert|bestanden|ok|in ordnung|done|approved|paid|completed|accepted|won|active|passed)$/i;
const INFO = /^(in arbeit|in bearbeitung|läuft|laeuft|unterwegs|in prüfung|in pruefung|in progress|running)$/i;
export function wordTone(...words: (string | undefined)[]): "good" | "bad" | "info" | null {
  const said = words.filter((word): word is string => Boolean(word)).map((word) => word.trim().replace(/_/g, " "));
  if (said.some((word) => BAD.test(word))) return "bad";
  if (said.some((word) => GOOD.test(word))) return "good";
  if (said.some((word) => INFO.test(word))) return "info";
  return null;
}

// A step's tone: the one it brings, else what its word says, else a calm grey.
const WORD_TONES = { good: "green", bad: "red", info: "blue" } as const;
export function toneOf(column: TableColumn, value: string): Tone {
  const option = column.options?.find((candidate) => candidate.value === value);
  if (option?.tone) return option.tone;
  const said = wordTone(option ? optionLabel(option) : undefined, value);
  return said ? WORD_TONES[said] : "gray";
}

export function formatNumberValue(kind: "number" | "money" | "percent", value: number, column: TableColumn): string {
  if (kind === "money") return formatMoney(value);
  if (kind === "percent") return formatPercent(value);
  const text = formatNumber(value, column.decimals);
  return column.unit ? `${text} ${column.unit}` : text;
}

// What a value is called in words, as it is copied out of the table and searched by a filter.
export function textOf(value: unknown, column: TableColumn): string {
  if (isEmpty(value)) return "";
  const type = typeOf(column);
  const kind = numberKind(column);
  if (kind) {
    const number = toNumber(value);
    return number === null ? "" : formatNumberValue(kind, number, column);
  }
  if (type === "date") return formatDate(String(value));
  if (type === "check") return value ? "ja" : "nein";
  if (type === "status" || type === "labels") {
    return asList(value)
      .map((item) => {
        const option = column.options?.find((candidate) => candidate.value === item);
        return option ? optionLabel(option) : item;
      })
      .join(", ");
  }
  if (type === "person") return asList(value).map((id) => column.people?.find((person) => person.id === id)?.name ?? id).join(", ");
  if (type === "link") return asList(value).map((id) => column.targets?.find((target) => target.id === id)?.title ?? id).join(", ");
  return String(value);
}

// Sorting: empty last whatever the direction (the caller flips only the rest), steps in their order, names by name.
export function compare(a: unknown, b: unknown, column: TableColumn): number {
  const type = typeOf(column);
  if (numberKind(column)) return (toNumber(a) ?? 0) - (toNumber(b) ?? 0);
  if (type === "check") return Number(Boolean(a)) - Number(Boolean(b));
  if (type === "status") {
    const options = column.options ?? [];
    return options.findIndex((option) => option.value === a) - options.findIndex((option) => option.value === b);
  }
  if (type === "date") return String(a).localeCompare(String(b));
  return textOf(a, column).localeCompare(textOf(b, column), "de", { numeric: true, sensitivity: "base" });
}

const YES = new Set(["ja", "j", "x", "true", "wahr", "1", "yes", "y", "✓", "✔", "erledigt"]);
const NO = new Set(["nein", "n", "false", "falsch", "0", "no", ""]);

// Typed or pasted text as the column's value; `undefined` when it does not fit (an unknown status, a word in a number).
export function parseText(text: string, column: TableColumn): unknown {
  const type = typeOf(column);
  const clean = text.trim();
  if (type === "formula") return undefined;
  if (!clean) return type === "check" ? false : type === "labels" || (type === "person" && column.multiple) ? [] : null;
  if (type === "number" || type === "money") return parseNumber(clean) ?? undefined;
  if (type === "percent") return parsePercent(clean) ?? undefined;
  if (type === "date") return parseDate(clean) ?? undefined;
  if (type === "check") {
    const word = clean.toLowerCase();
    return YES.has(word) ? true : NO.has(word) ? false : undefined;
  }
  if (type === "status") return matchOption(clean, column.options ?? []);
  if (type === "labels") {
    const found = clean.split(/[,;]/).map((part) => matchOption(part.trim(), column.options ?? []));
    return found.some((value) => value === undefined) ? undefined : found;
  }
  if (type === "person") {
    const found = clean.split(/[,;]/).map((part) => matchPerson(part.trim(), column));
    if (found.some((value) => value === undefined)) return undefined;
    return column.multiple ? found : found[0];
  }
  if (type === "link") {
    const word = clean.toLowerCase();
    return column.targets?.find((target) => target.title.toLowerCase() === word || target.id.toLowerCase() === word)?.id;
  }
  return clean;
}

function matchOption(text: string, options: Option[]): string | undefined {
  const word = text.toLowerCase();
  return options.find((option) => optionLabel(option).toLowerCase() === word || option.value.toLowerCase() === word)?.value;
}

function matchPerson(text: string, column: TableColumn): string | undefined {
  const word = text.toLowerCase();
  const people = column.people ?? [];
  return (
    people.find((person) => person.name.toLowerCase() === word || person.id.toLowerCase() === word)?.id ??
    // „Anna“ when there is only one Anna
    (() => {
      const first = people.filter((person) => person.name.toLowerCase().split(/\s+/)[0] === word);
      return first.length === 1 ? first[0]?.id : undefined;
    })()
  );
}

// What the footer works out when the column does not say.
export function defaultTotal(column: TableColumn, first: boolean): Total {
  if (column.total) return column.total;
  if (first) return "count";
  const kind = numberKind(column);
  if (kind === "percent" || isRate(column)) return "avg";
  if (kind) return "sum";
  if (typeOf(column) === "check") return "count";
  return "none";
}

// A price for one unit (a rate): summing it means nothing, its average does.
export const isRate = (column: TableColumn) => numberKind(column) === "money" && (Boolean(column.per) || /satz|preis je|preis pro|je einheit|einzelpreis/i.test(column.label));

// The footer's words for a column over the shown rows' values.
export function totalText(values: unknown[], column: TableColumn, total: Total, noun: [string, string]): string {
  if (total === "none") return "";
  const kind = numberKind(column);
  if (total === "count") {
    if (typeOf(column) === "check") return `${formatNumber(values.filter(Boolean).length)} von ${formatNumber(values.length)}`;
    if (kind || typeOf(column) !== "text") return formatNumber(values.filter((value) => !isEmpty(value)).length);
    return `${formatNumber(values.length)} ${values.length === 1 ? noun[0] : noun[1]}`;
  }
  const numbers = values.map(toNumber).filter((value): value is number => value !== null);
  if (!kind || !numbers.length) return "";
  const sum = numbers.reduce((all, value) => all + value, 0);
  if (total === "avg") return `Ø ${formatNumberValue(kind, sum / numbers.length, column)}`;
  return formatNumberValue(kind, sum, column);
}

export const numericOf = toNumber;
export const listOf = asList;

export const isRightAligned = (column: TableColumn) => numberKind(column) !== null;
