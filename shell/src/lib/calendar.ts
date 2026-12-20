import type { DataRecord, Value, Where } from "../api";
import { mergeWhere } from "./where";

const DAY_MS = 86_400_000;

function utc(iso: string): number {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  return Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1);
}

function iso(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

export function addDays(day: string, count: number): string {
  return iso(utc(day) + count * DAY_MS);
}

// 0 for Monday to 6 for Sunday.
export function weekday(day: string): number {
  return (new Date(utc(day)).getUTCDay() + 6) % 7;
}

export function mondayOf(day: string): string {
  return addDays(day, -weekday(day));
}

export function daysFrom(first: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => addDays(first, index));
}

// A year (`view: year`): its days from 1 January to 31 December.
export function yearDays(day: string): string[] {
  const year = Number(day.slice(0, 4));
  return daysFrom(`${year}-01-01`, Math.round((utc(`${year + 1}-01-01`) - utc(`${year}-01-01`)) / DAY_MS));
}

// The weeks, Monday to Sunday, that hold every day of the month `day` is in.
export function monthDays(day: string): string[] {
  const first = `${day.slice(0, 7)}-01`;
  const start = mondayOf(first);
  const nextMonth = addDays(first, 31).slice(0, 7);
  const last = addDays(`${nextMonth}-01`, -1);
  const weeks = Math.floor((utc(last) - utc(start)) / DAY_MS / 7) + 1;
  return daysFrom(start, weeks * 7);
}

export function sameMonth(one: string, other: string): boolean {
  return one.slice(0, 7) === other.slice(0, 7);
}

// A record on the shown days: from its first to its last day, cut to what is shown (indexes into `days`).
export type Span = { record: DataRecord; from: number; to: number };

export function spansOf(records: DataRecord[], start: string, end: string | null | undefined, days: string[]): Span[] {
  const first = days[0] ?? "";
  const last = days[days.length - 1] ?? "";
  return records.flatMap((record) => {
    const begins = String(record[start] ?? "").slice(0, 10);
    const ends = String((end && record[end]) || begins).slice(0, 10);
    if (!begins || ends < first || begins > last) return [];
    const from = Math.max(0, days.indexOf(begins < first ? first : begins));
    const to = days.indexOf(ends > last ? last : ends < begins ? begins : ends);
    return [{ record, from, to: Math.max(from, to) }];
  });
}

// Spans stacked into rows so that none overlaps another in its row; the first row that has room takes a span.
export function stacked(spans: Span[]): Span[][] {
  const rows: Span[][] = [];
  for (const span of [...spans].sort((one, other) => one.from - other.from || other.to - one.to)) {
    const row = rows.find((placed) => placed.every((other) => other.to < span.from || other.from > span.to));
    if (row) row.push(span);
    else rows.push([span]);
  }
  return rows;
}

// One lane per value of `group` (a reference, a person, a choice), each with its stacked rows, in order of the lanes' names.
export function lanesOf(spans: Span[], keyOf: (record: DataRecord) => string, nameOf: (record: DataRecord) => string): { key: string; name: string; rows: Span[][] }[] {
  const groups = new Map<string, { name: string; spans: Span[] }>();
  for (const span of spans) {
    const key = keyOf(span.record);
    const group = groups.get(key) ?? { name: nameOf(span.record), spans: [] };
    group.spans.push(span);
    groups.set(key, group);
  }
  return [...groups.entries()].map(([key, group]) => ({ key, name: group.name, rows: stacked(group.spans) })).sort((one, other) => one.name.localeCompare(other.name, "de"));
}

// The screen's own filter and "lies within these days": begins on or before the last day and ends on or after the first.
export function within(where: Where | undefined, start: string, end: string | null | undefined, first: string, last: string): Where {
  const joined: Where = { ...(where ?? {}) };
  const add = (field: string, op: "lte" | "gte", value: string) => {
    const held = joined[field];
    const tests = held !== null && typeof held === "object" && !Array.isArray(held) ? held : held === undefined ? {} : { eq: held as Value };
    joined[field] = { ...tests, [op]: value };
  };
  add(start, "lte", last);
  add(end || start, "gte", first);
  return joined;
}

// A plan of lanes shows two weeks from Monday where each day keeps room for a job's words beside the lanes' names,
// else the seven days from the one it stands at (as the start page's week), so that what comes next is never hidden
// behind a week that is nearly over.
export const PLAN_LANE_PX = 192;
export const PLAN_DAY_PX = 112;

export function planDays(anchor: string, width: number): string[] {
  return width - PLAN_LANE_PX >= 14 * PLAN_DAY_PX ? daysFrom(mondayOf(anchor), 14) : daysFrom(anchor, 7);
}

