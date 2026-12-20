// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { colour } from "../style";
import { ComboChart, type ComboChartProps } from "./ComboChart";
import { combo } from "./meta";

const MONEY = { ...combo.example, tones: undefined } satisfies ComboChartProps;
const IN_OUT: string[] = [colour.good, colour.bad];

// the columns' colours in their order, and the legend's dots of the two columns
function drawn(props: ComboChartProps) {
  const { container } = render(<ComboChart {...props} />);
  const columns = [...screen.getByRole("img").querySelectorAll<HTMLElement>("span.rounded-t-\\[4px\\]")].map((column) => column.style.background);
  const legend = [...container.querySelectorAll<HTMLElement>("figcaption span.size-2")].map((dot) => dot.style.background);
  return { columns, legend };
}

describe("a combo's tones", () => {
  it("draws money in green and out red, in the columns and the legend", () => {
    const { columns, legend } = drawn({ ...MONEY, tones: "sign" });
    expect(columns).toEqual((MONEY.rows ?? []).flatMap(() => IN_OUT));
    expect(legend).toEqual(IN_OUT);
  });

  it.each([
    ["without tones", MONEY],
    ["with a tone it does not know", { ...MONEY, tones: "brand" as "sign" }],
    ["with tones but one column", { ...MONEY, y2: undefined, tones: "sign" as const }],
  ])("keeps blue and grey %s", (_, props) => {
    const { columns, legend } = drawn(props);
    expect(columns.length).toBeGreaterThan(0);
    expect(columns.some((one) => IN_OUT.includes(one))).toBe(false);
    expect(legend.some((one) => IN_OUT.includes(one))).toBe(false);
    expect(legend[0]).toBe(colour.past);
  });
});

describe("a combo's statement", () => {
  it("is said whole: on a narrow card it runs on to a second line, never cut with „…“", () => {
    const { container } = render(<ComboChart {...MONEY} />);
    const said = container.querySelector("header p") as HTMLElement;
    expect(said.textContent).toMatch(/·/);
    expect(said.className).not.toMatch(/truncate|ellipsis|nowrap/);
  });
});
