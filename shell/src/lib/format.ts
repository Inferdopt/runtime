import type { DataRecord, Field, Snap, Value } from "../api";
import { copy } from "../copy";

const LOCALE = "de-DE";
// a sign only for what is below zero as shown: never „-0,00 €“
const money = new Intl.NumberFormat(LOCALE, { style: "currency", currency: "EUR", signDisplay: "negative" });
// Four digits stand together (a year, 2026), as German writes them; larger numbers are grouped (12.500).
const whole = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0, useGrouping: "min2" });
const decimal = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 4 });
const editable = new Intl.NumberFormat(LOCALE, { useGrouping: false, maximumFractionDigits: 4 });
// For a small place (a ring's middle): millions and more as „20,7 Mio.“, euros from a thousand without cents.
const BRIEF_FROM = 1_000_000;
const WHOLE_EUROS_FROM = 1_000;
const brief = new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: 1 });
const briefMoney = new Intl.NumberFormat(LOCALE, { style: "currency", currency: "EUR", notation: "compact", maximumFractionDigits: 1 });
const wholeMoney = new Intl.NumberFormat(LOCALE, { style: "currency", currency: "EUR", maximumFractionDigits: 0, signDisplay: "negative" });
const editableMoney = new Intl.NumberFormat(LOCALE, { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clock = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat(LOCALE, { day: "2-digit", month: "2-digit", year: "numeric" });
const DAY_MS = 86_400_000;

export const NUMERIC = new Set(["int", "decimal", "money", "percent"]);

export function isBlank(value: unknown): value is null | undefined | "" {
  return value === null || value === undefined || value === "";
}

function formatMoney(value: Value): string {
  return money.format(Number(value));
}

// A figure as short as it can be told: a million as „20,7 Mio. €“, a thousand euros or whole euros without cents; else
// as it is.
export function formatBrief(field: Field, value: number): string {
  const size = Math.abs(value);
  if (size >= BRIEF_FROM && field.type === "money") return briefMoney.format(value);
  if (size >= BRIEF_FROM && NUMERIC.has(field.type) && field.type !== "percent") return brief.format(value);
  if (field.type === "money" && (size >= WHOLE_EUROS_FROM || Number.isInteger(value))) return wholeMoney.format(value);
  return formatValue(field, value);
}

export function formatDate(iso: string): string {
  const [year, month, dayOfMonth] = iso.slice(0, 10).split("-");
  return `${dayOfMonth}.${month}.${year}`;
}

// The calendar week of a day written YYYY-MM-DD, counted the German way (ISO 8601: the week with the year's first Thursday is 1).
export function calendarWeek(iso: string): number {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const time = Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1);
  const weekday = (new Date(time).getUTCDay() + 6) % 7;
  const thursday = time + (3 - weekday) * DAY_MS;
  const firstOfYear = Date.UTC(new Date(thursday).getUTCFullYear(), 0, 1);
  return Math.floor((thursday - firstOfYear) / DAY_MS / 7) + 1;
}

const monthName = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" });
const isoOf = (time: number) => new Date(time).toISOString().slice(0, 10);

// The first day of the week (its Monday) or the month a day falls in, as the runtime stores a snapped field.
export function periodStart(snap: Snap, iso: string): string {
  const [year = 0, month = 1, dayOfMonth = 1] = iso.slice(0, 10).split("-").map(Number);
  if (snap === "month") return isoOf(Date.UTC(year, month - 1, 1));
  const time = Date.UTC(year, month - 1, dayOfMonth);
  return isoOf(time - ((new Date(time).getUTCDay() + 6) % 7) * DAY_MS);
}

// The period a day falls in, as people read it: "KW 49 · 30.11.–06.12." or "Dezember 2026".
export function formatPeriod(snap: Snap, iso: string): string {
  const first = periodStart(snap, iso);
  const time = Date.parse(`${first}T00:00:00Z`);
  if (snap === "month") return monthName.format(time);
  return `KW ${calendarWeek(first)} · ${formatDate(first).slice(0, 6)}–${formatDate(isoOf(time + 6 * DAY_MS)).slice(0, 6)}`;
}

// How many weeks or months a span holds, counting the periods of both ends; 0 when it runs backwards.
export function periodCount(snap: Snap, from: string, until: string): number {
  const [first, last] = [periodStart(snap, from), periodStart(snap, until)];
  if (last < first) return 0;
  if (snap === "week") return Math.round((Date.parse(last) - Date.parse(first)) / DAY_MS / 7) + 1;
  const months = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));
  return months(last) - months(first) + 1;
}

