// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Api, Job } from "../api";
import { FramedName, OrgContext } from "../org";
import { ModuleBar } from "./ModuleBar";

const meta = {
  organization: { slug: "probe", name: "Probe GmbH" },
  me: { id: "p1", name: "Paula Probe", email: "paula@probe.example", admin: false, positions: [], view_as: null },
  slot: { name: "a", role: "live", package: "abc" },
  navigation: [],
  modules: {
    radar: { title: "Radar", state: "ok", entities: {}, screens: {}, settings: true, actions: { search_now: { label: "Jetzt suchen" }, tidy: { label: "Aufräumen" } } },
  },
};
Element.prototype.scrollIntoView = () => undefined;
const job = { id: "j1", module: "radar", label: "Radar am Morgen", status: "running" } as Job;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// While the work „Jetzt suchen“ started runs, only that entry of the module's menu waits and refuses a second click;
// the menu itself, the other actions and the settings stay usable.
it("keeps only the started action busy while its work runs", async () => {
  const api = { runAction: vi.fn().mockResolvedValue({ record: null, job }), jobs: vi.fn().mockResolvedValue([job]) };
  render(
    <MemoryRouter>
      <OrgContext.Provider value={{ root: "/app", api: api as Partial<Api> as Api, meta: meta as never, report: () => {} }}>
        <ModuleBar module="radar" />
      </OrgContext.Provider>
    </MemoryRouter>,
  );
  const menu = () => screen.getByRole("button", { name: "Mehr" });
  const entry = (name: string) => screen.getByRole("menuitem", { name }) as HTMLButtonElement;
  await act(async () => menu().click());
  await act(async () => entry("Jetzt suchen").click());
  await act(async () => vi.advanceTimersByTimeAsync(1500));
  expect((menu() as HTMLButtonElement).disabled).toBe(false);
  await act(async () => menu().click());
  expect([entry("Jetzt suchen").disabled, entry("Aufräumen").disabled, entry("Einstellungen").disabled]).toEqual([true, false, false]);
  expect(api.runAction).toHaveBeenCalledTimes(1);
});

// The platform's frame names the app „Einsatzplanung“ above it: the bar shows only its pages, not the name again. Without
// the frame (the shell on its own) the name leads the tabs.
it.each([
  ["Einsatzplanung", null],
  [null, "Einsatzplanung"],
])("names the app beside its tabs only where no frame names it (frame %s)", (framed, heading) => {
  const plan = {
    ...meta,
    navigation: [{ group: null, items: [{ module: "plan", screen: "board", label: "Übersicht" }, { module: "plan", screen: "map", label: "Karte" }] }],
    modules: { plan: { title: "Einsatzplanung", state: "ok", entities: {}, screens: { board: { kind: "custom", title: "Übersicht" }, map: { kind: "custom", title: "Karte" } }, actions: {} } },
  };
  render(
    <MemoryRouter>
      <FramedName.Provider value={framed}>
        <OrgContext.Provider value={{ root: "/app", api: {} as Api, meta: plan as never, report: () => {} }}>
          <ModuleBar module="plan" screen="board" />
        </OrgContext.Provider>
      </FramedName.Provider>
    </MemoryRouter>,
  );
  expect(screen.queryByRole("heading")?.textContent ?? null).toBe(heading);
  expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(heading ? ["Einsatzplanung", "Übersicht", "Karte"] : ["Übersicht", "Karte"]);
});
