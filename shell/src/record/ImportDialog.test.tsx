// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type Entity, type ImportPreview } from "../api";
import { OrgContext } from "../org";
import { ImportDialog } from "./ImportDialog";

const SITE: Entity = {
  label: { one: "Baustelle", many: "Baustellen" },
  parent: null,
  can: { read: true, create: true },
  fields: {
    start: { type: "date", label: "Beginn" },
    budget: { type: "money", label: "Budget" },
    status: { type: "choice", label: "Stand", options: [{ value: "running", label: "Läuft" }] },
    customer: { type: "ref", label: "Kunde" },
  },
};

const PREVIEW: ImportPreview = {
  file: { id: "f1", name: "baustellen.xlsx" },
  rows: 2,
  checked: 2,
  key: [],
  columns: [
    { index: 0, header: "Beginn", samples: ["01.12.2026"], field: "start" },
    { index: 1, header: "Budget", samples: ["1.234,50 €"], field: "budget" },
    { index: 2, header: "Stand", samples: ["läuft"], field: "status" },
    { index: 3, header: "Kunde", samples: ["Müller GmbH"], field: "customer" },
    { index: 4, header: "Notiz", samples: ["x"], field: null },
  ],
  fields: [],
  counts: { created: 1, updated: 0, unchanged: 0, refused: 1 },
  lines: [
    { line: 2, outcome: "created", reason: null, field: null, cells: [], values: { start: "2026-12-01", budget: "1234.50", status: "running", customer: "Müller GmbH" } },
    { line: 3, outcome: "refused", reason: "„Beginn“: kein Datum.", field: "start", cells: [], values: {} },
  ],
};

const CHECKED: ImportPreview = {
  ...PREVIEW,
  kind: "pdf",
  counts: { created: 1, updated: 1, unchanged: 0, refused: 1 },
  key: ["start"],
  fields: [{ name: "start", label: "Beginn", type: "date", required: false }],
  lines: [
    { line: 2, outcome: "created", reason: null, field: null, cells: [], values: { start: "2026-12-01", budget: "1234.50", status: "running", customer: "Müller GmbH" }, spots: { budget: { page: 1, line: 14 } } },
    { line: 3, outcome: "updated", reason: null, field: null, cells: [], values: { start: "2026-12-02", budget: "900.00", status: "running", customer: "Müller GmbH" }, before: { budget: "800.00" } },
    { line: 4, outcome: "refused", reason: "„Beginn“: kein Datum.", field: "start", cells: ["31.11.2026", "880,00", "offen", "Müller GmbH", ""], values: {} },
  ],
};
const DONE = { id: "j1", kind: "import", status: "done", message: "1 neu, 1 geändert, 1 abgelehnt.", result: { undo: true }, progress: { done: 3, total: 3, text: null } };

function opened(api: Record<string, unknown>, more: { onChanged?: () => void } = {}) {
  render(
    <OrgContext.Provider value={{ root: "/app", api: api as never, meta: {} as never, report: () => {} }}>
      <ImportDialog module="sites" entityName="site" entity={SITE} onChanged={more.onChanged ?? (() => {})} onClose={() => {}} />
    </OrgContext.Provider>,
  );
  fireEvent.change(screen.getByLabelText("Datei auswählen"), { target: { files: [new File(["x"], "baustellen.pdf", { type: "application/pdf" })] } });
}

describe("„Prüfen, dann übernehmen“", () => {
  it("shows the first rows as the app will hold them and the columns it leaves out", async () => {
    opened({ upload: vi.fn().mockResolvedValue({ id: "f1" }), importPreview: vi.fn().mockResolvedValue(PREVIEW) });
    const row = (await screen.findAllByRole("row"))[1] as HTMLElement;
    expect(row.textContent).toContain("01.12.2026");
    expect(row.textContent).toMatch(/1\.234,50\s€/);
    expect(row.textContent).toContain("Läuft");
    expect(row.textContent).toContain("Müller GmbH");
    expect(screen.getByText("Nicht übernommen: Notiz")).toBeTruthy();
    expect(screen.getByRole("button", { name: "1 Zeile übernehmen" })).toBeTruthy();
  });

  it("says what happens at the top, a changed value with what it held, a PDF's value with its spot, an error with why", async () => {
    opened({ upload: vi.fn().mockResolvedValue({ id: "f1" }), importPreview: vi.fn().mockResolvedValue(CHECKED) });
    const counts = await screen.findByText((_, element) => element?.hasAttribute("data-counts") ?? false);
    expect(counts.textContent).toMatch(/1 neu·?\s*·?\s*1 geändert\s*·\s*1 mit Fehler/);
    const changed = document.querySelector('[data-outcome="updated"]') as HTMLElement;
    expect(within(changed).getByText((_, element) => element?.hasAttribute("data-before") ?? false).textContent).toMatch(/800,00/);
    expect(screen.getByText("S. 1, Z. 14")).toBeTruthy();
    expect(screen.getByText("„Beginn“: kein Datum.")).toBeTruthy();
    expect(screen.getByText("31.11.2026")).toBeTruthy();
  });

  it("writes with the one button and takes the whole import back", async () => {
    const onChanged = vi.fn();
    const api = { upload: vi.fn().mockResolvedValue({ id: "f1" }), importPreview: vi.fn().mockResolvedValue(CHECKED), importStart: vi.fn().mockResolvedValue(DONE), undoImport: vi.fn().mockResolvedValue({ removed: 1, restored: 1, message: "Rückgängig gemacht: 1 entfernt, 1 zurückgesetzt." }) };
    opened(api, { onChanged });
    fireEvent.click(await screen.findByRole("button", { name: "2 Zeilen übernehmen" }));
    expect(await screen.findByText("1 neu, 1 geändert, 1 abgelehnt.")).toBeTruthy();
    expect(onChanged).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Rückgängig" }));
    expect(await screen.findByText("Rückgängig gemacht: 1 entfernt, 1 zurückgesetzt.")).toBeTruthy();
    expect(api.undoImport).toHaveBeenCalledWith("j1");
    expect(onChanged).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Rückgängig" })).toBeNull();
  });

  it("takes a file dropped on the Unterlagen's field, names it while it is read and says in its place what went wrong", async () => {
    let fail: (error: Error) => void = () => {};
    const api = { upload: vi.fn().mockReturnValue(new Promise((_, reject) => (fail = reject))), importPreview: vi.fn() };
    render(
      <OrgContext.Provider value={{ root: "/app", api: api as never, meta: {} as never, report: () => {} }}>
        <ImportDialog module="sites" entityName="site" entity={SITE} onChanged={() => {}} onClose={() => {}} />
      </OrgContext.Provider>,
    );
    const field = screen.getByRole("button", { name: /Datei hierher ziehen\s*Landet in Baustellen/ });
    fireEvent.drop(field, { dataTransfer: { files: [new File(["x"], "baustellen.xlsx")] } });
    expect((await screen.findByText("baustellen.xlsx")).parentElement!.textContent).toContain("wird gelesen");
    fail(new ApiError(422, "empty", "Die Datei ist leer."));
    expect((await screen.findByRole("alert")).textContent).toBe("Die Datei ist leer.");
    expect(api.upload).toHaveBeenCalledWith(expect.objectContaining({ name: "baustellen.xlsx" }), [], "me");
  });
});
