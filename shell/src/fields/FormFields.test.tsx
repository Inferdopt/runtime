// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Field } from "../api";
import { spanText } from "./DayInput";
import { FormFields } from "./FormFields";

const FIELDS: Record<string, Field> = {
  starts_on: { type: "date", label: "Von" },
  ends_on: { type: "date", label: "Bis" },
  period: { type: "text", label: "Zeitraum", readonly: true, dates: ["starts_on", "ends_on"] },
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-08T10:00:00") });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// A form that holds a span's two days shows the span once, picked in one calendar, and no field per day.
it("picks a span into the two days the form holds", async () => {
  const change = vi.fn();
  render(<FormFields module="offers" fields={FIELDS} names={["period", "starts_on", "ends_on"]} draft={{ values: { starts_on: "15.12.2026", ends_on: "18.12.2026" }, titles: {} }} errors={{}} onChange={change} />);
  expect(screen.queryByLabelText("Von")).toBeNull();
  const span = screen.getByRole("button", { name: "Zeitraum" });
  expect(span.textContent).toBe("15.–18.12.");
  await act(async () => span.click());
  await act(async () => screen.getByRole("button", { name: "22. Dezember 2026" }).click());
  await act(async () => screen.getByRole("button", { name: "20. Dezember 2026" }).click());
  expect(change.mock.calls).toEqual([["starts_on", "20.12.2026"], ["ends_on", "22.12.2026"]]);
});

// A span is written short enough for a line's cell, with a year only where it is not this one.
it.each([
  ["2026-12-15", "2026-12-18", "15.–18.12."],
  ["2026-12-15", null, "15.12."],
  ["2026-12-29", "2027-01-02", "29.12.2026–02.01.2027"],
  ["2027-03-01", "2027-03-31", "01.–31.03.2027"],
  ["2026-11-30", "2026-12-02", "30.11.–02.12."],
])("writes the span %s to %s as %s", (from, to, shown) => {
  expect(spanText(from, to, "2026-12-08")).toBe(shown);
});