function formatDateTime(iso: string): string {
  const time = new Date(iso);
  return `${day.format(time)}, ${clock.format(time)}`;
}

// A day of the person's own calendar as the API writes dates: 2026-12-02.
export const localDay = (time: Date) => `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, "0")}-${String(time.getDate()).padStart(2, "0")}`;

// `today+7`, `today-30`: a day some days from today, as the core reads it (manifest DAY_AHEAD)
const DAY_AHEAD = /^today([+-]\d{1,4})$/;
export function dayAhead(value: string, now: Date): string | undefined {
  const found = DAY_AHEAD.exec(value);
  return found ? localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + Number(found[1]))) : undefined;
}

function startOfDay(time: Date): number {
  return new Date(time.getFullYear(), time.getMonth(), time.getDate()).getTime();
}

export function formatWhen(iso: string, now = new Date()): string {
  const time = new Date(iso);
  const daysAgo = Math.round((startOfDay(now) - startOfDay(time)) / DAY_MS);
  if (daysAgo === 0) return copy.time.today(clock.format(time));
  if (daysAgo === 1) return copy.time.yesterday(clock.format(time));
  return formatDateTime(iso);
}

const NUMBER_FORMATS: Record<string, (value: Value) => string> = {
  int: (value) => whole.format(Number(value)),
  decimal: (value) => decimal.format(Number(value)),
  money: formatMoney,
  percent: (value) => `${decimal.format(Number(value))} %`,
};

// What a field's value reads like. Refs, people and files show the title the server sent along.
export function formatValue(field: Field, value: unknown, record?: Pick<DataRecord, "_refs">, name?: string): string {
  if (isBlank(value)) return "";
  // a decimal or percent field with its own number of places (`decimals` in the manifest)
  if (field.decimals !== undefined && field.decimals !== null && (field.type === "decimal" || field.type === "percent")) {
    const fixed = new Intl.NumberFormat("de-DE", { minimumFractionDigits: field.decimals, maximumFractionDigits: field.decimals }).format(Number(value));
    return field.type === "percent" ? `${fixed} %` : fixed;
  }
  const number = NUMBER_FORMATS[field.type];
  if (number) return number(value as Value);
  if (field.type === "bool") return value ? copy.list.yes : copy.list.no;
  if (field.type === "date") return field.snap ? formatPeriod(field.snap, String(value)) : formatDate(String(value));
  if (field.type === "datetime") return formatDateTime(String(value));
  if (field.type === "choice") return field.options?.find((option) => option.value === value)?.label ?? String(value);
  if (field.type === "ref" || field.type === "person" || field.type === "file") return (name && record?._refs?.[name]?.title) || "";
  return String(value);
}

// What stands in the input when a person starts to change a value.
export function editText(field: Field, value: unknown): string {
  if (isBlank(value)) return "";
  if (field.type === "money") return editableMoney.format(Number(value));
  if (NUMERIC.has(field.type)) return editable.format(Number(value));
  if (field.type === "date") return formatDate(String(value));
  if (field.type === "datetime") return formatDateTime(String(value)).replace(",", "");
  return String(value);
}

export function parseNumber(text: string): number | null {
  const bare = text.replace(/[\s€%]/g, "");
  const dotsAreThousands = bare.includes(",") || /^-?\d{1,3}(\.\d{3})+$/.test(bare);
  const plain = (dotsAreThousands ? bare.replaceAll(".", "") : bare).replace(",", ".");
  return /^-?(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : null;
}

function validDate(year: number, month: number, dayOfMonth: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, dayOfMonth));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== dayOfMonth) return null;
  return date.toISOString().slice(0, 10);
}

// 20.11.2026, 20.11.26, 20.11. (this year) and 2026-11-20.
export function parseDate(text: string, now = new Date()): string | null {
  const trimmed = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const german = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}|\d{2})?)?$/.exec(trimmed);
  if (!german) return null;
  const year = german[3] === undefined ? now.getFullYear() : german[3].length === 2 ? 2000 + Number(german[3]) : Number(german[3]);
  return validDate(year, Number(german[2]), Number(german[1]));
}

