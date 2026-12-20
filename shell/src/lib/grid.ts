import type { GridPeriod } from "../api";
import { addDays } from "./calendar";

// How full a cell is against its limit: over it, well used (80 to 100 %), room left, or nothing planned at all.
// Without a limit a cell has only its value, drawn the stronger the more it holds.
export type Load = "over" | "full" | "under" | "empty" | "plain";

const FULL_FROM = 0.8;

export function loadOf(value: number, count: number, limit: number | null): Load {
  if (!count && !value) return "empty";
  if (!limit || limit <= 0) return "plain";
  const share = value / limit;
  return share > 1 ? "over" : share >= FULL_FROM ? "full" : "under";
}

// The shell's own colours, mixed pale over the ground: red over the limit, green well used, amber with room left.
const MIXED: Record<Exclude<Load, "empty" | "plain">, [string, number]> = {
  over: ["var(--color-danger)", 15],
  full: ["var(--color-success)", 14],
  under: ["var(--color-warning)", 12],
};

export const LOAD_TEXT: Record<Load, string> = { over: "text-danger", full: "text-success", under: "text-warning", empty: "text-ink-faint", plain: "text-ink" };

// Without a limit: the brand's blue, from barely there to a calm tint, by the value against the largest of the page.
const PLAIN_LEAST = 5;
const PLAIN_MOST = 22;

export function tintOf(load: Load, value = 0, largest = 0): { backgroundColor: string } | undefined {
  if (load === "empty") return undefined;
  const [color, share] = load === "plain" ? ["var(--color-brand-strong)", largest > 0 ? Math.round(PLAIN_LEAST + (PLAIN_MOST - PLAIN_LEAST) * (value / largest)) : PLAIN_LEAST] : MIXED[load];
  return { backgroundColor: `color-mix(in srgb, ${color} ${share}%, transparent)` };
}

// ISO 8601: the week that holds the year's first Thursday is week 1.
export function weekNumber(day: string): number {
  const date = new Date(`${day}T12:00:00Z`);
  const thursday = new Date(date.getTime() + (3 - ((date.getUTCDay() + 6) % 7)) * 86_400_000);
  const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  return 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / 86_400_000 / 7 - (3 - ((firstThursday.getUTCDay() + 6) % 7)) / 7);
}

const MONTH = new Intl.DateTimeFormat("de-DE", { month: "short", year: "2-digit", timeZone: "UTC" });

// A column's head: „KW 49“ over „30.11.“, a month as „Dez. 26“.
export function periodHead(period: GridPeriod, first: string): { head: string; under: string } {
  if (period === "month") return { head: MONTH.format(new Date(`${first}T12:00:00Z`)), under: "" };
  return { head: `KW ${weekNumber(first)}`, under: `${first.slice(8, 10)}.${first.slice(5, 7)}.` };
}

// The first day of the period after `first`.
export function nextPeriod(period: GridPeriod, first: string): string {
  if (period === "week") return addDays(first, 7);
  const [year = 0, month = 1] = first.split("-").map(Number);
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

// The first day of the period `by` periods away from `first` (back when negative).
export function shiftPeriod(period: GridPeriod, first: string, by: number): string {
  if (period === "week") return addDays(first, 7 * by);
  const [year = 0, month = 1] = first.split("-").map(Number);
  const index = year * 12 + month - 1 + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}
