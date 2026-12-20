// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, type Api, type DataRecord, type Job, type RelatedGroup } from "../api";
import { OrgContext } from "../org";
import { useActionFlow } from "./actions";

const entity = (screen: string) => ({ label: { one: screen, many: screen }, parent: null, can: { read: true, create: true }, fields: {}, record_screen: screen });
const meta = {
  organization: { slug: "probe", name: "Probe GmbH" },
  me: { id: "p1", name: "Paula Probe", email: "paula@probe.example", admin: false, positions: [], view_as: null },
  slot: { name: "a", role: "live", package: "abc" },
  navigation: [],
  modules: {
    offers: { title: "Angebote", entities: { offer: entity("offer") }, screens: {}, actions: {
        accept: { label: "Annehmen", entity: "offer" },
        recount: { label: "Neu rechnen", entity: "offer" },
        send: { label: "Senden", entity: "offer", preview: "preview_send", params: { email: { type: "email", label: "An", required: true } } },
        bill: { label: "Rechnung erstellen", entity: "offer", preview: "preview_bill", params: { total: { type: "text", label: "Summe", readonly: true } } },
        month: { label: "Monat abrechnen", entity: "offer", preview: "preview_month", preview_with: ["month"], params: { month: { type: "int", label: "Monat" }, total: { type: "text", label: "Summe", readonly: true } } },
      },
    },
    orders: { title: "Aufträge", entities: { order: entity("order") }, screens: {}, actions: {} },
  },
};
const OFFER = { id: "o1", _title: "AN-1" } as DataRecord;
const SINCE = "2026-12-08T10:00:00.000Z";
const made = (created_at: string): RelatedGroup => ({ module: "orders", entity: "order", via: "offer", label: "Aufträge", total: 1, items: [{ id: "a1", _title: "AU-1", created_at } as DataRecord] });

function Offer({ onDone }: { onDone: () => void }) {
  const flow = useActionFlow("offers", onDone);
  const navigate = useNavigate();
  return (
    <>
      <button type="button" disabled={flow.busy === "recount"} onClick={() => flow.start("recount", OFFER)}>
        Neu rechnen
      </button>
      <button type="button" onClick={() => flow.start("accept", OFFER)}>
        Annehmen
      </button>
      <button type="button" onClick={() => flow.start("send", OFFER)}>
        Senden öffnen
      </button>
      <button type="button" onClick={() => flow.start("bill", OFFER)}>
        Rechnung öffnen
      </button>
      <button type="button" onClick={() => flow.start("month", OFFER)}>
        Monat öffnen
      </button>
      <button type="button" onClick={() => void navigate("/app/m/offers/offer/o2")}>
        Weiter
      </button>
      {flow.dialog}
    </>
  );
}

function drawn(api: Partial<Api>, onDone: () => void = () => {}) {
  return render(
    <MemoryRouter initialEntries={["/app/m/offers/offer/o1"]}>
      <OrgContext.Provider value={{ root: "/app", api: api as Api, meta: meta as never, report: () => {} }}>
        <Routes>
          <Route path="/app/m/offers/offer/:id" element={<Offer onDone={onDone} />} />
          <Route path="/app/m/orders/order/:id" element={<p>Auftrag offen</p>} />
        </Routes>
      </OrgContext.Provider>
    </MemoryRouter>,
  );
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// The order an accepted offer's listener makes comes a moment after the answer: the person goes along to it.
it("opens the record that the action's listeners make, once it is there", async () => {
  const related = vi.fn().mockResolvedValueOnce([made("2026-12-08T09:00:00.000Z")]).mockResolvedValue([made("2026-12-08T10:00:01.000Z")]);
  drawn({ runAction: vi.fn().mockResolvedValue({ record: OFFER, follows: SINCE }), related });
  await act(async () => screen.getByText("Annehmen").click());
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByText("Auftrag offen")).toBeTruthy();
  expect(related).toHaveBeenCalledWith("offers", "offer", "o1");
});

it("leaves the person where they went meanwhile", async () => {
  const related = vi.fn().mockResolvedValue([made("2026-12-08T10:00:01.000Z")]);
  drawn({ runAction: vi.fn().mockResolvedValue({ record: OFFER, follows: SINCE }), related });
  await act(async () => screen.getByText("Annehmen").click());
  await act(async () => screen.getByText("Weiter").click());
  await act(async () => vi.advanceTimersByTimeAsync(9000));
  expect(screen.queryByText("Auftrag offen")).toBeNull();
  expect(related).not.toHaveBeenCalled();
});

// Long work a button started runs for a while: the button stays busy until it ended, so a second click cannot start
// it again, and what the work changed is loaded then.
it("keeps the button busy while the work it started runs", async () => {
  const job = { id: "j1", module: "offers", label: "Neu rechnen", status: "queued" } as Job;
  const jobs = vi.fn().mockResolvedValueOnce([{ ...job, status: "running" }]).mockResolvedValue([{ ...job, status: "done" }]);
  const runAction = vi.fn().mockResolvedValue({ record: OFFER, message: "„Neu rechnen“ läuft.", job });
  const onDone = vi.fn();
  drawn({ runAction, jobs }, onDone);
  const button = screen.getByText("Neu rechnen") as HTMLButtonElement;
  await act(async () => button.click());
  await act(async () => vi.advanceTimersByTimeAsync(1500));
  expect([button.disabled, onDone.mock.calls.length]).toEqual([true, 1]);
  await act(async () => vi.advanceTimersByTimeAsync(1500));
  expect([button.disabled, onDone.mock.calls.length]).toEqual([false, 2]);
  expect(runAction).toHaveBeenCalledTimes(1);
});

