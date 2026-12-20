import { describe, expect, it } from "vitest";
import type { DataRecord, Meta } from "./api";
import { openedAt } from "./org";

const org = {
  root: "/o",
  meta: {
    modules: {
      fleet: {
        entities: {
          vehicle: { parent: null, record_screen: "vehicle" },
          service: { parent: "vehicle", record_screen: null },
          check: { parent: "vehicle", record_screen: "check" },
        },
      },
    },
  } as unknown as Meta,
};

const record = (id: string, values: Record<string, unknown> = {}) => ({ id, ...values }) as DataRecord;

describe("where a record opens", () => {
  it.each([
    { what: "a record with a page of its own opens there", entity: "vehicle", given: record("v1"), opens: "/o/m/fleet/vehicle/v1" },
    { what: "a child without a page opens its parent's, which lists it", entity: "service", given: record("s1", { vehicle: "v 1" }), opens: "/o/m/fleet/vehicle/v%201" },
    { what: "a child with a page of its own opens there", entity: "check", given: record("c1", { vehicle: "v1" }), opens: "/o/m/fleet/check/c1" },
    { what: "a child whose parent is not known opens nothing", entity: "service", given: record("s2"), opens: null },
  ])("$what", ({ entity, given, opens }) => {
    expect(openedAt(org, "fleet", entity, given)).toBe(opens);
  });
});
