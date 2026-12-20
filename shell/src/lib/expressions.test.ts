import { describe, expect, it } from "vitest";
import { evaluate } from "./expressions";

const scope = { record: { status: "sent", quantity: 3, unit_price: 86.5, tax_rate: 19, valid_until: "2026-11-10", done: false, notes: null, owner: "p1" }, me: "p1", now: new Date(2026, 10, 20, 9, 0) };

describe("the manifests' expressions in the mock", () => {
  it.each<[string, unknown]>([
    ["status == 'draft'", false],
    ["status in ['draft', 'sent']", true],
    ["status not in ['draft', 'sent']", false],
    ["status == 'sent' and valid_until < today", true],
    ["status == 'sent' and valid_until < '2026-11-01'", false],
    ["done == false", true],
    ["not done", true],
    ["notes == null", true],
    ["notes != null or status == 'sent'", true],
    ["notes < 'a'", false],
    ["owner == me", true],
    ["quantity * unit_price", 259.5],
    ["round(quantity * unit_price * tax_rate / 100, 2)", 49.31],
    ["round(quantity * unit_price, 2) + round(quantity * unit_price * tax_rate / 100, 2)", 308.81],
    ["coalesce(notes, 'leer')", "leer"],
    ["quantity / 0", null],
    ["(quantity + 1) * 2 - -1", 9],
    ["quantity >= 3 and quantity <= 3", true],
  ])("%s gives %j", (text, value) => {
    expect(evaluate(text, scope)).toBe(value);
  });

  it.each(["status ==", "status = 'x'", "round(1", "1 2"])("refuses %s", (text) => {
    expect(() => evaluate(text, scope)).toThrow();
  });
});
