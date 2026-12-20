// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COLUMNS, ROLES, SUGGESTED } from "../table/example";
import type { Role, TableColumn, TableRights } from "../table/types";
import { focusOf, restOf } from "./focus";
import { RoleMatrix } from "./RoleMatrix";

// „Wer darf was“ shows only the decisions that matter: the rule which fields and rules stand open, the one line for the
// rest, the table on a desk and one role at a time on a phone.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// jsdom has no media queries: a phone, as the browser would say it
const asPhone = () => vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("width <"), media: query, addEventListener: () => {}, removeEventListener: () => {} }));

// the orders' fields without money, calculation and contacts: nothing sensitive
const PLAIN = COLUMNS.filter((column) => !["satz", "rabatt", "summe", "email", "telefon"].includes(column.key));
const MONEY: TableColumn[] = ["satz", "rabatt", "summe"].map((key) => COLUMNS.find((column) => column.key === key) as TableColumn);
const each = (rights: TableRights): Record<string, TableRights> => Object.fromEntries(ROLES.map((role) => [role.id, rights]));
const monteur = (rights: TableRights) => ({ ...each({}), monteur: rights });
// the field crew sees none of the plain fields but „Angelegt von“
const BLIND = monteur({ columns: Object.fromEntries(PLAIN.filter((column) => column.key !== "created_by").map((column) => [column.key, "hidden"])) });

describe("focusOf: which decisions stand open", () => {
  it.each<[string, TableColumn[], Record<string, TableRights>, string[], string[], string[]?]>([
    ["the proposal: money and contacts differ, so do adding and deleting", COLUMNS, SUGGESTED, ["satz", "rabatt", "summe", "email", "telefon"], ["create", "delete"]],
    ["all the same: only the sensitive fields stay", COLUMNS, {}, ["satz", "rabatt", "summe", "email", "telefon"], []],
    ["all the same and nothing sensitive: nothing", PLAIN, {}, [], []],
    ["one plain field differs", PLAIN, monteur({ columns: { team: "read" } }), ["team"], []],
    ["one role changes only its own entries", PLAIN, monteur({ rows: "own" }), [], ["rows"]],
    ["many differ: five at most, in the table's order", PLAIN, BLIND, ["auftrag", "kunde", "status", "leistung", "team"], []],
    ["differing fields go before sensitive ones that agree", [...MONEY, ...PLAIN], BLIND, ["auftrag", "kunde", "status", "leistung", "team"], []],
    ["a touched field stays open after the roles agree on it", PLAIN, {}, ["status"], ["delete"], ["status", "delete"]],
  ])("%s", (_, columns, rights, fields, rules, touched = []) => {
    expect(focusOf(columns, ROLES, rights, new Set(touched))).toEqual({ fields, rules });
  });
});

describe("restOf: one line for all that is the same", () => {
  it.each<[string, TableColumn[], Record<string, TableRights>, string]>([
    ["the proposal", COLUMNS, SUGGESTED, "Alle anderen Felder: alle ändern · Angelegt von: alle lesen"],
    ["nothing differs at all", PLAIN, {}, "Alle sehen und ändern alles."],
    ["nothing differs, nobody adds", PLAIN, each({ create: false }), "Alle Felder: alle ändern · niemand legt neue an"],
    ["more differ than fit", PLAIN, BLIND, "4 weitere Felder je nach Rolle · Angelegt von: alle ändern"],
  ])("%s", (_, columns, rights, line) => {
    const focus = focusOf(columns, ROLES, rights);
    expect(restOf(columns, ROLES, rights, focus, "Aufträge", !focus.fields.length && !focus.rules.length)).toBe(line);
  });
});

function Roles({ columns = COLUMNS, initial = SUGGESTED, roles = ROLES }: { columns?: TableColumn[]; initial?: Record<string, TableRights>; roles?: Role[] }) {
  const [rights, setRights] = useState(initial);
  const [selected, setSelected] = useState(roles[0]?.id);
  return <RoleMatrix roles={roles} columns={columns} rights={rights} noun="Aufträge" selected={selected} onSelect={setSelected} onChange={(id, next) => setRights((old) => ({ ...old, [id]: next }))} />;
}

const region = () => screen.getByRole("region", { name: "Wer darf was" });
const heads = () => within(region()).queryAllByRole("columnheader").map((head) => head.textContent);
const rest = () => within(region()).getByRole("button", { expanded: false });

