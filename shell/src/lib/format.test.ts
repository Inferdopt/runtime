import { describe, expect, it } from "vitest";
import type { Field } from "../api";
import { editText, formatBrief, formatPeriod, formatSize, formatValue, formatWhen, numberText, parseDate, parseDateTime, parseInput, parseNumber, periodCount, periodStart, typedText, typingProblem } from "./format";

const NOW = new Date(2026, 10, 20, 9, 30);
const NBSP = String.fromCharCode(160);
const status: Field = { type: "choice", options: [{ value: "draft", label: "Entwurf" }, { value: "sent", label: "Gesendet" }] };

describe("formatValue", () => {
  it.each<[Field, unknown, string]>([
    [{ type: "money" }, "1250.00", "1.250,00 €"],
    [{ type: "money" }, "0.5", "0,50 €"],
    // a sum that comes out as minus nothing has no sign („-0,00 €“ stood in a monthly table on 13 December)
    [{ type: "money" }, -0, "0,00 €"],
    [{ type: "money" }, -0.004, "0,00 €"],
    [{ type: "money" }, -12.5, "-12,50 €"],
    [{ type: "decimal" }, "2.50", "2,5"],
    [{ type: "decimal" }, "14", "14"],
    [{ type: "int" }, 12000, "12.000"],
    [{ type: "percent" }, "12.50", "12,5 %"],
    [{ type: "bool" }, true, "Ja"],
    [{ type: "bool" }, false, "Nein"],
    [{ type: "date" }, "2026-11-20", "20.11.2026"],
    [{ type: "date", snap: "week" }, "2026-11-30", "KW 49 · 30.11.–06.12."],
    [{ type: "date", snap: "month" }, "2026-12-01", "Dezember 2026"],
    [status, "sent", "Gesendet"],
    [status, "gone", "gone"],
    [{ type: "text" }, "Müller GmbH", "Müller GmbH"],
    [{ type: "text" }, null, ""],
    [{ type: "money" }, "", ""],
  ])("%j shows %j as %s", (field, value, text) => {
    expect(formatValue(field, value).replaceAll(NBSP, " ")).toBe(text);
  });

  it("names a referenced record by the title the server sent", () => {
    const record = { _refs: { customer: { entity: "customers.customer", id: "1", title: "Müller GmbH" }, owner: null } };
    expect(formatValue({ type: "ref", to: "customers.customer" }, "1", record, "customer")).toBe("Müller GmbH");
    expect(formatValue({ type: "person" }, "7", record, "owner")).toBe("");
  });
});

describe("formatBrief", () => {
  it.each<[Field, number, string]>([
    [{ type: "money" }, 20_700_000, `20,7${NBSP}Mio.${NBSP}€`],
    [{ type: "money" }, 4000, `4.000${NBSP}€`],
    [{ type: "money" }, 250, `250${NBSP}€`],
    [{ type: "money" }, 249.5, `249,50${NBSP}€`],
    [{ type: "decimal" }, 2.5, "2,5"],
  ])("tells %o %s as %s", (field, value, said) => {
    expect(formatBrief(field, value)).toBe(said);
  });
});

describe("what a person types", () => {
  it.each([
    ["1.250,00", 1250],
    ["1250,5", 1250.5],
    ["1250.5", 1250.5],
    ["1.250", 1250],
    ["12 %", 12],
    ["1.250,00 €", 1250],
    ["-3,5", -3.5],
    ["abc", null],
    ["1,2,3", null],
  ])("reads %s as the number %s", (text, number) => {
    expect(parseNumber(text)).toBe(number);
  });

  it.each([
    ["20.11.2026", "2026-11-20"],
    ["1.2.26", "2026-02-01"],
    ["20.11.", "2026-11-20"],
    ["2026-11-20", "2026-11-20"],
    ["31.02.2026", null],
    ["morgen", null],
  ])("reads %s as the date %s", (text, date) => {
    expect(parseDate(text, NOW)).toBe(date);
  });

  it("reads a date with a time in the person's time zone", () => {
    expect(parseDateTime("20.11.2026 14:30", NOW)).toBe(new Date(2026, 10, 20, 14, 30).toISOString());
    expect(parseDateTime("20.11.2026 25:00", NOW)).toBeNull();
  });

  it.each<[Field, string, unknown]>([
    [{ type: "money" }, "1.250", { ok: true, value: "1250.00" }],
    [{ type: "percent" }, "12,5", { ok: true, value: "12.50" }],
    [{ type: "decimal" }, "2,5", { ok: true, value: "2.5" }],
    [{ type: "int" }, "3", { ok: true, value: 3 }],
    [{ type: "int" }, "3,5", { ok: false, message: "Gib eine ganze Zahl ein." }],
    [{ type: "money" }, "viel", { ok: false, message: "Gib eine Zahl ein." }],
    [{ type: "date" }, "20.11.", { ok: true, value: "2026-11-20" }],
    [{ type: "date" }, "bald", { ok: false, message: "Gib ein Datum ein, zum Beispiel 20.11.2026." }],
    [{ type: "text" }, "  Müller  ", { ok: true, value: "Müller" }],
    [{ type: "money" }, "  ", { ok: true, value: null }],
  ])("%j takes %j", (field, text, parsed) => {
    expect(parseInput(field, text, NOW)).toEqual(parsed);
  });

  it.each<[Field, unknown, string]>([
    [{ type: "money" }, "1250.00", "1250,00"],
    [{ type: "decimal" }, "2.50", "2,5"],
    [{ type: "date" }, "2026-11-20", "20.11.2026"],
    [{ type: "text" }, null, ""],
  ])("%j starts editing %j as %s", (field, value, text) => {
    expect(editText(field, value)).toBe(text);
  });
});

