// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DataRecord, Entity } from "../api";
import { RecordTable } from "../screens/ListScreen";
import { PageBar } from "./PageBar";
import { FootContext } from "./Sheet";
import { SimpleTable } from "./SimpleTable";

// jsdom lays nothing out and scrolls nothing into view
Element.prototype.scrollIntoView = () => undefined;

// jsdom has no media queries: a phone held in the hand, as the browser would say it.
function asPhone(narrow: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: narrow, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
}

const entity: Entity = {
  label: { one: "Angebot", many: "Angebote" },
  parent: null,
  titled_by: ["number"],
  can: { read: true, create: true },
  fields: {
    number: { type: "text", label: "Nummer" },
    customer: { type: "text", label: "Kunde" },
    status: { type: "choice", label: "Status", options: [{ value: "sent", label: "Gesendet" }] },
    total: { type: "money", label: "Summe" },
    urgent: { type: "bool", label: "Eilig" },
    signed: { type: "bool", label: "Unterschrieben" },
  },
};
const offer = { id: "o1", _title: "AN-7", number: "AN-7", customer: "Hotel Lindenhof", status: "sent", total: "1250.00", urgent: true, signed: false } as unknown as DataRecord;

describe("on a narrow frame", () => {
  beforeEach(() => asPhone(true));
  afterEach(() => vi.unstubAllGlobals());

  it("names the place in one button that opens the views from the bottom", async () => {
    const strip = document.createElement("div");
    render(
      <MemoryRouter>
        <FootContext.Provider value={strip}>
          <PageBar
            title="Angebote"
            label="Ansichten von Angebote"
            tabs={[
              { to: "/a", label: "Überblick", active: false },
              { to: "/b", label: "Nach Stand", active: true },
            ]}
            action={<button type="button">Angebot anlegen</button>}
          />
        </FootContext.Provider>
      </MemoryRouter>,
    );
    const place = screen.getByRole("button", { name: /Nach Stand/ });
    expect(place.textContent).toBe("AngeboteNach Stand");
    expect(screen.queryByRole("link", { name: "Überblick" })).toBeNull();
    expect(within(strip).getByRole("button", { name: "Angebot anlegen" })).toBeTruthy();
    await userEvent.click(place);
    const sheet = screen.getByRole("dialog", { name: "Ansichten von Angebote" });
    expect(within(sheet).getByRole("link", { name: "Nach Stand" }).getAttribute("aria-current")).toBe("page");
    await userEvent.click(within(sheet).getByRole("link", { name: "Überblick" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a record of a list as its title with its amount, the status first, a yes as its label", () => {
    render(
      <MemoryRouter>
        <RecordTable entity={entity} columns={["number", "customer", "status", "total", "urgent", "signed"]} items={[offer]} onOpen={() => "/o1"} />
      </MemoryRouter>,
    );
    const row = screen.getByRole("link");
    expect(row.getAttribute("href")).toBe("/o1");
    expect(row.textContent?.replace(/\s/g, " ")).toBe("AN-71.250,00 €Gesendet · Hotel Lindenhof · Eilig");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("writes a table's rows as their first value over the others beside their column's name", () => {
    render(<SimpleTable columns={[{ label: "Woche" }, { label: "Eingang" }, { label: "Stand" }]} rows={[{ key: "1", cells: ["KW 48", "5.000,00 €", "12.300,00 €"] }]} />);
    expect(screen.queryByRole("table")).toBeNull();
    const item = screen.getByRole("listitem");
    expect(within(item).getByText("KW 48")).toBeTruthy();
    expect(within(item).getByText("Eingang").nextSibling?.textContent).toBe("5.000,00 €");
  });
});

describe("on a wide frame", () => {
  beforeEach(() => asPhone(false));
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the views as tabs and the action in the bar", () => {
    render(
      <MemoryRouter>
        <PageBar title="Angebote" tabs={[{ to: "/a", label: "Überblick", active: true }]} action={<button type="button">Angebot anlegen</button>} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Überblick" }).getAttribute("aria-current")).toBe("page");
    expect(within(screen.getByRole("banner")).getByRole("button", { name: "Angebot anlegen" })).toBeTruthy();
  });
});
