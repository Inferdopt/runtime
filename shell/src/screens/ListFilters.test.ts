import { describe, expect, it } from "vitest";
import type { Entity, ListScreen, Where } from "../api";
import { pillsOf } from "./ListFilters";

// A list held to one step by its screen's where (the workshop's „Geplante Termine“) offers no pills of that step: its
// other steps would only ever count 0.
const entity = {
  label: { one: "Termin", many: "Termine" },
  fields: {
    titel: { type: "text", label: "Titel" },
    status: { type: "choice", label: "Status", options: [{ value: "geplant" }, { value: "erledigt" }, { value: "ausgefallen" }] },
  },
} as unknown as Entity;
const state = { q: "", sort: "", page: 1, filters: {}, fixed: null };
const screen = (where?: Where): ListScreen => ({ kind: "list", entity: "termin", title: "Termine", columns: ["titel", "status"], search: [], filters: ["status"], sort: "titel", where });

describe("pillsOf", () => {
  it.each([
    [undefined, "status"],
    [{ status: "geplant" }, null],
    [{ status: { eq: "geplant" } }, null],
    [{ status: { in: ["geplant"] } }, null],
    [{ status: { in: ["geplant", "erledigt"] } }, "status"],
    [{ status: { ne: "ausgefallen" } }, "status"],
    [{ status: { null: false } }, "status"],
  ] as [Where | undefined, string | null][])("where %j gives pills of %s", (where, pills) => {
    expect(pillsOf(entity, screen(where), state, null)).toBe(pills);
  });
});
