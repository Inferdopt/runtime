import { describe, expect, it } from "vitest";
import type { DataRecord } from "../api";
import { childCounts, foundTree, treeRows, withAncestors } from "./tree";

const part = (id: string, under: string | null): DataRecord => ({ id, _title: id, under }) as unknown as DataRecord;
// roof > truss > rafters, roof > cover; bath alone
const PARTS = [part("roof", null), part("truss", "roof"), part("rafters", "truss"), part("cover", "roof"), part("bath", null)];
const children = (id: string) => PARTS.filter((one) => one.under === id);
const counts = childCounts([{ group: "roof", count: 2 }, { group: "truss", count: 1 }, { group: null, count: 2 }]);

describe("a tree", () => {
  it("shows what hangs from a record only where it is folded open, one step further in", () => {
    const rows = (open: string[]) => treeRows(PARTS.filter((one) => one.under === null), children, counts, (id) => open.includes(id)).map((row) => `${row.depth}:${row.record.id}:${row.count}`);
    expect(rows([])).toEqual(["0:roof:2", "0:bath:0"]);
    expect(rows(["roof"])).toEqual(["0:roof:2", "1:truss:1", "1:cover:0", "0:bath:0"]);
    expect(rows(["roof", "truss"])).toEqual(["0:roof:2", "1:truss:1", "2:rafters:0", "1:cover:0", "0:bath:0"]);
  });

  it("draws a loop of parents once instead of forever", () => {
    const loop = [part("a", "b"), part("b", "a")];
    const rows = treeRows([loop[0]!], (id) => loop.filter((one) => one.under === id), new Map(), () => true);
    expect(rows.map((row) => row.record.id)).toEqual(["a", "b"]);
  });

  it("fetches what a search found hangs from, a level at a time, and opens the way to it", async () => {
    const asked: string[][] = [];
    const found = await withAncestors([part("rafters", "truss")], "under", async (ids) => {
      asked.push(ids);
      return PARTS.filter((one) => ids.includes(one.id));
    });
    expect(asked).toEqual([["truss"], ["roof"]]);
    const tree = foundTree(found, "under", new Set(["rafters"]));
    expect(tree.top.map((one) => one.id)).toEqual(["roof"]);
    expect([...tree.path].sort()).toEqual(["roof", "truss"]);
    const rows = treeRows(tree.top, (id) => tree.children.get(id), counts, (id) => tree.path.has(id), new Set(["rafters"]));
    expect(rows.map((row) => [row.record.id, row.match])).toEqual([["roof", false], ["truss", false], ["rafters", true]]);
  });
});
