// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { loadComponent, type ModuleComponent } from "../lib/customScreen";
import { OrgContext } from "../org";
import { usePerson, useRecordId } from "../sdk";
import { useHost } from "../sdk/host";
import { ModulePart } from "./ModulePart";

vi.mock("../lib/customScreen", () => ({ loadComponent: vi.fn() }));
const loaded = vi.mocked(loadComponent);

const meta = { organization: { slug: "probe", name: "Probe GmbH" }, me: { id: "p1", name: "Paula Probe", email: "paula@probe.example", admin: false, positions: ["Planung"], view_as: null }, slot: { name: "a", role: "live", package: "abc" }, navigation: [], modules: {} } as const;

function part(stamp?: string) {
  return (
    <MemoryRouter>
      <OrgContext.Provider value={{ root: "/app", api: {} as never, meta: meta as never, report: () => {} }}>
        <ModulePart module="dispatch" screen="board" component="WeekBoard" recordId="r7" stamp={stamp} />
      </OrgContext.Provider>
    </MemoryRouter>
  );
}

function opened(module: string, component: string) {
  return (
    <MemoryRouter>
      <OrgContext.Provider value={{ root: "/app", api: {} as never, meta: meta as never, report: () => {} }}>
        <ModulePart module={module} screen="start" component={component} />
      </OrgContext.Provider>
    </MemoryRouter>
  );
}

// the component of each module, loaded when the test says
function loading(...modules: string[]) {
  const arrive: Record<string, (Component: ModuleComponent) => void> = {};
  const done = Object.fromEntries(modules.map((module) => [module, new Promise<ModuleComponent>((resolve) => (arrive[module] = resolve))]));
  loaded.mockImplementation((_api, _meta, module) => done[module] ?? Promise.reject(new Error(module)));
  return (module: string, Component: ModuleComponent) => act(async () => arrive[module]?.(Component));
}

const Ovens = () => <p>{`Öfen unter ${useHost().module}`}</p>;
const DipPlan = () => <p>{`Tauchplan unter ${useHost().module}`}</p>;

function drawn() {
  return render(part());
}

function Shown({ recordId }: { recordId?: string }) {
  return <p>{`${usePerson().name} sieht ${recordId} (${useRecordId()})`}</p>;
}

describe("a module's own component in the shell", () => {
  it("is drawn inside the SDK's host with the record it was opened for", async () => {
    loaded.mockResolvedValue(Shown);
    drawn();
    expect(await screen.findByText("Paula Probe sieht r7 (r7)")).toBeTruthy();
    expect(loaded).toHaveBeenCalledWith(expect.anything(), meta, "dispatch", "WeekBoard");
  });

  it("draws a panel anew when its record changed outside it, so what it read is read again", async () => {
    let mounted = 0;
    function Counted() {
      useEffect(() => {
        mounted += 1;
      }, []);
      return <p>gezählt</p>;
    }
    loaded.mockResolvedValue(Counted);
    const shown = render(part("2026-12-07T10:00:00Z"));
    expect(await screen.findByText("gezählt")).toBeTruthy();
    shown.rerender(part("2026-12-07T10:00:00Z"));
    expect(mounted).toBe(1);
    shown.rerender(part("2026-12-07T10:05:00Z"));
    await waitFor(() => expect(mounted).toBe(2));
  });

  it("says calmly when it cannot be loaded and tries again", async () => {
    loaded.mockRejectedValueOnce(new Error("the bundle of dispatch has no component WeekBoard")).mockResolvedValue(Shown);
    drawn();
    expect(await screen.findByText("Diese Ansicht konnte nicht geladen werden.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Noch einmal versuchen" }));
    expect(await screen.findByText("Paula Probe sieht r7 (r7)")).toBeTruthy();
  });

  it("never draws the module before under the next one's address while that one's component loads", async () => {
    const arrives = loading("ovens", "dip_plan");
    const shown = render(opened("ovens", "OvenList"));
    await arrives("ovens", Ovens);
    expect(screen.getByText("Öfen unter ovens")).toBeTruthy();
    shown.rerender(opened("dip_plan", "DipPlan"));
    expect(screen.queryByText(/^Öfen/)).toBeNull();
    await arrives("dip_plan", DipPlan);
    expect(screen.getByText("Tauchplan unter dip_plan")).toBeTruthy();
  });

  it("drops the component of the module before when it arrives after the next one's", async () => {
    const arrives = loading("ovens", "dip_plan");
    const shown = render(opened("ovens", "OvenList"));
    shown.rerender(opened("dip_plan", "DipPlan"));
    await arrives("dip_plan", DipPlan);
    await arrives("ovens", Ovens);
    expect(screen.getByText("Tauchplan unter dip_plan")).toBeTruthy();
    expect(screen.queryByText(/^Öfen/)).toBeNull();
  });
});
