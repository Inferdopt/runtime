// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Api, DataRecord, Entity } from "../api";
import { OrgContext } from "../org";
import { ToastProvider } from "../ui/Toast";
import { ChildTable } from "./ChildTable";

const LINE: Entity = {
  label: { one: "Position", many: "Positionen" },
  parent: "offer",
  can: { read: true, create: true, write: true },
  fields: {
    kind: { type: "choice", label: "Art", options: [{ value: "goods", label: "Ware" }, { value: "service", label: "Leistung" }] },
    quantity: { type: "decimal", label: "Menge" },
    unit_price: { type: "money", label: "Einzelpreis" },
    amount: { type: "money", label: "Betrag", readonly: true, formula: "round(quantity * unit_price, 2)" },
    delivered_on: { type: "date", label: "Geliefert" },
    starts_on: { type: "date", label: "Von" },
    ends_on: { type: "date", label: "Bis" },
    period: { type: "text", label: "Zeitraum", readonly: true, dates: ["starts_on", "ends_on"] },
  },
  record_screen: null,
} as unknown as Entity;
const meta = { organization: { slug: "probe", name: "Probe GmbH" }, me: { id: "p1", name: "Paula", email: "p@probe.example" }, navigation: [], modules: {} };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-08T10:00:00") });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly told: ResizeObserverCallback) {}
      observe() {
        this.told([{ contentRect: { width: 1000, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const cell = (column: string) => document.getElementById(`new-offer_line-${column}`) as HTMLElement;
const settle = () => act(async () => vi.advanceTimersByTimeAsync(400));

function shown(api: Partial<Api>, columns: string[], items: DataRecord[] = []) {
  render(
    <OrgContext.Provider value={{ root: "/app", api: api as Api, meta: meta as never, report: () => {} }}>
      <ToastProvider>
        <ChildTable module="offers" child="offer_line" entity={LINE} parent="offer" parentId="o1" columns={columns} items={items} canWrite onChanged={() => {}} />
      </ToastProvider>
    </OrgContext.Provider>,
  );
}

function drawn(api: Partial<Api>, columns = ["quantity", "unit_price", "amount"]) {
  shown(api, columns);
  return act(async () => screen.getByText("Position hinzufügen").click());
}

const RENTED = { id: "l1", _title: "Ficus", _can: { update: true, delete: true }, quantity: 2, delivered_on: "2026-12-01", starts_on: "2026-12-15", ends_on: "2026-12-18", period: "15.–18.12., 4 Tage" } as unknown as DataRecord;
const day = (date: number) => act(async () => screen.getByRole("button", { name: `${date}. Dezember 2026` }).click());

// The price the runtime suggests (the article's) and the quantity typed give the amount at once, before saving.
it("works out the new line's amount from what is typed and what the runtime suggested", async () => {
  await drawn({ preview: vi.fn().mockResolvedValue({ unit_price: "36.00", amount: null }) });
  fireEvent.change(cell("quantity"), { target: { value: "3" } });
  await settle();
  expect(screen.getByText("108,00 €")).toBeTruthy();
});

// A line nobody typed into is not asked about; what the module refuses while it is typed is said only on saving.
it("asks nothing for an untouched line and stays quiet about a refused one", async () => {
  const preview = vi.fn().mockResolvedValue({ _refused: "Wähl einen Artikel oder trag eine Bezeichnung ein.", _refs: {} });
  await drawn({ preview });
  await settle();
  expect(preview).not.toHaveBeenCalled();
  fireEvent.change(cell("quantity"), { target: { value: "3" } });
  await settle();
  expect(preview).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Wähl einen Artikel/)).toBeNull();
});

// Picking moves on, Enter goes from cell to cell, in the last it adds the line and the next one is typed right away.
it("enters lines from the keyboard, one after another", async () => {
  const create = vi.fn().mockResolvedValue({});
  await drawn({ preview: vi.fn().mockResolvedValue({}), create }, ["kind", "quantity", "unit_price", "amount"]);
  await settle();
  expect(document.activeElement).toBe(cell("kind"));
  await act(async () => cell("kind").click());
  await act(async () => screen.getByRole("option", { name: /Ware/ }).click());
  await settle();
  expect(document.activeElement).toBe(cell("quantity"));
  // back on the picked cell, Enter goes on instead of opening the list again
  cell("kind").focus();
  fireEvent.keyDown(cell("kind"), { key: "Enter" });
  expect(document.activeElement).toBe(cell("quantity"));
  expect(screen.queryByRole("listbox")).toBeNull();
  fireEvent.change(cell("quantity"), { target: { value: "3" } });
  fireEvent.keyDown(cell("quantity"), { key: "Enter" });
  expect(document.activeElement).toBe(cell("unit_price"));
  fireEvent.change(cell("unit_price"), { target: { value: "10" } });
  await act(async () => fireEvent.keyDown(cell("unit_price"), { key: "Enter" }));
  await settle();
  expect(create).toHaveBeenCalledWith("offers", "offer_line", { kind: "goods", quantity: "3", unit_price: "10.00", offer: "o1" });
  expect(document.activeElement).toBe(cell("kind"));
  expect(cell("kind").textContent).toBe("Auswählen");
});

it("lets an untouched new line go with Esc", async () => {
  await drawn({ preview: vi.fn() });
  await settle();
  fireEvent.keyDown(cell("quantity"), { key: "Escape" });
  expect(cell("quantity")).toBeNull();
  expect(screen.getByText("Position hinzufügen")).toBeTruthy();
});

// A rental's days are one column: picked in one calendar, first day then last, and both are sent with the line.
it("picks a new line's span into its two days", async () => {
  const create = vi.fn().mockResolvedValue({});
  await drawn({ preview: vi.fn().mockResolvedValue({}), create }, ["quantity", "period"]);
  await act(async () => cell("period").click());
  await day(18);
  await day(15);
  expect(cell("period").textContent).toContain("15.–18.12.");
  fireEvent.change(cell("quantity"), { target: { value: "2" } });
  await act(async () => screen.getByRole("button", { name: "Hinzufügen" }).click());
  expect(create).toHaveBeenCalledWith("offers", "offer_line", { quantity: "2", starts_on: "2026-12-15", ends_on: "2026-12-18", offer: "o1" });
});

// A line's span shows the module's text; picked anew, both days are saved at once.
it("saves a span picked on a line as its two days", async () => {
  const update = vi.fn().mockResolvedValue({});
  shown({ update }, ["quantity", "period"], [RENTED]);
  await act(async () => screen.getByRole("button", { name: /15\.–18\.12\., 4 Tage/ }).click());
  await day(20);
  await day(17);
  expect(update).toHaveBeenCalledWith("offers", "offer_line", "l1", { starts_on: "2026-12-17", ends_on: "2026-12-20" });
});

// A day in a line is typed or picked from the month beside it; a picked day is saved at once.
it("picks a line's day from the month", async () => {
  const update = vi.fn().mockResolvedValue({});
  shown({ update }, ["quantity", "delivered_on"], [RENTED]);
  await act(async () => screen.getByRole("button", { name: "Geliefert ändern" }).click());
  await act(async () => screen.getByRole("button", { name: "Tag wählen" }).click());
  await day(3);
  expect(update).toHaveBeenCalledWith("offers", "offer_line", "l1", { delivered_on: "2026-12-03" });
});
