// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Segmented } from "./Segmented";

// Two to four choices stand side by side; more fold behind „+N weitere“, which opens all of them to pick from.

const options = (count: number) => Array.from({ length: count }, (_, at) => ({ value: `m${at + 1}`, label: `Monat ${at + 1}` }));
const track = () => screen.getAllByRole("radiogroup", { name: "Zeitraum" })[0] as HTMLElement;

describe("Segmented with many choices", () => {
  it.each<[string, number, string, string[], string | null]>([
    ["four stand side by side", 4, "m2", ["Monat 1", "Monat 2", "Monat 3", "Monat 4"], null],
    ["more fold, the picked one stays", 34, "m20", ["Monat 1", "Monat 2", "Monat 20"], "+31 weitere"],
  ])("%s", (_, count, value, shown, more) => {
    render(<Segmented label="Zeitraum" options={options(count)} value={value} onChange={() => undefined} />);
    expect(within(track()).getAllByRole("radio").map((radio) => radio.textContent)).toEqual(shown);
    expect(within(track()).queryByRole("button", { name: /weitere/ })?.textContent ?? null).toBe(more);
  });

  it("opens all of them and picks one", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Segmented label="Zeitraum" options={options(34)} value="m1" onChange={onChange} />);
    await user.click(within(track()).getByRole("button", { name: "+31 weitere" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("radio", { name: "Monat 30" }));
    expect(onChange).toHaveBeenCalledWith("m30");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
