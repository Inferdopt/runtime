import { describe, expect, it } from "vitest";
import type { Field } from "../api";
import { groupedPages, groupWhere, listGroups } from "./groups";

const STATUS: Field = { type: "choice", label: "Stand", options: [{ value: "planning", label: "In Planung", tone: "blue" }, { value: "running", label: "Läuft", tone: "green" }, { value: "done", label: "Fertig" }] };

describe("the groups of a list", () => {
  it.each<[string, Field, { group: unknown; title?: string; count: number }[], [string, number][]]>([
    ["a choice in the order of its options, without the empty, those without a value last", STATUS, [{ group: null, count: 2 }, { group: "done", count: 4 }, { group: "planning", count: 3 }, { group: "running", count: 0 }], [["In Planung", 3], ["Fertig", 4], ["Ohne Angabe", 2]]],
    ["yes before no", { type: "bool", label: "Erledigt" }, [{ group: false, count: 5 }, { group: true, count: 1 }], [["Ja", 1], ["Nein", 5]]],
    ["people by name", { type: "person", label: "Bauleitung" }, [{ group: "p2", title: "Miriam Koch", count: 1 }, { group: "p1", title: "Lena Brandt", count: 2 }], [["Lena Brandt", 2], ["Miriam Koch", 1]]],
  ])("come as %s", (_, field, rows, expected) => {
    expect(listGroups(field, rows as never, "Ohne Angabe").map((group) => [group.label, group.count])).toEqual(expected);
  });

  it("carry the option's tone and find their records, also those without a value", () => {
    const [planning] = listGroups(STATUS, [{ group: "planning", count: 1 }], "Ohne Angabe");
    expect(planning?.tone).toBe("blue");
    expect(groupWhere("status", planning!)).toEqual({ status: "planning" });
    expect(groupWhere("status", { key: "", value: null, label: "Ohne Angabe", tone: null, count: 1 })).toEqual({ status: { null: true } });
  });

  it.each<[string, number[], { group: number; offset: number; limit: number }[][]]>([
    ["fit on one page with a heading each", [2, 1], [[{ group: 0, offset: 0, limit: 2 }, { group: 1, offset: 0, limit: 1 }]]],
    ["go on with the heading again on the next page", [6], [[{ group: 0, offset: 0, limit: 4 }], [{ group: 0, offset: 4, limit: 2 }]]],
    ["never leave a heading alone at the foot of a page", [3, 2], [[{ group: 0, offset: 0, limit: 3 }], [{ group: 1, offset: 0, limit: 2 }]]],
  ])("are paged so that rows and headings %s", (_, counts, pages) => {
    // 200 px: a heading of 40 and four rows of 40
    expect(groupedPages(counts, 200, 40, 40)).toEqual(pages);
  });
});
