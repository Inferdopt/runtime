// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RoleMatrix } from "../role-matrix/RoleMatrix";
import { CellValue } from "./Cell";
import { DataTable } from "./DataTable";
import { COLUMNS, orders } from "./example";
import { fitWidth } from "./fit";
import { wordLines } from "./lines";
import { suggestRights } from "./roles";
import type { Person, Role, Row, TableColumn, TableRights } from "./types";

// The table's edge cases that need no real browser (the browser run checks the pinned column, the popover's place and
// the wheel): many values in a cell, words without spaces, millions and minus, gaps, a division by zero, sorting gaps,
// rows without a maker, empty tables, a filter that finds nothing, the choice and an edit while rows move and scroll,
// copying what is not drawn, role matrices of 1, 6 and 10 roles.

const sizes = { clientHeight: 2000, clientWidth: 1400 };
const kept = Object.keys(sizes).map((key) => [key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)] as const);
beforeAll(() => {
  for (const [key, value] of Object.entries(sizes)) Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => value });
});
afterAll(() => {
  for (const [key, descriptor] of kept) if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor);
});
afterEach(() => vi.useRealTimers());

const CREW: Person[] = ["Lena Hartmann", "Jonas Weber", "Mia Schulz", "Tim Becker", "Sara Klein", "Paul Wagner", "Emma Wolf"].map((name, index) => ({ id: `p${index}`, name }));
const team: TableColumn = { key: "team", label: "Team", type: "person", multiple: true, people: CREW };
const labels: TableColumn = { key: "leistung", label: "Leistung", type: "labels", options: ["Wartung", "Montage", "Reparatur", "Beratung", "Notdienst", "Planung"].map((value) => ({ value })) };

const grid = () => screen.getByRole("grid");
const cell = (r: number, c: number) => grid().querySelector(`[role="gridcell"][data-r="${r}"][data-c="${c}"]`) as HTMLElement;
const text = (r: number, c: number) => cell(r, c).textContent ?? "";
const sink = () => document.querySelector("section textarea") as HTMLTextAreaElement;
const statement = () => document.querySelector("[data-statement]")?.textContent ?? "";
const card = () => screen.getByRole("region", { name: "Aufträge" }).textContent ?? "";
const copied = () => {
  const setData = vi.fn();
  fireEvent.copy(sink(), { clipboardData: { setData } });
  return String(setData.mock.calls[0]?.[1] ?? "");
};

function Table({ rows: first, columns, rights, create = true }: { rows: Row[]; columns: TableColumn[]; rights?: TableRights; create?: boolean }) {
  const [rows, setRows] = useState(first);
  return (
    <DataTable
      title="Aufträge"
      noun={["Auftrag", "Aufträge"]}
      columns={columns}
      rows={rows}
      rights={rights}
      onChange={(id, field, value) => setRows((old) => old.map((row) => (row.id === id ? { ...row, [field]: value } : row)))}
      onCreate={create ? (values) => setRows((old) => [...old, { id: `neu-${old.length}`, ...values }]) : undefined}
    />
  );
}

