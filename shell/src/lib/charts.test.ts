import { describe, expect, it } from "vitest";
import type { Chart, DataRecord, Entity, Field } from "../api";
import { breakdownOf, cashflowOf, chartOf, coarsened, coloured, outgoingOf, sizesOf, dateFieldOf, dayWord, figureColumnOf, fittedName, groupLabel, groupPartOf, inOptionOrder, listPartOf, listWhereOf, NEXT_DAY_PX, NEXT_ROW_PX, niceTop, periodRows, rangesOf, rankedOf, reachedOf, REST, scaleOf, seriesColour, shareFieldOf, squarified, stacked, tableChartOf, timePartOf, treemapFills, treemapOf, upcomingDays, weekChange, weeklySeries } from "./charts";
import { calendarWeek } from "./format";

describe("charts", () => {
  it.each([
    ["2026-11-23", 48],
    ["2026-01-01", 1],
    ["2027-01-01", 53],
    ["2024-12-30", 1],
  ])("counts %s as week %i", (day, week) => {
    expect(calendarWeek(day)).toBe(week);
  });

  it.each([
    [{ group: "2026-11-23", period: "week" }, "KW 48"],
    [{ group: "2026-11-01", period: "month" }, "Nov 2026"],
    [{ group: "2026-01-01", period: "year" }, "2026"],
    [{ group: "2026-11-23", period: "day" }, "23.11."],
    [{ group: "0197", title: "Drehbank" }, "Drehbank"],
    [{ group: null }, "Ohne Angabe"],
  ] as const)("names the group %o", (row, label) => {
    expect(groupLabel(row.group, "title" in row ? row.title : undefined, "period" in row ? row.period : null)).toBe(label);
  });

  it("names a choice by its option", () => {
    expect(groupLabel("late", undefined, null, { type: "choice", options: [{ value: "late", label: "Spät" }] })).toBe("Spät");
  });

  it.each([
    [0, 1],
    [7, 8],
    [12, 12],
    [52, 60],
    [230, 250],
    [0.41, 0.5],
  ])("rounds %d up to %d", (largest, top) => {
    expect(niceTop(largest)).toBe(top);
  });

  it("draws an aggregate", () => {
    const chart: Chart = { title: "Stunden", entity: "job", kind: "bar", metric: "sum", field: "hours", by: "day", period: "week" };
    expect(chartOf(chart, [{ group: "2026-11-23", sum_hours: "5.5" }, { group: "2026-11-30", sum_hours: "12" }])).toEqual({
      labels: ["KW 48", "KW 49"],
      series: [{ key: "sum_hours", label: "Stunden", values: [5.5, 12] }],
      top: 12,
    });
  });

  it("fills the periods between a chart's first and last with nothing counted, an average's not", () => {
    const rows = [{ group: "2026-10-01", count: 2 }, { group: "2026-12-01", count: 1 }, { group: null, count: 4 }];
    expect(periodRows({ metric: "count", period: "month" }, rows)).toEqual([{ group: "2026-10-01", count: 2 }, { group: "2026-11-01" }, { group: "2026-12-01", count: 1 }, { group: null, count: 4 }]);
    expect(periodRows({ metric: "count", period: "week" }, [{ group: "2026-11-23", count: 1 }, { group: "2026-12-07", count: 1 }]).map((row) => row.group)).toEqual(["2026-11-23", "2026-11-30", "2026-12-07"]);
    expect(periodRows({ metric: "avg", period: "month" }, rows)).toBe(rows);
    expect(periodRows({ metric: "count", period: "day" }, [{ group: "2020-01-01", count: 1 }, { group: "2026-01-01", count: 1 }])).toHaveLength(2);
  });

  it.each([
    ["bar", 1, "figure"],
    ["line", 1, "figure"],
    ["line", 2, "columns"],
    ["line", 3, "line"],
    ["bar", 8, "columns"],
    ["bar", 9, "line"],
  ] as const)("draws a %s chart over %i periods as %s", (kind, periods, part) => {
    expect(timePartOf({ kind }, periods)).toBe(part);
  });

  it("draws a table's columns", () => {
    const columns = [
      { key: "week", label: "Woche", type: "date" as const },
      { key: "in", label: "Eingang", type: "money" as const },
      { key: "out", label: "Ausgang", type: "money" as const },
    ];
    const drawn = tableChartOf({ x: "week", y: ["in", "out"] }, columns, [{ week: "2026-11-23", in: "1200.00", out: "300.00" }]);
    expect(drawn).toEqual({ labels: ["23.11.2026"], series: [{ key: "in", label: "Eingang", values: [1200] }, { key: "out", label: "Ausgang", values: [300] }], top: 1200 });
  });
});

