// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { RoleView } from "../role-view/RoleView";
import { DataTable } from "./DataTable";
import { COLUMNS, ME, orders, RIGHTS, ROLES, SUGGESTED } from "./example";
import { isSensitive, mainColumns, suggestRights } from "./roles";
import type { Row, TableRights } from "./types";

// The interaction checks of ui-tabelle (tests/run.cjs) that need no real browser: keys, editing, pasting and copying a
// range, undo, sorting, filtering, the status switch, adding and deleting rows, rights per role, the role matrix
// steering the table, the ghost and 5.000 rows drawn windowed. Widening a column, the real clipboard, Safari and the
// pinned column at 390 px stay with the browser run.

// jsdom lays nothing out: the table's scroller is given a room, so the rows in view are all 33
const sizes = { clientHeight: 2000, clientWidth: 1400 };
const kept = Object.keys(sizes).map((key) => [key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)] as const);
beforeAll(() => {
  for (const [key, value] of Object.entries(sizes)) Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => value });
});
afterAll(() => {
  for (const [key, descriptor] of kept) if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor);
});

const at = (label: string) => COLUMNS.findIndex((column) => column.label === label);
const COL = { Status: at("Status"), Leistung: at("Leistung"), Stunden: at("Stunden"), Stundensatz: at("Stundensatz"), Summe: at("Summe") };

// the table as an app holds it: rows in state, every change written back
function Orders({ rights = RIGHTS.inhaberin, count = 32, ghost = false }: { rights?: TableRights; count?: number; ghost?: boolean }) {
  const [rows, setRows] = useState<Row[]>(() => orders(count));
  return (
    <DataTable
      title="Aufträge"
      noun={["Auftrag", "Aufträge"]}
      columns={COLUMNS}
      rows={rows}
      rights={rights}
      ghost={ghost}
      onChange={(id, field, value) => setRows((old) => old.map((row) => (row.id === id ? { ...row, [field]: value } : row)))}
      onCreate={(values) => setRows((old) => [...old, { id: `neu-${old.length}`, created_by: rights?.me, ...values }])}
      onDelete={(ids) => setRows((old) => old.filter((row) => !ids.includes(String(row.id))))}
      onOpen={() => undefined}
    />
  );
}

const grid = () => screen.getByRole("grid");
const cell = (r: number, c: number) => grid().querySelector(`[role="gridcell"][data-r="${r}"][data-c="${c}"]`) as HTMLElement;
const text = (r: number, c: number) => cell(r, c).textContent ?? "";
const sink = () => screen.getByRole("region", { name: "Aufträge" }).querySelector("textarea") as HTMLTextAreaElement;
const active = () => sink().getAttribute("aria-label") ?? "";
const statement = () => document.querySelector("[data-statement]")?.textContent ?? "";
const lines = () => Number(grid().getAttribute("aria-rowcount")) - 1;
const selected = () => grid().querySelectorAll('[role="gridcell"][aria-selected="true"]').length;
const paste = (data: string) => fireEvent.paste(sink(), { clipboardData: { getData: () => data } });

function setup(ui = <Orders />) {
  const user = userEvent.setup();
  render(ui);
  return user;
}

