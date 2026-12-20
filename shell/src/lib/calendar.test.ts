import { describe, expect, it } from "vitest";
import type { DataRecord } from "../api";
import { addDays, daysFrom, hoursOf, lanesOf, monthDays, mondayOf, PLAN_DAY_PX, PLAN_LANE_PX, planDays, sideBySide, spansOf, stacked, weekday, weekEntries, weekWindows, within, yearDays } from "./calendar";

const record = (id: string, first: string, last: string | null, extra: Record<string, unknown> = {}): DataRecord =>
  ({ id, created_at: "", created_by: null, updated_at: "", updated_by: null, owner: null, _title: id, first_day: first, last_day: last, ...extra }) as DataRecord;

describe("calendar", () => {
  it("plans two weeks from Monday only where each day keeps room for its jobs' words, else the coming seven days", () => {
    const wide = PLAN_LANE_PX + 14 * PLAN_DAY_PX;
    expect(planDays("2026-11-22", wide)).toEqual(daysFrom("2026-11-16", 14));
    expect(planDays("2026-11-22", wide - 1)).toEqual(daysFrom("2026-11-22", 7));
    expect(planDays("2026-11-22", 560).map(weekday)).toEqual([6, 0, 1, 2, 3, 4, 5]);
  });

  it.each([
    ["2026-11-26", "2026-11-23"],
    ["2026-11-23", "2026-11-23"],
    ["2026-11-29", "2026-11-23"],
  ])("finds the Monday of %s", (day, monday) => {
    expect(mondayOf(day)).toBe(monday);
  });

  it("shows whole weeks for a month", () => {
    const days = monthDays("2026-11-15");
    expect([days[0], days[days.length - 1], days.length]).toEqual(["2026-10-26", "2026-12-06", 42]);
    expect(monthDays("2026-02-10").length).toBe(35);
    expect(monthDays("2027-02-10").length).toBe(28);
  });

  it("holds a year from 1 January to 31 December, a leap year a day more", () => {
    const days = yearDays("2026-12-08");
    expect([days[0], days[days.length - 1], days.length]).toEqual(["2026-01-01", "2026-12-31", 365]);
    expect(yearDays("2028-03-01").length).toBe(366);
  });

  it("cuts spans to the shown days", () => {
    const days = daysFrom("2026-11-23", 7);
    const spans = spansOf(
      [record("a", "2026-11-20", "2026-11-24"), record("b", "2026-11-26", null), record("c", "2026-12-01", "2026-12-02"), record("d", "2026-11-28", "2026-11-25")],
      "first_day",
      "last_day",
      days,
    );
    expect(spans.map((span) => [span.record.id, span.from, span.to])).toEqual([
      ["a", 0, 1],
      ["b", 3, 3],
      ["d", 5, 5],
    ]);
  });

  it("stacks overlapping spans and groups lanes by name", () => {
    const days = daysFrom("2026-11-23", 14);
    const spans = spansOf(
      [record("a", "2026-11-23", "2026-11-25", { team: "nord" }), record("b", "2026-11-24", "2026-11-24", { team: "nord" }), record("c", "2026-11-26", "2026-11-27", { team: "nord" }), record("d", "2026-11-23", null, { team: "ost" })],
      "first_day",
      "last_day",
      days,
    );
    expect(stacked(spans.slice(0, 3)).map((row) => row.map((span) => span.record.id))).toEqual([["a", "c"], ["b"]]);
    const lanes = lanesOf(spans, (one) => String(one.team), (one) => (one.team === "ost" ? "Ost" : "Nord"));
    expect(lanes.map((lane) => [lane.name, lane.rows.length])).toEqual([
      ["Nord", 2],
      ["Ost", 1],
    ]);
  });

  it("asks for what lies within the shown days, beside the screen's own filter", () => {
    expect(within({ status: "planned", first_day: { gte: "2026-01-01" } }, "first_day", "last_day", "2026-11-23", addDays("2026-11-23", 13))).toEqual({
      status: "planned",
      first_day: { gte: "2026-01-01", lte: "2026-12-06" },
      last_day: { gte: "2026-11-23" },
    });
    expect(within(undefined, "day", null, "2026-11-01", "2026-11-30")).toEqual({ day: { lte: "2026-11-30", gte: "2026-11-01" } });
  });
});

describe("a week of hours", () => {
  const WEEK = daysFrom("2026-12-07", 7);
  // moments on this machine's clock, as the week shows them
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, 7 + day, hour, minute).toISOString();
  const visit = (id: string, begins: string, ends: string | null) => ({ id, _title: id, begins, ends }) as unknown as DataRecord;

  it("puts an entry at its hours, one without an end an hour long, and one over days above the hours", () => {
    const { timed, long } = weekEntries([visit("talk", at(0, 8), at(0, 9, 30)), visit("call", at(1, 11), null), visit("midnight", at(2, 22), at(3, 0)), visit("scaffold", at(1, 7), at(3, 16)), visit("before", at(-3, 8), at(-3, 9))], "begins", "ends", WEEK);
    expect(timed.map(({ record, day, from, to }) => [record.id, day, from, to])).toEqual([["talk", 0, 480, 570], ["call", 1, 660, 720], ["midnight", 2, 1320, 1440]]);
    expect(long.map(({ record, from, to }) => [record.id, from, to])).toEqual([["scaffold", 1, 3]]);
  });

  it("shows seven to seven, more where an entry needs it", () => {
    expect(hoursOf([])).toEqual([7, 19]);
    const { timed } = weekEntries([visit("crane", at(2, 6, 30), at(2, 7, 30)), visit("late", at(4, 19), at(4, 20, 15))], "begins", "ends", WEEK);
    expect(hoursOf(timed)).toEqual([6, 21]);
  });

  it.each<[string, [number, number][], [number, number][]]>([
    ["apart one after the other", [[480, 540], [540, 600]], [[0, 1], [0, 1]]],
    ["side by side where they overlap", [[600, 780], [630, 690], [660, 705]], [[0, 3], [1, 3], [2, 3]]],
    ["in the first free column", [[480, 600], [490, 520], [530, 560]], [[0, 2], [1, 2], [1, 2]]],
    ["side by side when a short one is drawn longer than it lasts", [[480, 490], [495, 540]], [[0, 2], [1, 2]]],
  ])("places entries %s", (_, times, placed) => {
    const entries = times.map(([from, to], index) => ({ record: visit(`v${index}`, "", null), day: 0, from, to }));
    expect(sideBySide(entries).map(({ column, columns }) => [column, columns])).toEqual(placed);
  });

  it("finds a week's entries: those that begin in it, and those that began before and still run", () => {
    const [begun, running] = weekWindows({ kind: "work" }, "begins", "ends", WEEK);
    const [monday, nextMonday] = [new Date(2026, 11, 7).toISOString(), new Date(2026, 11, 14).toISOString()];
    expect(begun).toEqual({ kind: "work", begins: { gte: monday, lt: nextMonday } });
    expect(running).toEqual({ kind: "work", begins: { lt: monday }, ends: { gte: monday } });
    expect(weekWindows(undefined, "begins", null, WEEK)).toHaveLength(1);
  });
});
