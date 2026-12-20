import { describe, expect, it } from "vitest";
import type { Field } from "../api";
import { labelStep } from "../screens/Chart";
import { fromNativeDate, nativeDate } from "./FieldEditor";

describe("a day picked with the phone's own wheel", () => {
  it.each([
    [{ type: "date" }, "20.11.2026", { type: "date", value: "2026-11-20" }],
    [{ type: "date" }, "2026-11-20", { type: "date", value: "2026-11-20" }],
    [{ type: "date" }, "", { type: "date", value: "" }],
    [{ type: "datetime" }, "20.11.2026 09:30", { type: "datetime-local", value: "2026-11-20T09:30" }],
    [{ type: "datetime" }, "", { type: "datetime-local", value: "" }],
    [{ type: "money" }, "12,50", null],
  ] as [Field, string, ReturnType<typeof nativeDate>][])("%o holding %j", (field, text, wanted) => {
    expect(nativeDate(field, text)).toEqual(wanted);
  });

  it.each([
    ["2026-11-20", "2026-11-20"],
    ["2026-11-20T09:30", "2026-11-20 09:30"],
  ])("gives %j back to the form as %j", (value, typed) => {
    expect(fromNativeDate(value)).toBe(typed);
  });
});

describe("the labels under a chart", () => {
  it.each([
    [8, 900, 1],
    [8, 358, 2],
    [12, 358, 3],
    [0, 358, 1],
    [5, 0, 1],
  ])("of %i bars in %ipx stand every %i bars", (labels, width, step) => {
    expect(labelStep(labels, width)).toBe(step);
  });
});