describe("the start page's pictures", () => {
  const entity: Entity = {
    label: { one: "Aufmaß", many: "Aufmaße" },
    parent: null,
    can: { read: true, create: true },
    fields: {
      site: { type: "text", label: "Baustelle" },
      day: { type: "date", label: "Tag" },
      status: { type: "choice", label: "Status", options: [{ value: "open", label: "Offen" }, { value: "done", label: "Erledigt" }] },
    },
  };

  it("places records in time by their first date and counts a choice's records as a part of all", () => {
    expect(dateFieldOf(entity)).toBe("day");
    expect(dateFieldOf({ ...entity, fields: { site: { type: "text" } } })).toBeNull();
    expect(shareFieldOf({ label: "Offen", entity: "m", metric: "count", where: { status: "open" } }, entity)).toBe("status");
    expect(shareFieldOf({ label: "Alle", entity: "m", metric: "count" }, entity)).toBeNull();
    expect(shareFieldOf({ label: "Fläche", entity: "m", metric: "sum", field: "area", where: { status: "open" } }, entity)).toBeNull();
    expect(shareFieldOf({ label: "Neu", entity: "m", metric: "count", where: { site: "Berger" } }, entity)).toBeNull();
  });

  it("counts week by week up to the newest week, a week without records as 0", () => {
    const rows = [
      { group: "2026-11-03", count: 2 },
      { group: "2026-11-05", count: 1 },
      { group: "2026-11-24", count: 4 },
    ];
    expect(weeklySeries(rows, "count", 4)).toEqual({ starts: ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"], values: [3, 0, 0, 4] });
    expect(weeklySeries([], "count")).toEqual({ starts: [], values: [] });
  });

  it("counts no weeks before the first record, which would read as a rise", () => {
    expect(weeklySeries([{ group: "2026-11-24", count: 2 }], "count")).toEqual({ starts: ["2026-11-23"], values: [2] });
    expect(weeklySeries([{ group: "2026-11-17", count: 1 }, { group: "2026-11-24", count: 2 }], "count", 8).starts).toEqual(["2026-11-16", "2026-11-23"]);
  });

  it("ranks a chart's groups from the largest down", () => {
    const chart: Chart = { title: "Je Status", entity: "m", kind: "bar", metric: "count", by: "status" };
    expect(rankedOf(chart, [{ group: "open", count: 1 }, { group: "done", count: 3 }], entity.fields.status).map((one) => [one.label, one.value])).toEqual([
      ["Erledigt", 3],
      ["Offen", 1],
    ]);
  });

  it("ranks money going out by its size, so the largest expense leads", () => {
    const chart: Chart = { title: "Je Art", entity: "m", kind: "bar", metric: "sum", field: "amount", by: "status" };
    const rows = [{ group: "open", sum_amount: -300 }, { group: "done", sum_amount: -2700 }];
    expect(rankedOf(chart, rows, entity.fields.status).map((one) => one.value)).toEqual([-2700, -300]);
  });
});

describe("which part of the view library draws what", () => {
  const stage: Field = { type: "choice", label: "Stand", options: [{ value: "new", label: "Neu" }, { value: "offered", label: "Angeboten" }, { value: "won", label: "Beauftragt" }] };
  const toned: Field = { type: "choice", label: "Zahlung", options: [{ value: "open", label: "Offen", tone: "yellow" }, { value: "paid", label: "Bezahlt", tone: "green" }] };
  const kind: Field = { type: "choice", label: "Art", options: [{ value: "lawn", label: "Rasen" }, { value: "paving", label: "Pflaster" }, { value: "walls", label: "Mauern" }] };

  it.each([
    [{ metric: "count", by: "status" }, toned, "status"],
    [{ metric: "count", by: "stage" }, stage, "funnel"],
    [{ metric: "sum", by: "stage" }, stage, "breakdown"],
    [{ metric: "count", by: "kind" }, kind, "breakdown"],
    [{ metric: "count", by: "customer" }, { type: "ref" } as Field, "breakdown"],
  ] as const)("draws %j by %j as %s", (chart, by, part) => {
    expect(groupPartOf(chart, by)).toBe(part);
  });

  it("keeps a choice's own order, every option once", () => {
    const chart: Chart = { title: "Je Stand", entity: "m", kind: "bar", metric: "count", by: "stage" };
    expect(inOptionOrder(chart, [{ group: "won", count: 2 }, { group: "new", count: 5 }], stage).map((one) => [one.label, one.value])).toEqual([
      ["Neu", 5],
      ["Angeboten", 0],
      ["Beauftragt", 2],
    ]);
  });

  it.each([
    ["due_date", {}, { part: "next", field: "due_date" }],
    ["due_date", { due_date: { lt: "today" } }, { part: "table", field: null }],
    ["due_date", { due_date: { gte: "today", lt: "2026-12-31" } }, { part: "next", field: "due_date" }],
    ["-amount", {}, { part: "top", field: "amount" }],
    ["-due_date", {}, { part: "table", field: null }],
    ["-created_at", {}, { part: "table", field: null }],
    ["site", {}, { part: "table", field: null }],
  ] as const)("draws a list sorted by %s where %j as %j", (sort, where, drawn) => {
    const entity = { fields: { due_date: { type: "date" }, amount: { type: "money" }, site: { type: "text" } } } as unknown as Entity;
    expect(listPartOf({ sort, where }, entity)).toEqual(drawn);
    expect(figureColumnOf(["site", "due_date", "amount"], entity, "due_date")).toBe("amount");
  });

  it("tells a week's change against the week before", () => {
    expect(weekChange([3, 5, 2])).toBe(-3);
    expect(weekChange([4])).toBeNull();
  });

  it("keeps the four largest groups and adds up the rest", () => {
    const groups = [9, 8, 7, 6, 5, 4, 3].map((value) => ({ key: String(value), label: String(value), value, group: value }));
    expect(breakdownOf(groups).map((one) => [one.label, one.value])).toEqual([["9", 9], ["8", 8], ["7", 7], ["6", 6], ["Sonstige", 12]]);
    expect(breakdownOf(groups.slice(0, 5))).toHaveLength(5);
  });

  it("keeps a status's largest steps in their order and folds the small ones, wherever they stand", () => {
    const steps = [["Anfrage", 3], ["Aufmaß", 8], ["Angebot", 4], ["Auftrag", 2], ["Rechnung", 10], ["Bezahlt", 11]] as const;
    const groups = steps.map(([label, value]) => ({ key: label, label, value, group: label }));
    expect(breakdownOf(groups).map((one) => [one.label, one.value])).toEqual([["Aufmaß", 8], ["Angebot", 4], ["Rechnung", 10], ["Bezahlt", 11], ["Sonstige", 5]]);
  });

  it("counts a record for its stage and every stage before it", () => {
    const stages = [5, 0, 2].map((value, index) => ({ key: String(index), label: String(index), value, group: index }));
    expect(reachedOf(stages).map((one) => one.value)).toEqual([7, 2, 2]);
  });

  it("asks what comes next from today, unless the list says where its date starts", () => {
    const entity = { fields: { due: { type: "date" } } } as unknown as Entity;
    expect(listWhereOf({ sort: "due", where: { paid: "open" } }, entity)).toEqual({ paid: "open", due: { gte: "today" } });
    expect(listWhereOf({ sort: "due", where: { due: { gte: "week_start" } } }, entity)).toEqual({ due: { gte: "week_start" } });
    expect(listWhereOf({ sort: "-due" }, entity)).toBeUndefined();
  });

  it("lists what comes next day by day, as much as fits", () => {
    const items = [["a", "2026-12-01"], ["b", "2026-12-02"], ["c", "2026-12-03"], ["d", "2026-12-03"], ["e", "2026-12-07"]].map(([id, due]) => ({ id, due }) as unknown as DataRecord);
    const days = upcomingDays(items, "due", "2026-12-02", 2 * NEXT_DAY_PX + 3 * NEXT_ROW_PX);
    expect(days.map(({ day, ahead, records }) => [day, ahead, records.map((record) => record.id)])).toEqual([
      ["2026-12-02", 0, ["b"]],
      ["2026-12-03", 1, ["c", "d"]],
    ]);
    expect(days.map(({ day, ahead }) => dayWord(day, ahead))).toEqual(["Heute", "Morgen"]);
    expect(dayWord("2026-12-07", 5)).toBe("Mo 07.12.");
    expect(upcomingDays(items, "due", "2026-12-02", 0).map(({ records }) => records.length)).toEqual([1]);
  });
});

describe("a cashflow", () => {
  const month = { period: "month" as const };
  const rows = [
    { group: "2026-10-01", income: 5000, expense: -3000 },
    { group: "2026-11-01", income: 1000, expense: -2500 },
    { group: "2026-12-01", expense: -400 },
    { group: "2027-01-01", income: 3000, expense: -1000 },
  ];

  it("nets each month, carries the balance and knows the month today falls in", () => {
    const flow = cashflowOf(month, rows, "2026-12-02");
    expect(flow.labels).toEqual(["Okt 2026", "Nov 2026", "Dez 2026", "Jan 2027"]);
    expect(flow.net).toEqual([2000, -1500, -400, 2000]);
    expect(flow.balance).toEqual([2000, 500, 100, 2100]);
    expect(flow.current).toBe(2);
  });

  it("takes money out counted by a kind of entry, always positive, as going out", () => {
    const flow = cashflowOf(month, [{ group: "2026-11-01", income: 800, expense: 300 }], "2026-12-02");
    expect([flow.expense, flow.net]).toEqual([[-300], [500]]);
  });

  it("has no current month while every month lies ahead", () => {
    expect(cashflowOf(month, rows, "2026-09-15").current).toBe(-1);
  });
});

describe("a chart over time that reads", () => {
  const weeks = (values: number[]) => values.map((count, at) => ({ group: new Date(Date.UTC(2026, 4, 11 + at * 7)).toISOString().slice(0, 10), count }));

  it("takes sparse weeks together as months, so a few counts with gaps are columns, not a spiky line", () => {
    const rows = [
      { group: "2026-05-11", count: 1 },
      { group: "2026-05-18", count: 0 },
      { group: "2026-05-25", count: 1 },
      { group: "2026-06-01", count: 0 },
      { group: "2026-06-08", count: 0 },
      { group: "2026-06-15", count: 1 },
      { group: "2026-06-22", count: 0 },
      { group: "2026-06-29", count: 0 },
      { group: "2026-07-06", count: 1 },
    ];
    const shown = coarsened({ metric: "count", period: "week" }, rows, ["count"]);
    expect(shown.period).toBe("month");
    expect(shown.rows).toEqual([
      { group: "2026-05-01", count: 2 },
      { group: "2026-06-01", count: 1 },
      { group: "2026-07-01", count: 1 },
    ]);
  });

  it("keeps a dense series of weeks as it is, for a line", () => {
    const rows = weeks([3, 4, 2, 5, 4, 6, 5, 3, 4]);
    expect(coarsened({ metric: "count", period: "week" }, rows, ["count"])).toEqual({ period: "week", rows });
  });

  it("draws money that only goes out by its size", () => {
    const rows = [{ group: "2026-10-01", sum_amount: -3000 }, { group: "2026-11-01", sum_amount: 0 }];
    expect(outgoingOf(rows, ["sum_amount"])).toBe(true);
    expect(outgoingOf([...rows, { group: "2026-12-01", sum_amount: 50 }], ["sum_amount"])).toBe(false);
    expect(sizesOf(rows, ["sum_amount"])[0]).toEqual({ group: "2026-10-01", sum_amount: 3000 });
  });
});

describe("the pictures of round one", () => {
  const part = (label: string, value: number) => ({ key: label, label, value, group: label });

  it.each([
    ["below zero down to a round figure", [-35, 150], 160, { zero: 80, low: 100, negative: true }],
    ["from zero when nothing is below it", [5, 10], 10, { zero: 100, low: 100, negative: false }],
  ])("draws a scale %s", (_, values, top, { zero, low, negative }) => {
    const scale = scaleOf(values, top);
    expect([scale.y(0), scale.y(Math.min(0, ...values) < 0 ? -50 : 0), scale.negative]).toEqual([zero, low, negative]);
  });

  it("colours series in the palette's order, never cycled, the seventh and the rest grey", () => {
    expect([0, 5, 6].map(seriesColour)).toEqual(["var(--color-category-1)", "var(--color-category-6)", "var(--color-category-rest)"]);
    const status: Field = { type: "choice", options: [{ value: "late", label: "Spät", tone: "orange" }, { value: "soon", label: "Bald", tone: "yellow" }, { value: "open", label: "Offen" }, { value: "lost", label: "Verloren" }] };
    const parts = coloured([part("late", 3), part("soon", 2), part("open", 1), part("lost", 1), { ...part("x", 1), key: REST }], status);
    expect(parts.map((one) => one.colour)).toEqual(["var(--color-tone-orange)", "var(--color-tone-yellow)", "var(--color-category-3)", "var(--color-danger)", "var(--color-category-rest)"]);
  });

  const choice = (count: number): Field => ({ type: "choice", options: "abcdefg".slice(0, count).split("").map((value) => ({ value, label: value })) });
  it.each([
    ["by the option's place in a choice of at most six options", choice(3), ["var(--color-category-3)", "var(--color-category-1)"]],
    ["by size in a choice of more than six", choice(7), ["var(--color-category-1)", "var(--color-category-2)"]],
    ["by size without options", undefined, ["var(--color-category-1)", "var(--color-category-2)"]],
  ])("colours a group %s", (_, by, colours) => {
    expect(coloured([part("c", 5), part("a", 2)], by).map((one) => one.colour)).toEqual(colours);
  });

  it("stacks a column's parts up from zero and those below zero down", () => {
    expect(stacked([3, -2, 4, -1])).toEqual([{ from: 0, to: 3 }, { from: 0, to: -2 }, { from: 3, to: 7 }, { from: -2, to: -3 }]);
  });

  it.each([
    ["the twelve largest and the rest of the whole", 15, 120, 13, 3 + 2 + 1],
    ["all of them when they are the whole", 4, 10, 4, null],
  ])("keeps in a treemap %s", (_, count, whole, shown, rest) => {
    const kept = treemapOf(Array.from({ length: count }, (__, at) => part(`p${at}`, count - at)), whole);
    expect(kept).toHaveLength(shown);
    expect(kept.at(-1)?.key === REST ? kept.at(-1)?.value : null).toBe(rest);
  });

  it.each([
    ["steps down the accent's ramp, white text on the two darkest", undefined, ["var(--color-viz-seq-600) white", "var(--color-viz-seq-500) white", "var(--color-viz-seq-300) ink", "var(--color-viz-seq-200) ink", "var(--color-viz-seq-100) ink"]],
    ["tints a declared tone, ink text on every tint", "var(--color-tone-blue)", [70, 55, 40, 28, 18].map((share) => `color-mix(in srgb, var(--color-tone-blue) ${share}%, var(--color-surface-raised)) ink`)],
  ])("fills a treemap's parts darker the larger: %s", (_, colour, fills) => {
    const parts = [5, 4, 3, 2, 1].map((value) => ({ ...part(`p${value}`, value), colour }));
    const rest = { ...part("x", 1), key: REST };
    const filled = treemapFills([...parts, rest]).map((one) => `${one.fill} ${one.dark ? "white" : "ink"}`);
    expect(filled).toEqual([...fills, "color-mix(in srgb, var(--color-category-rest) 45%, var(--color-surface-raised)) ink"]);
  });

  it.each([
    ["whole where it fits", "Druckerei Falk", 14, "Druckerei Falk"],
    ["by its first whole words", "Logistik Nordkap GmbH", 18, "Logistik Nordkap …"],
    ["by its first word alone", "Druckerei Falk", 12, "Druckerei …"],
    ["not at all when no whole word fits", "Gemeindewerke Lindental", 10, null],
    ["not at all when the words that fit are fewer than six letters", "Dr. Albers Praxis", 8, null],
  ])("writes a name in a box %s", (_, name, letters, written) => {
    expect(fittedName(name, (text) => text.length <= letters)).toBe(written);
  });

  it("lays out a treemap's parts to fill the box, each as large as its share", () => {
    const values = [6, 6, 4, 3, 2, 2, 1];
    const box = { x: 0, y: 0, width: 600, height: 400 };
    const rects = squarified(values, box);
    const whole = values.reduce((sum, value) => sum + value, 0);
    rects.forEach((rect, at) => {
      expect(rect.width * rect.height).toBeCloseTo((values[at]! / whole) * box.width * box.height, 6);
      expect(rect.x + rect.width).toBeLessThanOrEqual(box.width + 1e-9);
      expect(rect.y + rect.height).toBeLessThanOrEqual(box.height + 1e-9);
    });
    // the largest stands top left, and no part is longer than four times its width
    expect([rects[0]?.x, rects[0]?.y]).toEqual([0, 0]);
    expect(Math.max(...rects.map((rect) => Math.max(rect.width / rect.height, rect.height / rect.width)))).toBeLessThan(4);
  });

  it("reads a histogram's ranges as the runtime counted them", () => {
    expect(rangesOf([{ group: "1.00", upto: "1.25", count: 2 }, { group: 2, upto: 3, count: 0 }])).toEqual([{ from: 1, upto: 1.25, count: 2 }, { from: 2, upto: 3, count: 0 }]);
  });
});
