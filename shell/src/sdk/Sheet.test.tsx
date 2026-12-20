// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Sheet, type SheetColumn } from "./Sheet";

type Lot = { id: string; part: string; quantity: string; minutes: string };

const COLUMNS: SheetColumn<Lot>[] = [
  { key: "part", label: "Teil", suggest: (typed) => ["40 P", "42 FT", "42 U"].filter((code) => code.startsWith(typed.toUpperCase())).map((code) => ({ value: code, label: code })) },
  { key: "quantity", label: "Stück", align: "right" },
  { key: "minutes", label: "Minuten", computed: true },
];
const LOTS: Lot[] = [
  { id: "l1", part: "40 P", quantity: "12100", minutes: "343" },
  { id: "l2", part: "42 U", quantity: "480", minutes: "17" },
];

function draw() {
  const said = { onChange: vi.fn(), onCreate: vi.fn(), onSelect: vi.fn() };
  render(<Sheet label="Plan" columns={COLUMNS} groups={[{ key: "a1", title: "Anlage I", rows: LOTS }]} {...said} />);
  return said;
}

const cell = (row: number, column: number) => (screen.getAllByRole("row")[row + 2] as HTMLElement).querySelectorAll('[role="gridcell"]')[column] as HTMLElement;

describe("Sheet", () => {
  it("keeps what is typed into a cell and moves down on Enter", async () => {
    const said = draw();
    await userEvent.click(cell(0, 1));
    await userEvent.keyboard("9000{Enter}");
    expect(said.onChange).toHaveBeenCalledWith(LOTS[0], "quantity", "9000");
    expect(cell(1, 1).getAttribute("aria-selected")).toBe("true");
  });

  it("makes a new row from what is typed into the empty last row", async () => {
    const said = draw();
    await userEvent.click(cell(2, 1));
    await userEvent.keyboard("500{Enter}");
    expect(said.onCreate).toHaveBeenCalledWith("a1", "quantity", "500", null);
  });

  it("takes the offer chosen with the arrows", async () => {
    const said = draw();
    await userEvent.click(cell(2, 0));
    await userEvent.keyboard("4");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["40 P", "42 FT", "42 U"]);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(said.onCreate).toHaveBeenCalledWith("a1", "part", "42 FT", null);
  });

  it("never types into a column the system works out", async () => {
    const said = draw();
    await userEvent.click(cell(0, 2));
    await userEvent.keyboard("7{Enter}");
    expect(said.onChange).not.toHaveBeenCalled();
    expect(said.onSelect).toHaveBeenCalledWith(LOTS[0]);
  });

  it("never types into a locked cell", async () => {
    const said = { onChange: vi.fn(), onCreate: vi.fn(), onSelect: vi.fn() };
    render(<Sheet label="Plan" columns={COLUMNS} groups={[{ key: "a1", title: "Anlage I", rows: LOTS }]} locked={(row, key) => row.id === "l2" && key === "part"} {...said} />);
    await userEvent.click(cell(1, 0));
    await userEvent.keyboard("4{Enter}");
    expect(said.onChange).not.toHaveBeenCalled();
  });

  it("starts a new row in its first column one types into", async () => {
    const said = draw();
    await userEvent.click(cell(2, 2));
    await userEvent.keyboard("4{ArrowDown}{Enter}");
    expect(said.onCreate).toHaveBeenCalledWith("a1", "part", "42 FT", null);
  });

  it("lets a change go on Escape", async () => {
    const said = draw();
    await userEvent.click(cell(1, 1));
    await userEvent.keyboard("1{Escape}");
    expect(said.onChange).not.toHaveBeenCalled();
    expect(cell(1, 1).textContent).toBe("480");
  });

  it("puts a new row in before another one", async () => {
    const said = draw();
    await userEvent.click(screen.getAllByRole("button", { name: "Zeile davor einfügen" })[1] as HTMLElement);
    await userEvent.click(cell(1, 1));
    await userEvent.keyboard("250{Enter}");
    expect(said.onCreate).toHaveBeenCalledWith("a1", "quantity", "250", LOTS[1]);
  });
});