describe("small readings", () => {
  it.each([
    [512, "512 B"],
    [284_113, "284 KB"],
    [1_240_000, "1,2 MB"],
  ])("%i bytes read %s", (bytes, text) => {
    expect(formatSize(bytes)).toBe(text);
  });

  it.each([
    [new Date(2026, 10, 20, 8, 5), "heute, 08:05"],
    [new Date(2026, 10, 19, 22, 15), "gestern, 22:15"],
    [new Date(2026, 10, 11, 14, 0), "11.11.2026, 14:00"],
  ])("%s reads %s", (time, text) => {
    expect(formatWhen(time.toISOString(), NOW)).toBe(text);
  });
});

describe("a field's own number of places", () => {
  it.each([
    [{ type: "decimal" as const, decimals: 2 }, "1.5", "1,50"],
    [{ type: "decimal" as const, decimals: 0 }, "2.4", "2"],
    [{ type: "percent" as const, decimals: 1 }, "19", "19,0 %"],
  ])("%o", (field, value, shown) => {
    expect(formatValue(field, value)).toBe(shown);
  });
});

describe("typing", () => {
  const day: Field = { type: "date" };
  it.each([
    ["120627", "12.06.27"],
    ["12.062", "12.06.2"],
    ["15.06.2027abc", "15.06.2027"],
    ["1.2.27", "1.2.27"],
    ["3112202699", "31.12.2026"],
  ])("a day typed as %s reads %s", (raw, shown) => expect(typedText(day, raw)).toBe(shown));

  it("keeps letters out of numbers", () => {
    expect(typedText({ type: "money" }, "12a,5€")).toBe("12,5");
    expect(typedText({ type: "int" }, "3,5")).toBe("35");
    // a grid's cell takes a number without a field behind it
    expect(numberText("4 Stück")).toBe("4");
  });

  it.each([
    ["32", false, "Diesen Tag gibt es nicht."],
    ["12.13", false, "Einen Monat über 12 gibt es nicht."],
    ["31.02.2027", false, "Diesen Tag gibt es nicht."],
    ["12.06", false, null],
    ["12.06.2027", false, null],
    ["12.0", true, "Gib ein Datum ein, zum Beispiel 20.11.2026."],
  ])("a day %s (left: %s) says %s", (text, left, said) => expect(typingProblem(day, text, left)).toBe(said));
});

describe("periods", () => {
  it.each<["week" | "month", string, string, string]>([
    ["week", "2026-12-02", "2026-11-30", "KW 49 · 30.11.–06.12."],
    ["week", "2027-01-03", "2026-12-28", "KW 53 · 28.12.–03.01."],
    ["week", "2026-11-30", "2026-11-30", "KW 49 · 30.11.–06.12."],
    ["month", "2026-12-24", "2026-12-01", "Dezember 2026"],
  ])("a %s of %s starts on %s and reads %s", (snap, day, start, text) => {
    expect(periodStart(snap, day)).toBe(start);
    expect(formatPeriod(snap, day)).toBe(text);
  });

  it.each<["week" | "month", string, string, number]>([
    ["week", "2026-12-02", "2026-12-24", 4],
    ["week", "2026-12-02", "2026-11-30", 1],
    ["week", "2026-12-02", "2026-11-29", 0],
    ["week", "2026-12-21", "2027-01-04", 3],
    ["month", "2026-11-15", "2027-02-01", 4],
    ["month", "2026-11-15", "2026-10-31", 0],
  ])("%s from %s to %s are %i", (snap, from, until, count) => expect(periodCount(snap, from, until)).toBe(count));
});
