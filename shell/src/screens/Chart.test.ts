import { expect, it } from "vitest";
import { whole } from "./Chart";

const euro = (value: number) => `${new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)} €`;
const days = (value: number) => new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 }).format(value);

it.each([
  ["a large amount without cents", euro, 3999.6, "4.000 €"],
  ["a whole small amount without cents", euro, 4, "4 €"],
  ["a small amount with its cents", euro, 7.5, "7,50 €"],
  ["a small figure as it is, not rounded to nothing", days, 0.4, "0,4"],
  ["below zero the same", euro, -1234.4, "-1.234 €"],
])("%s", (_name, format, value, expected) => {
  expect(whole(format, value)).toBe(expected);
});