// A preview the action's code refuses (nothing to send yet) leaves no form to fill and no PDF to wait for: only why.
it("shows only the reason when the preview is refused", async () => {
  drawn({ previewAction: vi.fn().mockRejectedValue(new ApiError(409, "not_available", "Füg zuerst eine Position hinzu.")) });
  await act(async () => screen.getByText("Senden öffnen").click());
  expect(screen.getByText("Füg zuerst eine Position hinzu.")).toBeTruthy();
  expect(screen.getByText("Schließen")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByText("Das PDF wird geladen …")).toBeNull();
  expect(screen.queryByRole("button", { name: "Senden" })).toBeNull();
});

// A preview that answers with the facts to check and no PDF: they show as plain values, and the action can run.
it("shows a value-only preview's facts as text and lets the action run", async () => {
  drawn({ previewAction: vi.fn().mockResolvedValue({ result: { total: "netto 100,00 € + MwSt. 19,00 € = brutto 119,00 €" } }) });
  await act(async () => screen.getByText("Rechnung öffnen").click());
  expect(screen.getByText("netto 100,00 € + MwSt. 19,00 € = brutto 119,00 €")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByText("Das PDF wird geladen …")).toBeNull();
  expect((screen.getByRole("button", { name: "Rechnung erstellen" }) as HTMLButtonElement).disabled).toBe(false);
});

// A preview whose action asks for no file may still bring the PDF to look at: it shows beside the facts.
it("shows the PDF a preview brings even when the action takes no file", async () => {
  drawn({ previewAction: vi.fn().mockResolvedValue({ result: { total: "brutto 119,00 €", file: { id: "f1", name: "Entwurf.pdf" } } }), link: vi.fn().mockReturnValue(new Promise(() => {})) });
  await act(async () => screen.getByText("Rechnung öffnen").click());
  expect(screen.getByText("brutto 119,00 €")).toBeTruthy();
  expect(screen.getByText("Das PDF wird geladen …")).toBeTruthy();
});

// What the preview reads is sent along, and a change asks it again: the facts follow the month picked.
it("asks the preview again with what was typed for the params it reads", async () => {
  const previewAction = vi.fn((_module: string, _action: string, _id: string | null, params: Record<string, unknown> = {}) => Promise.resolve({ result: { total: params.month ? `Monat ${String(params.month)}` : "fälliger Monat" } }));
  drawn({ previewAction });
  await act(async () => screen.getByText("Monat öffnen").click());
  expect(screen.getByText("fälliger Monat")).toBeTruthy();
  await act(async () => {
    const input = screen.getByRole("textbox");
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(input, "3");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(previewAction).toHaveBeenLastCalledWith("offers", "month", "o1", { month: 3 });
  expect(screen.getByText("Monat 3")).toBeTruthy();
});

// A month the preview refuses (it is billed already): the reason stands, the facts of the month before go, and the
// action waits for a month that can be checked.
it("hides the facts of an earlier answer while the preview refuses what was typed", async () => {
  const previewAction = vi.fn((_module: string, _action: string, _id: string | null, params: Record<string, unknown> = {}) =>
    params.month === 1 ? Promise.reject(new ApiError(409, "not_available", "Für Januar gibt es schon eine Rechnung.")) : Promise.resolve({ result: { total: "Februar, brutto 119,00 €" } }),
  );
  drawn({ previewAction });
  await act(async () => screen.getByText("Monat öffnen").click());
  expect(screen.getByText("Februar, brutto 119,00 €")).toBeTruthy();
  await act(async () => {
    const input = screen.getByRole("textbox");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "1");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByText("Für Januar gibt es schon eine Rechnung.")).toBeTruthy();
  expect(screen.queryByText("Februar, brutto 119,00 €")).toBeNull();
  expect(screen.getByRole("textbox")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Monat abrechnen" }) as HTMLButtonElement).disabled).toBe(true);
});

// The first month asked is refused (no open period without a month): the field stays, another month is checked.
it("keeps the fields a preview reads when its first answer is a refusal", async () => {
  const previewAction = vi.fn((_module: string, _action: string, _id: string | null, params: Record<string, unknown> = {}) =>
    params.month ? Promise.resolve({ result: { total: "März, brutto 119,00 €" } }) : Promise.reject(new ApiError(409, "not_available", "Wähl den Zeitraum im Feld „Monat“.")),
  );
  drawn({ previewAction });
  await act(async () => screen.getByText("Monat öffnen").click());
  expect(screen.getByText("Wähl den Zeitraum im Feld „Monat“.")).toBeTruthy();
  expect(screen.queryByText("Das PDF wird geladen …")).toBeNull();
  await act(async () => {
    const input = screen.getByRole("textbox");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "3");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // until the check of the new month is back, nothing is sent on facts of another month
  expect((screen.getByRole("button", { name: "Monat abrechnen" }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByText("März, brutto 119,00 €")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Monat abrechnen" }) as HTMLButtonElement).disabled).toBe(false);
});