// A timeline's days: the coming weeks from the Monday of the week before the anchor, so what just began shows too.
export const TIMELINE_WEEKS = 13;
export function timelineDays(anchor: string): string[] {
  return daysFrom(addDays(mondayOf(anchor), -7), TIMELINE_WEEKS * 7);
}

// A week of hours (`view: week`): the hours it shows at least, the least an entry is drawn as, so a short one stays
// readable and stands beside what it touches, and how long an entry without an end lasts.
export const WEEK_HOURS: readonly [number, number] = [7, 19];
export const SHORTEST_MINUTES = 30;
const WITHOUT_END_MINUTES = 60;
const DAY_MINUTES = 1440;

// A day as the person's own clock reads it.
export function localDay(time: Date): string {
  return `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, "0")}-${String(time.getDate()).padStart(2, "0")}`;
}

// An entry at its hours on one of the days (an index): minutes after midnight, on the person's clock.
export type Timed = { record: DataRecord; day: number; from: number; to: number };

// The entries of a week of hours: those within one day at their hours, those running over several days as spans
// above the hours.
export function weekEntries(records: DataRecord[], start: string, end: string | null | undefined, days: string[]): { timed: Timed[]; long: Span[] } {
  const timed: Timed[] = [];
  const long: Span[] = [];
  for (const record of records) {
    const begins = new Date(String(record[start] ?? ""));
    if (Number.isNaN(begins.getTime())) continue;
    const given = end && record[end] ? new Date(String(record[end])) : null;
    const ends = given && given > begins ? given : new Date(begins.getTime() + WITHOUT_END_MINUTES * 60_000);
    // an entry that ends at midnight ends on the day it began
    const [first, last] = [localDay(begins), localDay(new Date(ends.getTime() - 1))];
    const from = begins.getHours() * 60 + begins.getMinutes();
    if (first === last) {
      const day = days.indexOf(first);
      if (day >= 0) timed.push({ record, day, from, to: from + Math.round((ends.getTime() - begins.getTime()) / 60_000) });
      continue;
    }
    const [shownFirst, shownLast] = [days[0] ?? "", days[days.length - 1] ?? ""];
    if (last < shownFirst || first > shownLast) continue;
    long.push({ record, from: first < shownFirst ? 0 : days.indexOf(first), to: last > shownLast ? days.length - 1 : days.indexOf(last) });
  }
  return { timed, long };
}

// The hours shown: those of WEEK_HOURS, widened to the entries'.
export function hoursOf(timed: Timed[]): [number, number] {
  const [first, last] = WEEK_HOURS;
  return [Math.min(first, ...timed.map((entry) => Math.floor(entry.from / 60))), Math.min(24, Math.max(last, ...timed.map((entry) => Math.ceil(Math.max(entry.to, entry.from + SHORTEST_MINUTES) / 60))))];
}

// An entry with its place beside those it overlaps: its column among the `columns` of its cluster.
export type Placed = Timed & { column: number; columns: number };

// Entries of a day that overlap stand side by side: each takes the first column free at its start, and every entry
// of a cluster of overlapping ones is as wide as the cluster has columns.
export function sideBySide(timed: Timed[]): Placed[] {
  const placed: Placed[] = [];
  let cluster: Placed[] = [];
  let ends: number[] = [];
  let day = -1;
  let until = -1;
  const close = () => {
    placed.push(...cluster.map((entry) => ({ ...entry, columns: ends.length })));
    cluster = [];
    ends = [];
  };
  for (const entry of [...timed].sort((one, other) => one.day - other.day || one.from - other.from || other.to - one.to)) {
    const to = Math.min(DAY_MINUTES, Math.max(entry.to, entry.from + SHORTEST_MINUTES));
    if (entry.day !== day || entry.from >= until) {
      close();
      day = entry.day;
      until = -1;
    }
    const free = ends.findIndex((taken) => taken <= entry.from);
    const column = free >= 0 ? free : ends.length;
    ends[column] = to;
    cluster.push({ ...entry, column, columns: 0 });
    until = Math.max(until, to);
  }
  close();
  return placed;
}

// What finds a week's entries: those that begin in it, and with an end those that began before and still run. The
// days are the person's own, as moments.
export function weekWindows(where: Where | undefined, start: string, end: string | null | undefined, days: string[]): Where[] {
  const moment = (day: string) => new Date(`${day}T00:00:00`).toISOString();
  const first = moment(days[0] ?? "");
  const after = moment(addDays(days[days.length - 1] ?? "", 1));
  return [mergeWhere(where, { [start]: { gte: first, lt: after } }), ...(end ? [mergeWhere(where, { [start]: { lt: first }, [end]: { gte: first } })] : [])];
}