describe("DataTable", () => {
  it("chooses with a click, moves with the arrows and Tab, and stretches a range with Shift", async () => {
    const user = setup();
    await user.click(cell(0, COL.Status));
    expect(active()).toMatch(/^Status, Zeile 1/);
    await user.keyboard("{ArrowDown}{ArrowRight}");
    expect(active()).toMatch(/^Leistung, Zeile 2/);
    await user.keyboard("{Tab}");
    expect(active()).toMatch(/^Team, Zeile 2/);
    await user.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
    expect(selected()).toBe(3);
  });

  it("edits by typing, saves with Enter and moves down, drops with Escape", async () => {
    const user = setup();
    const hours = COL.Stunden;
    await user.click(cell(0, hours));
    await user.keyboard("7{Enter}");
    expect(text(0, hours)).toBe("7 Std.");
    expect(active()).toMatch(/^Stunden, Zeile 2/);
    const before = text(1, hours);
    await user.keyboard("99{Escape}");
    expect(text(1, hours)).toBe(before);
    expect(text(0, COL.Summe)).toMatch(/€$/);
  });

  it("keeps a formula and a wrong value from being written", async () => {
    const user = setup();
    await user.click(cell(0, COL.Summe));
    await user.keyboard("5");
    expect(statement()).toMatch(/berechnet/);
    await user.click(cell(2, COL.Stunden));
    await user.keyboard("{Enter}{Control>}a{/Control}abc{Enter}");
    expect(grid().querySelector("input[aria-invalid]")).not.toBeNull();
  });

  it("picks a status by typing its first letters", async () => {
    const user = setup();
    await user.click(cell(3, COL.Status));
    await user.keyboard("erl");
    await user.keyboard("{Enter}");
    expect(text(3, COL.Status)).toBe("Erledigt");
  });

  it("pastes a block as Excel copies it, chooses it, copies it back as tab-separated text and undoes it", async () => {
    const user = setup();
    const [hours, rate] = [COL.Stunden, COL.Stundensatz];
    const before = [text(4, hours), text(6, rate)];
    await user.click(cell(4, hours));
    paste("4\t70\r\n5,5\t72\r\n6\t1.234,50 €\r\n");
    expect([text(4, hours), text(5, hours), text(6, hours), text(4, rate), text(6, rate)]).toEqual(["4 Std.", "5,5 Std.", "6 Std.", "70,00 €", "1.234,50 €"]);
    expect(selected()).toBe(6);
    const setData = vi.fn();
    fireEvent.copy(sink(), { clipboardData: { setData } });
    expect(setData).toHaveBeenCalledWith("text/plain", "4 Std.\t70,00 €\n5,5 Std.\t72,00 €\n6 Std.\t1.234,50 €");
    await user.keyboard("{Meta>}z{/Meta}");
    expect([text(4, hours), text(6, rate)]).toEqual(before);
  });

  it("undoes a typed value", async () => {
    const user = setup();
    const before = text(8, COL.Stunden);
    await user.click(cell(8, COL.Stunden));
    await user.keyboard("12{Enter}{Meta>}z{/Meta}");
    expect(text(8, COL.Stunden)).toBe(before);
  });

  it("averages a rate and sums an amount in the footer", () => {
    setup();
    const foot = screen.getAllByRole("row").at(-1) as HTMLElement;
    const cells = foot.children;
    expect(cells[COL.Stundensatz + 1]?.textContent).toMatch(/^Ø /);
    expect(cells[COL.Stunden + 1]?.textContent).toMatch(/Std\.$/);
  });

  it("sorts and filters from a column's header", async () => {
    const user = setup();
    const heads = screen.getAllByRole("columnheader");
    await user.click(heads[COL.Summe]?.querySelector("button[aria-haspopup]") as HTMLElement);
    await user.click(within(screen.getByRole("dialog")).getByText("Absteigend"));
    const sums = [0, 1, 2, 3, 4].map((r) => Number(text(r, COL.Summe).replace(/[^\d,]/g, "").replace(",", ".")));
    expect(sums.every((value, index) => index === 0 || value <= (sums[index - 1] as number))).toBe(true);
    expect(heads[COL.Summe]?.getAttribute("aria-sort")).toBe("descending");

    await user.click(heads[COL.Status]?.querySelector("button[aria-haspopup]") as HTMLElement);
    await user.click(within(screen.getByRole("dialog")).getByRole("checkbox", { name: "Erledigt" }));
    await user.keyboard("{Escape}");
    expect(statement()).toMatch(/^\d+ von 32 · /);
    await user.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(statement()).toMatch(/^32 Aufträge/);
  });

  it("filters by one step of the status switch and counts each step", async () => {
    const user = setup();
    const track = screen.getByRole("group", { name: "Status" });
    const done = within(track).getByRole("button", { name: /^Erledigt/ });
    const count = done.textContent?.replace(/\D/g, "");
    await user.click(done);
    expect(statement()).toMatch(new RegExp(`^${count} von 32`));
    await user.click(within(track).getByRole("button", { name: /^Alle/ }));
    expect(statement()).toMatch(/^32 Aufträge/);
  });

  it("shows no status switch over rows of one step, whose other steps would count 0", () => {
    const step = orders(1)[0]?.status;
    render(<DataTable title="Aufträge" noun={["Auftrag", "Aufträge"]} columns={COLUMNS} rows={orders(32).map((row) => ({ ...row, status: step }))} />);
    expect(screen.queryByRole("group", { name: "Status" })).toBeNull();
    expect(lines()).toBe(32);
  });

  it("adds a row from the empty last one, deletes rows picked at their numbers, and undoes both", async () => {
    const user = setup();
    await user.click(cell(32, 0));
    await user.keyboard("Zählerwechsel{Enter}");
    expect(lines()).toBe(34);
    expect(text(32, 0)).toBe("Zählerwechsel");
    await user.click(grid().querySelector('[data-gutter][data-r="1"]') as HTMLElement);
    await user.keyboard("{Shift>}");
    await user.click(grid().querySelector('[data-gutter][data-r="2"]') as HTMLElement);
    await user.keyboard("{/Shift}");
    await user.click(screen.getByRole("button", { name: "Löschen" }));
    expect(statement()).toMatch(/2 Aufträge gelöscht/);
    expect(lines()).toBe(32);
    await user.click(cell(0, COL.Leistung));
    await user.keyboard("{Meta>}z{/Meta}");
    expect(lines()).toBe(34);
    await user.keyboard("{Meta>}z{/Meta}");
    expect(lines()).toBe(33);
  });

  it("shows a role only what it may: no prices, no new row, its read-only fields not to change", async () => {
    const user = setup(<Orders rights={RIGHTS.monteur} />);
    const heads = screen.getAllByRole("columnheader").map((head) => head.querySelector("[data-label]")?.textContent);
    expect(heads).not.toContain("Stundensatz");
    expect(heads).not.toContain("Summe");
    expect(grid().querySelector("[data-new]")).toBeNull();
    await user.click(cell(0, 0));
    await user.keyboard("x");
    expect(statement()).toMatch(/nur lesbar/);
    expect(cell(1, 0).getAttribute("aria-readonly")).toBe("true");
    expect(cell(1, heads.indexOf("Stunden")).getAttribute("aria-readonly")).toBeNull();
    expect(within(screen.getAllByRole("columnheader")[0] as HTMLElement).getByRole("button", { name: /nicht ändern/ })).toBeTruthy();
  });

  it("lets a role change only its own rows when its rights say so", () => {
    setup(<Orders rights={RIGHTS.vertrieb} />);
    const own = Array.from({ length: 20 }, (_, r) => cell(r, 0).getAttribute("aria-readonly") === null);
    expect(own).toContain(true);
    expect(own).toContain(false);
  });

  it("draws a ghost of the same shape before its data and fades it out over the real table", () => {
    const { rerender } = render(<DataTable title="Aufträge" columns={COLUMNS} rows={undefined} />);
    const region = screen.getByRole("region", { name: "Aufträge" });
    expect(region.getAttribute("data-ghost")).toBe("true");
    expect(region.querySelectorAll('[role="gridcell"]')).toHaveLength(0);
    rerender(<DataTable title="Aufträge" columns={COLUMNS} rows={orders(5)} />);
    expect(region.querySelector('[data-table-ghost="out"]')).not.toBeNull();
    expect(region.querySelectorAll('[role="gridcell"]').length).toBeGreaterThan(0);
  });

  it("draws only the rows in view of 5.000", () => {
    setup(<Orders count={5000} />);
    expect(grid().querySelectorAll('[role="row"][aria-rowindex]').length).toBeLessThan(80);
    expect(statement()).toBe("5.000 Aufträge");
  });
});