describe("a cell with many values", () => {
  it.each([
    ["seven people: three faces, +4, no names", team, CREW.map((person) => person.id), 400, { faces: 3, plus: "+4", names: false }],
    ["two people with room: both first names", team, ["p0", "p1"], 400, { faces: 2, plus: null, names: true }],
    ["two people in a narrow cell: faces only", team, ["p0", "p1"], 60, { faces: 2, plus: null, names: false }],
    ["seven people in 40 px: one face, +6", team, CREW.map((person) => person.id), 40, { faces: 1, plus: "+6", names: false }],
  ])("%s", (_, column, value, room, expected) => {
    const { container } = render(<CellValue value={value} column={column} first={false} room={room} />);
    expect(container.querySelectorAll('[aria-hidden="true"][style*="z-index"]')).toHaveLength(expected.faces);
    expect(container.textContent?.match(/\+\d+/)?.[0] ?? null).toBe(expected.plus);
    expect(container.textContent?.includes("Lena, Jonas")).toBe(expected.names);
  });

  it("shows labels as many as fit, then +N, and never wider than its room", () => {
    const { container } = render(<CellValue value={labels.options?.map((option) => option.value)} column={labels} first={false} room={150} />);
    const shown = container.querySelectorAll("[data-cut] > span > span:not(:last-child)").length;
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(6);
    expect(container.textContent).toMatch(new RegExp(`\\+${6 - shown}$`));
  });

  it("floats the whole list under the cell after a short rest of the pointer, and lets it go when it leaves", () => {
    vi.useFakeTimers();
    const { container } = render(<CellValue value={CREW.map((person) => person.id)} column={team} first={false} room={160} />);
    const cut = container.querySelector("[data-cut]") as HTMLElement;
    fireEvent.mouseEnter(cut, { buttons: 0 });
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => vi.advanceTimersByTime(500));
    expect(within(screen.getByRole("tooltip")).getByText("Emma Wolf")).toBeTruthy();
    fireEvent.mouseLeave(cut);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("cuts a word no line can hold (a link, an id) inside, instead of leaving only „…“", () => {
    const measure = (piece: string) => piece.length * 7;
    const fit = wordLines("MF-2026-AUFTRAG-0000118-WAERMEPUMPE-NORD", 140, measure, 2);
    expect(fit).toEqual({ lines: ["MF-2026-", "AUFTRAG-0000118-WAE…"], cut: true });
    expect(wordLines("Siehe MF2026AUFTRAG0000118WAERMEPUMPE", 140, measure, 2).lines).toEqual(["Siehe", "MF2026AUFTRAG000011…"]);
    expect(wordLines("https://ablage.musterfirma.example/auftraege/2026/A-2026-000118/angebot.pdf", 100, measure, 2).lines).toEqual(["https://ablag…"]);
  });

  it("keeps a column within its bound however long a value, and wide enough for a footer of millions", () => {
    const url: TableColumn = { key: "url", label: "Unterlagen", type: "url" };
    expect(fitWidth(url, false, [{ url: `https://ablage.musterfirma.example/${"x".repeat(300)}` }], new Map())).toBeLessThanOrEqual(340);
    const money: TableColumn = { key: "betrag", label: "Betrag", type: "money" };
    const few = fitWidth(money, false, [{ betrag: 5 }], new Map());
    const many = fitWidth(money, false, Array.from({ length: 400 }, () => ({ betrag: 48_750_000 })), new Map());
    expect(many).toBeGreaterThan(few);
  });
});

const EDGE: TableColumn[] = [
  { key: "auftrag", label: "Auftrag" },
  { key: "betrag", label: "Betrag", type: "money" },
  { key: "stunden", label: "Stunden", type: "number" },
  { key: "je", label: "Je Stunde", type: "formula", formula: "betrag / stunden", format: "money" },
  { key: "faellig", label: "Fällig", type: "date" },
  team,
  labels,
  { key: "erledigt", label: "Erledigt", type: "check" },
  { key: "created_by", label: "Angelegt von", type: "person", people: CREW },
];
const edgeRows: Row[] = [
  { id: "a", auftrag: "Wärmepumpe", betrag: 12_500_000, stunden: 0, faellig: "2027-01-15", team: ["p0"], leistung: ["Wartung"], erledigt: true, created_by: "p0" },
  { id: "b", auftrag: "Gutschrift", betrag: -3250.5, stunden: 4, created_by: "p1" },
  { id: "c", auftrag: "Ohne alles" },
  { id: "d", auftrag: "Rohrbruch", betrag: 940, stunden: 2, faellig: "2026-12-20", team: [], leistung: [], created_by: "p0" },
];
const col = (label: string) => EDGE.findIndex((column) => column.label === label);

describe("DataTable at its edges", () => {
  it("writes millions and minus, leaves gaps and a division by zero empty, and adds them up in the footer", () => {
    render(<Table rows={edgeRows} columns={EDGE} />);
    expect(text(0, col("Betrag"))).toBe("12.500.000,00 €");
    expect(text(1, col("Betrag"))).toBe("-3.250,50 €");
    expect(text(0, col("Je Stunde"))).toBe("");
    expect(text(1, col("Je Stunde"))).toBe("-812,63 €");
    for (const label of ["Betrag", "Stunden", "Fällig", "Team", "Leistung", "Angelegt von"]) expect(text(2, col(label))).toBe("");
    const foot = screen.getAllByRole("row").at(-1) as HTMLElement;
    expect(foot.children[col("Betrag") + 1]?.textContent).toBe("12.497.689,50 €");
  });

  it.each([
    ["asc", ["d", "a", "b", "c"]],
    ["desc", ["a", "d", "b", "c"]],
  ])("sorts a column with gaps %s, the gaps always last", async (direction, expected) => {
    const user = userEvent.setup();
    render(<Table rows={edgeRows} columns={EDGE} />);
    await user.click(screen.getAllByRole("columnheader")[col("Fällig")]?.querySelector("button[aria-haspopup]") as HTMLElement);
    await user.click(within(screen.getByRole("dialog")).getByText(direction === "asc" ? "Aufsteigend" : "Absteigend"));
    const firsts = [0, 1, 2, 3].map((r) => text(r, 0));
    expect(firsts).toEqual(expected.map((id) => edgeRows.find((row) => row.id === id)?.auftrag));
  });

  it("keeps a row without a maker to read under „nur eigene“, and says why", async () => {
    const user = userEvent.setup();
    render(<Table rows={edgeRows} columns={EDGE} rights={{ rows: "own", me: "p0" }} />);
    expect(cell(0, 0).getAttribute("aria-readonly")).toBeNull();
    expect(cell(2, 0).getAttribute("aria-readonly")).toBe("true");
    await user.click(cell(2, 0));
    await user.keyboard("x");
    expect(statement()).toMatch(/nicht, wer sie angelegt hat/);
  });

  it.each([
    ["with the right to add: only the row to add", true, /Auftrag anlegen/, null],
    ["without it: says there are none yet", false, null, /Noch keine Aufträge\./],
  ])("draws an empty table %s", (_, create, row, words) => {
    render(<Table rows={[]} columns={EDGE} create={create} />);
    expect(grid().querySelector("[data-new]")?.textContent ?? null).toEqual(row ? expect.stringMatching(row) : null);
    expect(card()).toMatch(words ?? /^(?!.*Noch keine)/);
    expect(statement()).toBe("0 Aufträge");
  });

  it("draws a single row", () => {
    render(<Table rows={edgeRows.slice(0, 1)} columns={EDGE} />);
    expect(statement()).toBe("1 Auftrag");
    // the header, the row, the row to add
    expect(grid().querySelectorAll('[role="row"][aria-rowindex]')).toHaveLength(3);
  });

  it("says when a filter finds nothing among 5.000", async () => {
    const user = userEvent.setup();
    render(<Table rows={orders(5000)} columns={COLUMNS} create={false} />);
    await user.click(screen.getAllByRole("columnheader")[0]?.querySelector("button[aria-haspopup]") as HTMLElement);
    await user.type(screen.getByRole("textbox", { name: "Auftrag enthält" }), "xyz");
    await user.keyboard("{Escape}");
    expect(statement()).toMatch(/^0 von 5\.000 · Filter aufheben/);
    expect(card()).toMatch(/Keine Aufträge passen zum Filter\./);
  });

  it("draws 30 columns", () => {
    const wide = [...COLUMNS, ...Array.from({ length: 15 }, (_, index) => ({ key: `feld${index}`, label: `Feld ${index + 1}` }))];
    render(<Table rows={orders(3)} columns={wide} />);
    expect(screen.getAllByRole("columnheader")).toHaveLength(30);
  });
});

describe("the choice and an edit while rows move and scroll", () => {
  it("copies a whole range, most of it not drawn", async () => {
    const user = userEvent.setup();
    render(<Table rows={orders(5000)} columns={COLUMNS} />);
    await user.click(cell(0, 1));
    await user.keyboard("{Control>}a{/Control}");
    expect(copied().split("\n")).toHaveLength(5000);
  });

  it("moves the choice with its row when the order changes, and drops it when a filter hides the row", async () => {
    const user = userEvent.setup();
    render(<Table rows={edgeRows} columns={EDGE} />);
    await user.click(cell(1, col("Betrag")));
    await user.click(screen.getAllByRole("columnheader")[col("Betrag")]?.querySelector("button[aria-haspopup]") as HTMLElement);
    await user.click(within(screen.getByRole("dialog")).getByText("Aufsteigend"));
    await user.keyboard("{Escape}");
    expect(cell(0, col("Betrag")).getAttribute("aria-selected")).toBe("true");
    expect(text(0, 0)).toBe("Gutschrift");
    await user.click(screen.getAllByRole("columnheader")[0]?.querySelector("button[aria-haspopup]") as HTMLElement);
    await user.type(screen.getByRole("textbox", { name: "Auftrag enthält" }), "Wärme");
    await user.keyboard("{Escape}");
    expect(grid().querySelectorAll('[aria-selected="true"]')).toHaveLength(0);
  });

  it("keeps an editor at its row when the rows in view change, and writes it there", async () => {
    const user = userEvent.setup();
    render(<Table rows={orders(5000)} columns={COLUMNS} />);
    const hours = COLUMNS.findIndex((column) => column.key === "stunden");
    await user.click(cell(1, hours));
    await user.keyboard("42");
    const scroller = grid();
    Object.defineProperty(scroller, "scrollTop", { configurable: true, writable: true, value: 52 * 3000 });
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => {
      run(0);
      return 0;
    });
    fireEvent.scroll(scroller);
    expect(cell(2, 0)).toBeNull();
    expect(cell(1, 0).closest<HTMLElement>('[role="row"]')?.style.position).toBe("absolute");
    const input = scroller.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe("42");
    expect(input.closest('[role="row"]')?.getAttribute("aria-rowindex")).toBe("3");
    await user.keyboard("{Enter}");
    Object.defineProperty(scroller, "scrollTop", { configurable: true, writable: true, value: 0 });
    fireEvent.scroll(scroller);
    expect(text(1, hours)).toBe("42 Std.");
  });
});

describe("RoleMatrix with few and many roles", () => {
  const NAMES = ["Inhaberin", "Büro", "Vertrieb", "Meister", "Monteur", "Azubi", "Buchhaltung", "Lager", "Kundendienst", "Aushilfe"];
  const plain = COLUMNS.filter((column) => !["satz", "rabatt", "summe"].includes(column.key));
  it.each([
    [1, COLUMNS, 3],
    [6, plain, 0],
    [10, COLUMNS, 3],
  ])("%i roles", (count, columns, locks) => {
    const roles: Role[] = NAMES.slice(0, count).map((name) => ({ id: name, name }));
    const { container } = render(<RoleMatrix roles={roles} columns={columns} rights={suggestRights(columns, roles)} noun="Aufträge" />);
    expect(container.querySelectorAll("tbody tr")).toHaveLength(count);
    expect(within(container).queryAllByRole("button", { name: /Geld und Kalkulation/ })).toHaveLength(locks);
    expect(container.textContent).toMatch(/Inhaberin ändert \d+ · liest \d+ · \d+ verborgen/);
  });
});
