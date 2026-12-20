import type { Field } from "../api";
import { isBlank, parseDate, parseNumber } from "./format";

// A field's formula (ARCHITECTURE.md, "Field options": same-row arithmetic over number fields, `round(x, n)`,
// `coalesce(a, b)`, `days(start, end)`, `workdays(start, end)`) worked out in the browser while a form is typed, so a
// person sees the result before saving; the database's generated column stays what counts. A missing value gives no
// value, as dividing by zero does. A day is read as its number of days since 1970-01-01 (`formulaInput`).
type Values = Record<string, number | null>;
type Reader = { text: string; at: number };

const SPACE = /\s+/y;
const NUMBER = /\d+(\.\d+)?/y;
const NAME = /[a-z][a-z0-9_]*/y;

function look(reader: Reader, pattern: RegExp): string | null {
  SPACE.lastIndex = reader.at;
  if (SPACE.exec(reader.text)) reader.at = SPACE.lastIndex;
  pattern.lastIndex = reader.at;
  const found = pattern.exec(reader.text);
  if (!found) return null;
  reader.at = pattern.lastIndex;
  return found[0];
}

function symbol(reader: Reader, wanted: string): boolean {
  return look(reader, new RegExp(wanted.replace(/[()*+/-]/g, "\\$&"), "y")) !== null;
}

const ARITHMETIC: Record<string, (a: number, b: number) => number | null> = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => (b === 0 ? null : a / b),
};

const DAY_MS = 86_400_000;
// 1970-01-01 was a Thursday: the days after a Monday, Monday itself 0
const fromMonday = (day: number) => (((day + 3) % 7) + 7) % 7;
// both count the first and the last day
const SPANS: Record<string, (start: number, end: number) => number> = {
  days: (start, end) => end - start + 1,
  workdays: (start, end) => {
    const weeks = Math.floor((end - start + 1) / 7);
    let count = 5 * weeks;
    for (let day = start + 7 * weeks; day <= end; day += 1) if (fromMonday(day) < 5) count += 1;
    return count;
  },
};

function both(a: number | null, b: number | null, operator: string): number | null {
  return a === null || b === null ? null : (ARITHMETIC[operator]?.(a, b) ?? null);
}

function sum(reader: Reader, values: Values): number | null {
  let value = product(reader, values);
  for (let operator = look(reader, /[+-]/y); operator; operator = look(reader, /[+-]/y)) value = both(value, product(reader, values), operator);
  return value;
}

function product(reader: Reader, values: Values): number | null {
  let value = unary(reader, values);
  for (let operator = look(reader, /[*/]/y); operator; operator = look(reader, /[*/]/y)) value = both(value, unary(reader, values), operator);
  return value;
}

function unary(reader: Reader, values: Values): number | null {
  if (symbol(reader, "-")) {
    const value = unary(reader, values);
    return value === null ? null : -value;
  }
  return atom(reader, values);
}

function atom(reader: Reader, values: Values): number | null {
  if (symbol(reader, "(")) {
    const value = sum(reader, values);
    symbol(reader, ")");
    return value;
  }
  const number = look(reader, NUMBER);
  if (number !== null) return Number(number);
  const name = look(reader, NAME) ?? "";
  if (!symbol(reader, "(")) return values[name] ?? null;
  const given = [sum(reader, values)];
  while (symbol(reader, ",")) given.push(sum(reader, values));
  symbol(reader, ")");
  if (name === "coalesce") return given.find((value) => value !== null) ?? null;
  const span = SPANS[name];
  if (span) {
    const [start, end] = given;
    return start == null || end == null ? null : end < start ? 0 : span(start, end);
  }
  if (name === "round") {
    const [value, places = 0] = given;
    return value === null || value === undefined || places === null ? null : Math.round(value * 10 ** places) / 10 ** places;
  }
  return null;
}

export function evaluate(formula: string, values: Values): number | null {
  const value = sum({ text: formula, at: 0 }, values);
  return value === null || !Number.isFinite(value) ? null : value;
}

const FUNCTIONS = new Set(["round", "coalesce", ...Object.keys(SPANS)]);

// The fields a formula reads.
export function namesIn(formula: string): string[] {
  return [...new Set([...formula.matchAll(/[a-z][a-z0-9_]*/g)].map((found) => found[0]).filter((name) => !FUNCTIONS.has(name)))];
}

// What a form holds for a field as a formula reads it: a number, or a day as its number. `number` reads a typed
// number ("1.250,5"); what the runtime gave is plain.
export function formulaInput(field: Field | undefined, value: unknown, number: (text: string) => number | null = parseNumber): number | null {
  if (typeof value === "number") return value;
  if (typeof value !== "string" || isBlank(value)) return null;
  if (field?.type !== "date") return number(value);
  const day = parseDate(value);
  return day === null ? null : Date.parse(day) / DAY_MS;
}
