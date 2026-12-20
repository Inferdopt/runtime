// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DataRecord } from "../api";
import { FieldValue } from "./FieldValue";

const record = (values: Record<string, unknown>) => ({ id: "r1", _title: "Lieferant", ...values }) as unknown as DataRecord;

afterEach(cleanup);

describe("a number's look", () => {
  it("draws a rating as stars, as many filled as it has", () => {
    const { container } = render(<FieldValue field={{ type: "int", label: "Bewertung", look: "stars" }} name="value" record={record({ value: 4 })} />);
    expect(screen.getByRole("img", { name: "4 von 5 Sternen" })).toBeTruthy();
    expect(container.querySelectorAll("svg.fill-current")).toHaveLength(4);
  });

  it("draws a progress as a bar as long as its percent, beside the percent", () => {
    const { container } = render(<FieldValue field={{ type: "percent", label: "Fortschritt", look: "bar" }} name="value" record={record({ value: "60.00" })} />);
    expect(container.textContent).toMatch(/60.*%/);
    expect(container.querySelector<HTMLElement>("[style]")?.style.width).toBe("60%");
  });
});
