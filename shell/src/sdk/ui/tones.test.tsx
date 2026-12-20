// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { bar } from "./bar/meta";
import { BarChart } from "./bar/BarChart";
import { combo } from "./combo/meta";
import { ComboChart } from "./combo/ComboChart";
import { Donut } from "./donut/Donut";
import { colour, toneColour, type Tone } from "./style";

const columnsOf = () => [...screen.getByRole("img").querySelectorAll<HTMLElement>("span.rounded-t-\\[4px\\]")].map((column) => column.style.background);
const ROWS = [
  { group: "offen", count: 5 },
  { group: "erledigt", count: 3 },
];

describe("a chart's colours by their names in the design", () => {
  it.each<[Tone, string]>([
    ["blue", colour.now],
    ["grey", colour.rest],
    ["green", colour.good],
    ["red", colour.bad],
    ["category-3", "var(--ui-series-3)"],
  ])("%s is the shell's token", (tone, value) => expect(toneColour(tone)).toBe(value));

  // the design is a default: a colour the person wished for is drawn as it is; what is no colour keeps the chart's own
  it.each([
    ["#7c3aed", "#7c3aed"],
    ["purple", "purple"],
    ["rgb(124 58 237)", "rgb(124 58 237)"],
    ["dunkel blau", undefined],
    ["", undefined],
  ])("takes the CSS colour %s as it is", (tone, value) => expect(toneColour(tone)).toBe(value));

  it("draws every bar in one name, or each bar in its own", () => {
    const { unmount } = render(<BarChart {...bar.example} colours={["green"]} />);
    expect(new Set(columnsOf())).toEqual(new Set([colour.good]));
    unmount();
    render(<BarChart {...bar.example} rows={ROWS} colours={["category-2", "red"]} />);
    expect(columnsOf()).toEqual(["var(--ui-series-2)", colour.bad]);
  });

  it("names a combo's columns and line, over its sign", () => {
    const { container } = render(<ComboChart {...combo.example} colours={["blue", "grey", "category-4"]} />);
    expect(new Set(columnsOf())).toEqual(new Set([colour.now, colour.rest]));
    expect(container.querySelector("polyline:last-of-type")?.getAttribute("stroke")).toBe("var(--ui-series-4)");
  });

  it("keeps a combo's sign where no name is given", () => {
    render(<ComboChart {...combo.example} colours={[]} />);
    expect(new Set(columnsOf())).toEqual(new Set([colour.good, colour.bad]));
  });

  it("gives a ring's parts their names in the rows' order", () => {
    const { container } = render(<Donut title="Stand" rows={ROWS} colours={["green", "red"]} />);
    expect([...container.querySelectorAll("li span.size-2\\.5")].map((dot) => (dot as HTMLElement).style.background)).toEqual([colour.good, colour.bad]);
  });
});