describe("RoleMatrix with hard data draws without an error", () => {
  it.each<[string, boolean, Role[], Record<string, TableRights> | undefined, string]>([
    ["no roles on a phone", true, [], SUGGESTED, "Noch keine Rollen."],
    ["no roles on a desk", false, [], SUGGESTED, "Noch keine Rollen."],
    ["no roles on a phone while the rights come", true, [], undefined, "Wer darf was"],
    ["all three rules in one sentence on a phone", true, ROLES, monteur({ rows: "own", create: false, delete: false }), "Ändert nur eigene Aufträge, legt keine an und löscht keine."],
  ])("%s", (_, phone, roles, rights, text) => {
    if (phone) asPhone();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<RoleMatrix roles={roles} columns={COLUMNS} rights={rights} noun="Aufträge" selected="monteur" />);
    expect(errors).not.toHaveBeenCalled();
    expect(region().textContent).toContain(text);
  });
});

describe("RoleMatrix on a desk", () => {
  it("shows only what differs or is sensitive, and the line under it opens everything", async () => {
    const user = userEvent.setup();
    render(<Roles />);
    expect(heads()).toEqual(["Rolle", "Stundensatz", "Rabatt", "Summe", "E-Mail", "Telefon", "Anlegen", "Löschen"]);
    expect(rest().textContent).toBe("Alle anderen Felder: alle ändern · Angelegt von: alle lesen");
    expect(rest().className).toContain("bg-(--ui-info-soft)");
    await user.click(rest());
    expect(heads()).toEqual(expect.arrayContaining(["Auftrag", "Angelegt von", "Aufträge"]));
    await user.click(within(region()).getByRole("button", { name: "Weniger zeigen" }));
    expect(heads()).not.toContain("Auftrag");
  });

  it("keeps a column open when a change makes the roles agree on it", async () => {
    const user = userEvent.setup();
    render(<Roles columns={PLAIN} initial={monteur({ columns: { team: "read" } })} />);
    const team = () => within(region()).getByRole("button", { name: /^Monteur · Team: / });
    await user.click(team());
    await user.click(team());
    expect(team().getAttribute("aria-label")).toBe("Monteur · Team: Bearbeiten");
    expect(heads()).toContain("Team");
  });

  it("says one sentence and draws no table when nothing differs", async () => {
    const user = userEvent.setup();
    render(<Roles columns={PLAIN} initial={{}} />);
    expect(within(region()).queryByRole("table")).toBeNull();
    expect(region().textContent).toBe("Wer darf wasAlle sehen und ändern alles.");
    await user.click(rest());
    expect(heads()).toContain("Auftrag");
  });
});

describe("RoleMatrix on a phone", () => {
  const marks = (field: string) => within(region()).getByRole("radiogroup", { name: new RegExp(`· ${field}$`) });
  const held = (field: string) => within(marks(field)).getByRole("radio", { checked: true }).getAttribute("aria-label");

  it("shows one role at a time, picked above, with its differing rules as a sentence", async () => {
    asPhone();
    const user = userEvent.setup();
    render(<Roles />);
    expect(within(region()).queryByRole("table")).toBeNull();
    expect(held("Stundensatz")).toBe("Bearbeiten");
    await user.click(within(region()).getByRole("radio", { name: "Monteur" }));
    expect(held("Stundensatz")).toBe("Verborgen");
    expect(region().textContent).toContain("Legt keine an und löscht keine.");
  });

  it("sets a right with one press, and what was a proposal loses its patch", async () => {
    asPhone();
    const user = userEvent.setup();
    render(<Roles />);
    expect(marks("Rabatt").className).toContain("bg-(--ui-info-soft)");
    await user.click(within(marks("Rabatt")).getByRole("radio", { name: "Lesen" }));
    expect(held("Rabatt")).toBe("Lesen");
    expect(marks("Rabatt").className).not.toContain("bg-(--ui-info-soft)");
  });

  it("never lets anyone type a worked-out field", () => {
    asPhone();
    render(<Roles />);
    expect((within(marks("Summe")).getByRole("radio", { name: "Bearbeiten" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("picks roles from tabs when there are more than four", () => {
    asPhone();
    const roles = ["Inhaberin", "Büro", "Vertrieb", "Meister", "Monteur"].map((name) => ({ id: name, name }));
    render(<Roles roles={roles} initial={{}} />);
    expect(within(region()).getAllByRole("tab")).toHaveLength(5);
  });
});

it("draws a ghost with no role picked while the rights are not there", () => {
  asPhone();
  render(<RoleMatrix roles={ROLES} columns={COLUMNS} rights={undefined} />);
  expect(region().getAttribute("data-ghost")).toBe("true");
  expect(within(region()).queryByRole("radio", { checked: true })).toBeNull();
});
