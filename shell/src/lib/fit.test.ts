import { describe, expect, it } from "vitest";
import type { Entity } from "../api";
import { measured } from "../screens/Fitted";
import { CELL, EDGE, fitColumns, listsPerRow, type Measured } from "./fit";

const number: Measured = { name: "number", width: 100, keep: false, grows: false };
const customer: Measured = { name: "customer", width: 190, keep: false, grows: true };
const subject: Measured = { name: "subject", width: 230, keep: false, grows: true };
const total: Measured = { name: "total", width: 70, keep: true, grows: false };
const until: Measured = { name: "valid_until", width: 72, keep: false, grows: false };
const waiting = [number, customer, subject, total, until];
const names = (columns: Measured[], width: number) => fitColumns(columns, width).map((column) => column.name);

describe("the columns a short list has room for", () => {
  it.each([
    [1048, ["number", "customer", "subject", "total", "valid_until"]],
    [604, ["number", "customer", "total", "valid_until"]],
    [524, ["number", "customer", "total"]],
    [349, ["number", "total", "valid_until"]],
    [260, ["number", "total"]],
    [120, ["number"]],
  ])("at %i px: %j", (width, expected) => {
    expect(names(waiting, width)).toEqual(expected);
  });

  it("fills the width exactly, the room left going to the text columns by their length", () => {
    const fitted = fitColumns(waiting, 1048);
    expect(fitted.reduce((sum, column) => sum + column.width, 0)).toBeCloseTo(1048);
    const [, first, second] = fitted;
    expect(first!.width).toBeGreaterThanOrEqual(190 + CELL);
    expect(second!.width).toBeGreaterThanOrEqual(230 + CELL);
    expect(fitted[3]!.width).toBe(70 + CELL);
  });

  it("lets a long text run out before anything else grows, and keeps a number in front narrow", () => {
    const fitted = fitColumns([{ ...number, grows: true }, { ...customer, width: 250 }, total], 524);
    const [first, third] = [100 + CELL + EDGE, 70 + CELL + EDGE];
    expect(fitted.map((column) => Math.round(column.width))).toEqual([first, 524 - first - third, third]);
  });

  it("adds no further column at the cost of a long text", () => {
    const whole = 100 + 250 + 70 + 72 + 4 * CELL + 2 * EDGE;
    expect(names([number, { ...customer, width: 250 }, total, until], whole)).toEqual(["number", "customer", "total", "valid_until"]);
    expect(names([number, { ...customer, width: 250 }, total, until], whole - 1)).toEqual(["number", "customer", "total"]);
  });

  it("gives the room left to the first column when no column holds text", () => {
    const [second, third] = [70 + CELL, 72 + CELL + EDGE];
    expect(fitColumns([number, total, until], 500).map((column) => Math.round(column.width))).toEqual([500 - second - third, second, third]);
  });

  it("counts a very long text only up to a readable length", () => {
    expect(names([number, { ...customer, width: 900 }, total], 524)).toEqual(["number", "customer", "total"]);
  });
});

describe("how many lists stand in a row", () => {
  const short: Measured[] = [{ name: "name", width: 150, keep: false, grows: true }, { name: "city", width: 80, keep: false, grows: true }, { name: "phone", width: 100, keep: false, grows: false }];
  it.each([
    ["three wide lists at 1208 px stand two in a row", [waiting, waiting, waiting], 1208, 2],
    ["three wide lists at 1700 px stand side by side", [waiting, waiting, waiting], 1700, 3],
    ["two short lists share a row", [short, short], 1048, 2],
    ["three short lists share a row", [short, short, short], 1300, 3],
    ["a list alone has the row", [waiting], 1048, 1],
    ["lists too wide for half the room stand alone", [waiting, waiting], 800, 1],
  ])("%s", (_name, lists, width, expected) => {
    expect(listsPerRow(lists, width)).toBe(expected);
  });

  // three empty lists in the platform's preview frame: their titles and "Alle ansehen" need more than a third
  it("lists whose heads do not fit side by side stand fewer in a row", () => {
    const empty: Measured[] = [{ name: "number", width: 60, keep: true, grows: false }, { name: "customer", width: 50, keep: false, grows: true }];
    expect(listsPerRow([empty, empty, empty], 560)).toBe(3);
    expect(listsPerRow([empty, empty, empty], 560, [300, 280, 220])).toBe(1);
    expect(listsPerRow([empty, empty, empty], 700, [300, 280, 220])).toBe(2);
  });
});

describe("the columns a list of records keeps", () => {
  it("keeps what names a record although the manifest lists it late", () => {
    const job: Entity = {
      label: { one: "Einsatz", many: "Einsätze" },
      parent: null,
      titled_by: ["task"],
      can: { read: true, create: true },
      fields: { date: { type: "date", label: "Datum" }, start: { type: "datetime", label: "Beginn" }, customer: { type: "ref", label: "Kunde" }, task: { type: "text", label: "Aufgabe" } },
    };
    const columns = measured(job, ["date", "start", "customer", "task"], [90, 130, 120, 180]);
    expect(fitColumns(columns, 520).map((column) => column.name)).toEqual(["date", "start", "task"]);
  });

  // an order list in the platform's frame: the status in a word goes before the long tail of a customer's name
  it("keeps a choice before the texts", () => {
    const order: Entity = {
      label: { one: "Auftrag", many: "Aufträge" },
      parent: null,
      can: { read: true, create: true },
      fields: { number: { type: "text", label: "Nummer" }, customer: { type: "ref", label: "Kunde" }, project: { type: "text", label: "Projekt" }, event: { type: "ref", label: "Veranstaltung" }, status: { type: "choice", label: "Status" }, net_total: { type: "money", label: "Summe netto" }, delivery_date: { type: "date", label: "Liefertermin" } },
    };
    const columns = measured(order, ["number", "customer", "project", "event", "status", "net_total", "delivery_date"], [193, 265, 199, 203, 99, 91, 86]);
    expect(fitColumns(columns, 1160).map((column) => column.name)).toEqual(["number", "customer", "project", "status", "net_total", "delivery_date"]);
  });
});
