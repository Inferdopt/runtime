// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BarChart } from "./bar/BarChart";
import { Donut } from "./donut/Donut";

const ROWS = [
  { group: "Wasser", sum_kosten: 900, count: 3 },
  { group: "Heizung", sum_kosten: 400, count: 1 },
];
const tip = (row: Record<string, unknown>) => `${String(row.count)} Meldungen`;

// Own words at the pointer: code adds to a chart what its rows hold beyond the figure it draws.
describe("a chart's tip", () => {
  it("names the bar at the pointer with its own words", () => {
    render(<BarChart title="Kosten" rows={ROWS} y="sum_kosten" tip={tip} />);
    expect(screen.queryByText(/Meldungen/)).toBeNull();
    fireEvent.pointerEnter(screen.getByRole("img").querySelectorAll("span.flex-1")[0]!);
    expect(screen.getByText(/3 Meldungen/)).toBeTruthy();
  });

  it("names the part of a ring at the pointer with its own words", () => {
    render(<Donut title="Kosten" rows={ROWS} value="sum_kosten" tip={tip} />);
    fireEvent.pointerEnter(screen.getByRole("img").querySelectorAll("circle")[2]!);
    expect(screen.getByText(/1 Meldungen/)).toBeTruthy();
  });
});
