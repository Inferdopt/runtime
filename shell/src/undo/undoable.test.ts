import { describe, expect, it, vi } from "vitest";
import { ApiError, type Api, type DataRecord, type Meta, type TimelineEntry, type Value } from "../api";
import { createUndo } from "./stack";
import { undoable, withoutSteps } from "./undoable";

const meta = {
  modules: {
    visits: {
      entities: {
        visit: { label: { one: "Besuch" }, parent: null, fields: { subject: { type: "text" }, hours: { type: "decimal" }, price: { type: "money", readonly: true, formula: "hours * 80" } } },
        ticket: { label: { one: "Ticket" }, parent: null, fields: { number: { type: "text", readonly: true }, subject: { type: "text" } } },
        offer: { label: { one: "Angebot" }, parent: null, fields: { subject: { type: "text" } } },
        offer_line: { label: { one: "Position" }, parent: "offer", fields: { offer: { type: "ref" }, subject: { type: "text" } } },
      },
    },
  },
} as unknown as Meta;

const entry = (type: string) => ({ id: type, time: "2026-12-01T08:00:00Z", type, person: null, text: "" });

// A runtime of a few records in memory, with what it was asked.
function runtime(history: TimelineEntry[] = [entry("record.created")]) {
  const rows: Record<string, DataRecord> = {
    v1: { id: "v1", _title: "Wartung", owner: "p2", subject: "Wartung", hours: "2.5", price: "200.00" } as unknown as DataRecord,
    t1: { id: "t1", _title: "T-1", owner: "p2", number: "T-1", subject: "Leck" } as unknown as DataRecord,
    o1: { id: "o1", _title: "Dach", owner: "p2", subject: "Dach" } as unknown as DataRecord,
  };
  let serial = 0;
  const raw = {
    get: vi.fn(async (_module: string, _entity: string, id: string) => {
      const row = rows[id];
      if (!row) throw new ApiError(404, "not_found", "Das gibt es nicht mehr.");
      return { ...row };
    }),
    update: vi.fn(async (_module: string, _entity: string, id: string, values: Record<string, Value>) => {
      if (!rows[id]) throw new ApiError(404, "not_found", "Das gibt es nicht mehr.");
      rows[id] = { ...rows[id], ...values };
      return { ...rows[id] };
    }),
    create: vi.fn(async (_module: string, _entity: string, values: Record<string, Value>) => {
      const id = `neu-${++serial}`;
      rows[id] = { id, _title: String(values.subject ?? ""), owner: null, ...values } as unknown as DataRecord;
      return { ...rows[id] };
    }),
    remove: vi.fn(async (_module: string, _entity: string, id: string) => {
      delete rows[id];
    }),
    timeline: vi.fn(async () => history),
    runAction: vi.fn(async () => ({ message: "Erledigt." })),
    createSeries: vi.fn(async () => ({ items: [] })),
    addNote: vi.fn(async () => ({})),
  } as unknown as Api;
  const undo = createUndo();
  return { rows, raw, undo, api: undoable(raw, meta, undo) };
}

const older = { label: "älter", back: () => {} };

describe("the client that keeps steps to take back", () => {
  it.each([
    ["as the screen read it", true, 1],
    ["by reading it once when the screen did not", false, 1],
  ])("writes a change's former values back, knowing them %s", async (_how, read, reads) => {
    const { rows, raw, undo, api } = runtime();
    if (read) await api.get("visits", "visit", "v1");
    await api.update("visits", "visit", "v1", { hours: "4" });
    expect(raw.get).toHaveBeenCalledTimes(reads);
    expect(await undo.take()).toMatchObject({ step: { label: "Änderung an Besuch „Wartung“" }, problem: null });
    expect(rows.v1).toMatchObject({ hours: "2.5" });
  });

  it("deletes a new record again", async () => {
    const { rows, undo, api } = runtime();
    const made = await api.create("visits", "visit", { subject: "Aufmaß" });
    expect(await undo.take()).toMatchObject({ step: { label: "Besuch „Aufmaß“ angelegt" }, problem: null });
    expect(rows[made.id]).toBeUndefined();
  });

  it("makes a deleted record anew with its values and owner, not what is worked out", async () => {
    const { rows, raw, undo, api } = runtime([entry("record.created"), entry("record.updated")]);
    await api.remove("visits", "visit", "v1");
    expect(await undo.take()).toMatchObject({ step: { label: "Besuch „Wartung“ gelöscht" }, problem: null });
    expect(raw.create).toHaveBeenCalledWith("visits", "visit", { subject: "Wartung", hours: "2.5", owner: "p2" });
    expect(Object.values(rows).map((row) => row.subject)).toContain("Wartung");
  });

  it.each([
    ["its children went with it", "offer", "o1", [entry("record.created")]],
    ["it carries a number the module gave", "ticket", "t1", [entry("record.created")]],
    ["a note was written on it", "visit", "v1", [entry("record.created"), entry("note.added")]],
    ["a file was put on it", "visit", "v1", [entry("file.uploaded")]],
  ])("leaves a deletion final when %s, and nothing older to take back", async (_why, entity, id, history) => {
    const { undo, api } = runtime(history);
    undo.push(older);
    await api.remove("visits", entity, id);
    expect(undo.has()).toBe(false);
  });

  it("reaches a record made anew under its new id with an older step", async () => {
    const { rows, undo, api } = runtime();
    await api.update("visits", "visit", "v1", { hours: "4" });
    await api.remove("visits", "visit", "v1");
    await undo.take();
    expect(await undo.take()).toMatchObject({ problem: null });
    expect(Object.values(rows).find((row) => row.subject === "Wartung")).toMatchObject({ hours: "2.5" });
  });

  it.each([
    ["an action", (api: Api) => api.runAction("visits", "finish", "v1", {})],
    ["a series", (api: Api) => api.createSeries("visits", "visit", { subject: "Wartung" }, "day", "2026-12-31")],
    ["a note", (api: Api) => api.addNote([{ entity: "visits.visit", id: "v1" }], "Schlüssel beim Nachbarn")],
  ])("clears the steps after %s, which nothing takes back", async (_what, write) => {
    const { undo, api } = runtime();
    undo.push(older);
    await write(api);
    expect(undo.has()).toBe(false);
  });

  it("keeps the steps as they were when a write is refused", async () => {
    const { undo, api } = runtime();
    undo.push(older);
    await expect(api.update("visits", "visit", "gone", { hours: "1" })).rejects.toThrow("Das gibt es nicht mehr.");
    expect((await undo.take())?.step).toBe(older);
  });

  it("gives a module's own screen the client without the shell's steps", () => {
    const { raw, api } = runtime();
    expect(withoutSteps(api)).toBe(raw);
    expect(withoutSteps(raw)).toBe(raw);
  });
});