export function parseDateTime(text: string, now = new Date()): string | null {
  const [datePart = "", timePart = "00:00"] = text.trim().replace(",", " ").split(/\s+/);
  const date = parseDate(datePart, now);
  const time = /^(\d{1,2})[:.](\d{2})$/.exec(timePart);
  if (!date || !time || Number(time[1]) > 23 || Number(time[2]) > 59) return null;
  const [year = 0, month = 1, dayOfMonth = 1] = date.split("-").map(Number);
  return new Date(year, month - 1, dayOfMonth, Number(time[1]), Number(time[2])).toISOString();
}

// What a key may add while a field is typed: a day takes digits and dots and gets its dots by itself
// (2511 reads 25.11), a number only digits, a comma and a minus. Anything else never shows up.
export function typedText(field: Field, raw: string): string {
  if (field.type === "date") return maskedDay(raw);
  if (NUMERIC.has(field.type)) return numberText(raw, field.type === "int");
  return raw;
}

// What a number keeps of what is typed: digits, a minus and, unless it is whole, its decimal marks.
export function numberText(raw: string, whole = false): string {
  return raw.replace(whole ? /[^\d-]/g : /[^\d,.-]/g, "");
}

function maskedDay(raw: string): string {
  const clean = raw.replace(/[^\d.]/g, "");
  const parts = clean.split(".");
  // dots someone typed between short parts (1.2.27) stay; the dots the mask put in are taken out again
  if (parts.length > 1 && !parts.slice(0, -1).every((part) => part.length === 2)) {
    const [day = "", month, year] = parts;
    return [day.slice(0, 2), month?.slice(0, 2), year?.slice(0, 4)].filter((part) => part !== undefined).join(".");
  }
  const digits = clean.replaceAll(".", "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4)}`;
}

// What is wrong with a field while it is typed: a day that cannot be (a 13th month, the 31.02.) as soon as it
// shows, anything else once the text is complete. Null while it may still become right.
export function typingProblem(field: Field, text: string, done = false): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (field.type === "date") {
    const [day = "", month = "", year] = trimmed.split(".");
    if (Number(day) > 31 || (day.length === 2 && Number(day) === 0)) return copy.errors.noDay;
    if (Number(month) > 12 || (month.length === 2 && Number(month) === 0)) return copy.errors.noMonth;
    const complete = year !== undefined && (year.length === 4 || (done && year.length === 2));
    if (complete || done) return parseDate(trimmed) ? null : complete ? copy.errors.noDay : copy.errors.date;
    return null;
  }
  if (field.type === "email") return done && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed) ? copy.errors.email : null;
  if (!done) return null;
  const parsed = parseInput(field, trimmed);
  return parsed.ok ? null : parsed.message;
}

type Parsed = { ok: true; value: Value } | { ok: false; message: string };

const FIXED_DECIMALS: Record<string, number> = { money: 2, percent: 2 };

// Turns what a person typed into the value the API takes; an empty input clears the field.
export function parseInput(field: Field, text: string, now = new Date()): Parsed {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (NUMERIC.has(field.type)) {
    const number = parseNumber(trimmed);
    if (number === null) return { ok: false, message: copy.errors.number };
    if (field.type === "int") return Number.isInteger(number) ? { ok: true, value: number } : { ok: false, message: copy.errors.wholeNumber };
    const decimals = FIXED_DECIMALS[field.type];
    return { ok: true, value: decimals === undefined ? String(number) : number.toFixed(decimals) };
  }
  if (field.type === "date") {
    const date = parseDate(trimmed, now);
    return date ? { ok: true, value: date } : { ok: false, message: copy.errors.date };
  }
  if (field.type === "datetime") {
    const time = parseDateTime(trimmed, now);
    return time ? { ok: true, value: time } : { ok: false, message: copy.errors.datetime };
  }
  return { ok: true, value: field.type === "longtext" ? text : trimmed };
}

const SIZE_UNITS = ["KB", "MB", "GB"];

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  let size = bytes;
  let unit = -1;
  while (size >= 1000 && unit < SIZE_UNITS.length - 1) {
    size /= 1000;
    unit++;
  }
  return `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: size < 10 ? 1 : 0 }).format(size)} ${SIZE_UNITS[unit]}`;
}