// the matrix above, the table below as the chosen role sees it, both from the same rights
function Roles({ initial = SUGGESTED }: { initial?: Record<string, TableRights> }) {
  const [rights, setRights] = useState(initial);
  return <RoleView title="Aufträge" noun={["Auftrag", "Aufträge"]} roles={ROLES} columns={COLUMNS} rows={orders(12)} rights={rights} onRightsChange={(id, next) => setRights((old) => ({ ...old, [id]: next }))} onChange={() => undefined} />;
}

const matrix = () => screen.getByRole("region", { name: "Wer darf was" });
const tableHeads = () => screen.getAllByRole("columnheader").map((head) => head.querySelector("[data-label]")?.textContent).filter(Boolean);

describe("RoleView and RoleMatrix", () => {
  it("shows the chosen role's table, and a press on a role switches it", async () => {
    const user = userEvent.setup();
    render(<Roles />);
    expect(screen.getByRole("region", { name: "Aufträge als Inhaberin" })).toBeTruthy();
    await user.click(within(matrix()).getByRole("button", { name: /^Monteur$/ }));
    expect(screen.getByRole("region", { name: "Aufträge als Monteur" })).toBeTruthy();
    expect(tableHeads()).not.toContain("Stundensatz");
  });

  it("steps a right with a click, the table follows, and what was a proposal turns into a decision", async () => {
    const user = userEvent.setup();
    render(<Roles />);
    const mark = () => within(matrix()).getByRole("button", { name: /^Inhaberin · Rabatt: / });
    expect(mark().className).toContain("bg-(--ui-info-soft)");
    expect(mark().className).not.toContain("text-(--ui-ramp-4)");
    await user.click(mark());
    expect(mark().getAttribute("aria-label")).toBe("Inhaberin · Rabatt: Lesen");
    expect(mark().className).not.toContain("bg-(--ui-info-soft)");
    const discount = tableHeads().indexOf("Rabatt");
    expect(document.querySelector(`[role="gridcell"][data-r="0"][data-c="${discount}"]`)?.getAttribute("aria-readonly")).toBe("true");
    await user.click(mark());
    expect(tableHeads()).not.toContain("Rabatt");
  });

  it("says a role's rules for whole entries as marks that switch", async () => {
    const user = userEvent.setup();
    render(<Roles />);
    await user.click(within(matrix()).getByRole("button", { name: "Monteur · Anlegen: nein" }));
    expect(within(matrix()).getByRole("button", { name: "Monteur · Anlegen: ja" })).toBeTruthy();
  });

  it("shows no matrix for one role", () => {
    render(<RoleView title="Aufträge" roles={[ROLES[0] as (typeof ROLES)[number]]} columns={COLUMNS} rows={orders(3)} rights={SUGGESTED} />);
    expect(screen.queryByRole("region", { name: "Wer darf was" })).toBeNull();
    expect(screen.getByRole("region", { name: "Aufträge" })).toBeTruthy();
  });

  it("draws both as ghosts while the rights are not there", () => {
    render(<RoleView title="Aufträge" roles={ROLES} columns={COLUMNS} rows={orders(3)} rights={undefined} />);
    expect(screen.getByRole("region", { name: "Aufträge" }).getAttribute("data-ghost")).toBe("true");
    expect(matrix().getAttribute("data-ghost")).toBe("true");
  });
});

