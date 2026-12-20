// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Meta, Module, NavItem } from "../api";
import { OrgContext } from "../org";
import { ModuleBar } from "../screens/ModuleBar";
import { ModuleNavigation } from "./navigation";

Element.prototype.scrollIntoView = () => undefined;

const SCREENS = ["overview", "absences", "calendar", "balances", "settings_plan"] as const;

const leave: Module = {
  title: "Urlaub", description: "", version: "1.0.0", state: "ok", entities: {}, actions: {},
  screens: { ...Object.fromEntries(SCREENS.map((name) => [name, { kind: "custom", title: name, component: "Probe" }])), unlisted: { kind: "custom", title: "Archiv", component: "Probe" } } as Module["screens"],
};

const item = (screen: string, label: string, entry?: string): NavItem => ({ module: "leave", screen, label, ...(entry ? { entry } : {}) });

function metaWith(main: NavItem[], further: NavItem[] = []): Meta {
  return {
    organization: { slug: "probe", name: "Probe GmbH" },
    me: { id: "p1", name: "Paula Probe", email: "paula@probe.example", admin: false, positions: [], view_as: null },
    slot: { name: "a", role: "live", package: "abc" },
    navigation: [{ group: "Organisation", items: main }, ...(further.length ? [{ group: "Verwaltung", items: further }] : [])],
    modules: { leave },
  };
}

const THREE = metaWith([item("overview", "Übersicht"), item("absences", "Abwesenheiten"), item("calendar", "Kalender")]);
const FIVE = metaWith([item("overview", "Übersicht"), item("absences", "Abwesenheiten"), item("calendar", "Kalender"), item("balances", "Konten")], [item("settings_plan", "Regeln", "Urlaub verwalten")]);

function drawn(meta: Meta, phone: boolean, at = "absences") {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: phone, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  render(
    <MemoryRouter>
      <OrgContext.Provider value={{ root: "/app", api: {} as never, meta, report: () => {} }}>
        <ModuleBar module="leave" screen={at} own={false} />
        {!phone && <ModuleNavigation module="leave" screen={at} />}
      </OrgContext.Provider>
    </MemoryRouter>,
  );
}

const labels = (where: HTMLElement) => within(where).queryAllByRole("link").map((link) => link.textContent);

describe("a module's pages", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stand as tabs in the bar while there are at most three", () => {
    drawn(THREE, false);
    expect(labels(within(screen.getByRole("banner")).getByRole("navigation"))).toEqual(["Übersicht", "Abwesenheiten", "Kalender"]);
  });

  it("stand beside the page when there are more, a further entry's under its title, and not again as tabs", () => {
    drawn(FIVE, false);
    expect(within(screen.getByRole("banner")).queryByRole("navigation")).toBeNull();
    const beside = screen.getByRole("navigation", { name: "Seiten im Modul „Urlaub“" });
    expect(labels(beside)).toEqual(["Übersicht", "Abwesenheiten", "Kalender", "Konten", "Regeln"]);
    expect(within(beside).getByText("Urlaub verwalten")).toBeTruthy();
    expect(within(beside).getByRole("link", { name: "Abwesenheiten" }).getAttribute("aria-current")).toBe("page");
  });

  it.each([
    ["a main page", "absences", "Abwesenheiten"],
    ["a further entry's page", "settings_plan", "Regeln"],
    ["a page the navigation leaves out", "unlisted", "Archiv"],
  ])("heads %s beside the page with the page's own name, never the module's or the entry's", (_, at, heading) => {
    drawn(FIVE, false, at);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(heading);
  });

  it("heads a record with its list's name, which leads back to the list", () => {
    drawn(FIVE, false, "absences");
    expect(screen.getByRole("link", { name: "Abwesenheiten", current: false }).getAttribute("href")).toBe("/app/m/leave/absences");
  });

  it("heads the page with the module while its pages are tabs and the marked tab names it", () => {
    drawn(THREE, false, "calendar");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Urlaub");
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Kalender" }).getAttribute("aria-current")).toBe("page");
  });

  it("names a page that is none of the tabs in the heading", () => {
    drawn(THREE, false, "balances");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("balances");
  });

  it.each([
    ["three", THREE, ["Übersicht", "Abwesenheiten", "Kalender"]],
    ["five", FIVE, ["Übersicht", "Abwesenheiten", "Kalender", "Konten", "Regeln"]],
  ])("on a phone, all %s open from the bar's place menu", async (_, meta, expected) => {
    drawn(meta, true);
    await userEvent.click(screen.getByRole("button", { name: /Abwesenheiten/ }));
    expect(labels(screen.getByRole("dialog"))).toEqual(expected);
  });
});
