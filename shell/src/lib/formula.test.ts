import { describe, expect, it } from "vitest";
import type { Field } from "../api";
import { evaluate, formulaInput, namesIn } from "./formula";

const DAY: Field = { type: "date" };

describe("a formula worked out while typing", () => {
  it.each([
    ["quantity * unit_price", { quantity: 2.5, unit_price: 12 }, 30],
    ["(width_top + width_bottom) / 2 * depth", { width_top: 1.2, width_bottom: 0.8, depth: 0.5 }, 0.5],
    ["round(length * 1.19, 2)", { length: 10.333 }, 12.3],
    ["coalesce(planned, 0) - done", { planned: null, done: 3 }, -3],
    ["hours / days", { hours: 8, days: 0 }, null],
    ["quantity * unit_price", { quantity: 2, unit_price: null }, null],
    ["-a + 4", { a: 1 }, 3],
  ])("%s", (formula, values, expected) => {
    expect(evaluate(formula, values)).toBe(expected);
  });

  // 2026-12-07 is a Monday; the database counts the same (tests/test_expressions.py)
  it.each([
    ["days(von, bis)", "07.12.2026", "13.12.2026", 7],
    ["workdays(von, bis)", "07.12.2026", "13.12.2026", 5],
    ["workdays(von, bis)", "2026-12-11", "2026-12-14", 2],
    ["workdays(von, bis)", "12.12.2026", "13.12.2026", 0],
    ["workdays(von, bis)", "01.12.2026", "31.12.2026", 23],
    ["days(von, bis)", "2026-12-14", "2026-12-14", 1],
    ["days(von, bis)", "14.12.2026", "07.12.2026", 0],
    ["workdays(von, bis)", "14.12.2026", "", null],
    ["days(von, bis) * 8", "07.12.2026", "08.12.2026", 16],
  ])("%s from %s to %s", (formula, von, bis, expected) => {
    expect(evaluate(formula, { von: formulaInput(DAY, von), bis: formulaInput(DAY, bis) })).toBe(expected);
  });

  it("reads typed numbers, and what the runtime gave as it is", () => {
    expect([formulaInput({ type: "decimal" }, "1.250,5"), formulaInput({ type: "decimal" }, "1.250", Number), formulaInput({ type: "int" }, 3), formulaInput(DAY, "31.02.2026")]).toEqual([1250.5, 1.25, 3, null]);
  });

  it("knows the fields it reads", () => {
    expect(namesIn("round(coalesce(a, b) * c, 2)")).toEqual(["a", "b", "c"]);
    expect(namesIn("workdays(von, bis) - days(von, bis)")).toEqual(["von", "bis"]);
  });
});
