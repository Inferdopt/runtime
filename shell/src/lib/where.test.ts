import { describe, expect, it } from "vitest";
import type { Field, Where } from "../api";
import { behindOf, buildWhere, listQuery, mergeWhere, nextSort, rangeOf, rangeText, readListState, sortOf, writeListState } from "./where";

const fields: Record<string, Field> = {
  status: { type: "choice", options: [{ value: "sent", label: "Gesendet" }] },
  customer: { type: "ref", to: "customers.customer" },
  regular: { type: "bool" },
  valid_until: { type: "date" },
  paid_at: { type: "datetime" },
};

describe("the list's address", () => {
  it("reads search, sort, page and filters, and keeps the screen's sort when none is given", () => {
    const state = readListState(new URLSearchParams("q=müller&page=3&f.status=sent&f.customer=c1&f.empty=&other=1"), "-created_at");
    expect(state).toEqual({ q: "müller", sort: "-created_at", page: 3, filters: { status: "sent", customer: "c1" }, fixed: null });
  });

  it.each([
    [{ q: "", sort: "-created_at", page: 1, filters: {}, fixed: null }, ""],
    [{ q: "müller", sort: "name", page: 2, filters: { status: "sent" }, fixed: null }, "?q=m%C3%BCller&sort=name&page=2&f.status=sent"],
    [{ q: "", sort: "-created_at", page: 1, filters: { status: "" }, fixed: null }, ""],
  ])("writes %j as %s", (state, address) => {
    expect(writeListState(state, "-created_at")).toBe(address);
  });

  it("comes back the same from its own address, a carried condition included", () => {
    const state = { q: "a b", sort: "-total", page: 4, filters: { status: "sent", valid_until: "2026-11-01..2026-11-30" }, fixed: { where: { total: { gte: 1000 }, owner: "me" }, label: "Große Angebote" } };
    expect(readListState(new URLSearchParams(writeListState(state, "name")), "name")).toEqual(state);
  });

  it.each(["0", "-2", "x", "1.5"])("takes page %s as the first page", (page) => {
    expect(readListState(new URLSearchParams({ page }), "name").page).toBe(1);
  });

  it.each(["", "[1]", "nonsense", "3"])("ignores a carried condition that is none: %s", (w) => {
    expect(readListState(new URLSearchParams({ w }), "name").fixed).toBeNull();
  });
});

describe("where", () => {
  it.each<[Record<string, string>, unknown]>([
    [{ status: "sent" }, { status: "sent" }],
    [{ customer: "c1", status: "sent" }, { customer: "c1", status: "sent" }],
    [{ regular: "true" }, { regular: true }],
    [{ regular: "false" }, { regular: false }],
    [{ valid_until: "2026-11-01..2026-11-30" }, { valid_until: { gte: "2026-11-01", lte: "2026-11-30" } }],
    [{ valid_until: "2026-11-01.." }, { valid_until: { gte: "2026-11-01" } }],
    [{ valid_until: "..2026-11-30" }, { valid_until: { lte: "2026-11-30" } }],
    [{ valid_until: "2026-11-20" }, { valid_until: "2026-11-20" }],
    [{ paid_at: "null" }, { paid_at: { null: true } }],
    [{ owner: "p1" }, { owner: "p1" }],
    [{ status: "" }, {}],
  ])("builds %j into %j", (filters, where) => {
    expect(buildWhere(filters, fields)).toEqual(where);
  });

  it.each<[(Where | undefined | null)[], Where]>([
    [[{ done: false }, undefined, { customer: "c1" }], { done: false, customer: "c1" }],
    [[{ responsible: "me" }, { due_date: { gte: "week_start" } }, { due_date: { lte: "2026-12-31" } }], { responsible: "me", due_date: { gte: "week_start", lte: "2026-12-31" } }],
    [[{ status: "open" }, { status: "open" }], { status: { eq: "open" } }],
    [[{ status: "open" }, { status: "done" }], { status: { eq: "done", in: ["open"] } }],
    [[{ paid_on: null }, { paid_on: { gte: "2026-01-01" } }], { paid_on: { null: true, gte: "2026-01-01" } }],
    [[undefined, null], {}],
  ])("holds %j together as %j", (wheres, merged) => {
    expect(mergeWhere(...wheres)).toEqual(merged);
  });

  it("opens the list behind a figure with filters the person can change, or carries the condition whole", () => {
    expect(behindOf({ status: "sent", regular: true, paid_at: null }, "Offen")).toEqual({ filters: { status: "sent", regular: "true", paid_at: "null" }, fixed: null });
    expect(behindOf({ status: "sent", total: { gte: 1000 } }, "Große Angebote")).toEqual({ filters: {}, fixed: { where: { status: "sent", total: { gte: 1000 } }, label: "Große Angebote" } });
    expect(behindOf(undefined, "Alle")).toEqual({ filters: {}, fixed: null });
  });

  it("splits and joins a range", () => {
    expect(rangeOf("2026-11-01..")).toEqual({ from: "2026-11-01", to: "" });
    expect(rangeOf(undefined)).toEqual({ from: "", to: "" });
    expect(rangeText("", "2026-11-30")).toBe("..2026-11-30");
    expect(rangeText("", "")).toBe("");
  });
});

describe("sorting by a header", () => {
  it.each([
    ["-created_at", "name", "name"],
    ["name", "name", "-name"],
    ["-name", "name", "name"],
  ])("from %s a click on %s sorts by %s", (current, column, next) => {
    expect(nextSort(current, column)).toBe(next);
  });

  it("reads the direction", () => {
    expect(sortOf("-total")).toEqual({ field: "total", descending: true });
    expect(sortOf("name")).toEqual({ field: "name", descending: false });
  });
});

describe("a list's request", () => {
  it("names its screen, so two lists of one entity in the same state ask for different rows", () => {
    const state = readListState(new URLSearchParams("f.status=planned"), "start_time");
    const fields: Record<string, Field> = { status: { type: "choice", label: "Status", options: [{ value: "planned", label: "Geplant" }] } };
    const all = listQuery("assignments", state, fields, 12);
    const mine = listQuery("my_assignments", state, fields, 12);
    expect(mine).toEqual({ ...all, screen: "my_assignments" });
    expect(JSON.stringify(mine)).not.toBe(JSON.stringify(all));
    expect(all).toMatchObject({ screen: "assignments", where: { status: "planned" }, sort: "start_time", limit: 12, offset: 0 });
  });
});
