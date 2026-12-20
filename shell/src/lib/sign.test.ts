import { describe, expect, it } from "vitest";
import { signClass } from "./sign";

describe("a figure with a sign", () => {
  it.each([
    ["a negative amount", { type: "money" as const }, -640, false, "text-danger"],
    ["a positive amount that runs one way", { type: "money" as const }, 640, false, undefined],
    ["a positive amount that runs both ways", { type: "money" as const, signed: true }, 640, false, "text-success"],
    ["a change of money", { type: "money" as const }, 120, true, "text-success"],
    ["a count", { type: "int" as const }, -3, true, undefined],
    ["zero", { type: "money" as const, signed: true }, 0, false, undefined],
    ["nothing", { type: "money" as const, signed: true }, null, false, undefined],
  ])("%s", (_, field, value, change, wanted) => {
    expect(signClass(field, value, change)).toBe(wanted);
  });
});