describe("suggestRights", () => {
  const rights = suggestRights(COLUMNS, ROLES);
  const access = (role: string, key: string) => rights[role]?.columns?.[key];

  it.each([
    ["money and calculation: the lead changes, the office reads, the field does not see", "satz", ["edit", "read", "hidden"]],
    ["a formula over a rate is calculation too", "summe", ["read", "read", "hidden"]],
    ["contacts: all read, the office changes", "email", ["read", "edit", "read"]],
    ["who made an entry: all read", "created_by", ["read", "read", "read"]],
    ["the work itself: all change", "stunden", ["edit", "edit", "edit"]],
  ])("%s", (_, key, expected) => {
    expect(ROLES.map((role) => access(role.id, key))).toEqual(expected);
  });

  it("marks everything as a proposal, and only the lead deletes", () => {
    expect(rights.inhaberin?.suggested).toContain("satz");
    expect(ROLES.map((role) => rights[role.id]?.delete)).toEqual([true, false, false]);
    expect(ROLES.map((role) => rights[role.id]?.create)).toEqual([true, true, false]);
  });

  it("finds the sensitive fields and about six main ones", () => {
    expect(COLUMNS.filter((column) => isSensitive(column, COLUMNS)).map((column) => column.key)).toEqual(["satz", "rabatt", "summe"]);
    expect([...mainColumns(COLUMNS)]).toEqual(["auftrag", "satz", "rabatt", "summe", "status", "team"]);
  });

  it("keeps the person looking when the example adds it", () => {
    expect(SUGGESTED.monteur?.me).toBe(ME.monteur);
  });
});

// a note in the footer goes after a while; act keeps React's updates of the timer inside the test
// The run of 13 December: a table of months worked out in a page's code showed its last month six times.
it("shows rows that come without an id each as its own", () => {
  const months = [{ monat: "Juli", saldo: 120 }, { monat: "August", saldo: -40 }, { monat: "September", saldo: 75 }];
  render(<DataTable title="Monate" rows={months} columns={[{ key: "monat", label: "Monat" }, { key: "saldo", label: "Saldo", type: "money" }]} />);

  expect([0, 1, 2].map((r) => text(r, 0))).toEqual(["Juli", "August", "September"]);
});

it("lets a note go after a while", () => {
  vi.useFakeTimers();
  render(<Orders />);
  act(() => {
    fireEvent.mouseDown(cell(0, COL.Summe), { button: 0 });
  });
  fireEvent.keyDown(sink(), { key: "5" });
  expect(statement()).toMatch(/berechnet/);
  act(() => vi.advanceTimersByTime(3300));
  expect(statement()).toMatch(/^32 Aufträge/);
  vi.useRealTimers();
});
