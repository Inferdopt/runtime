import { describe, expect, it } from "vitest";
import { apartOf, fitBands } from "./plot/plot";
import { fitToSpace } from "./space";

describe("fitToSpace", () => {
  it.each([
    ["keeps all where there is room", 5, ["a", "b", "c", "d"], 0],
    ["keeps the most relevant in their own order", 2, ["b", "d"], 2],
    ["keeps the earlier of two equally relevant", 1, ["b"], 3],
    ["keeps none where there is no room", 0, [], 4],
  ])("%s", (_, capacity, shown, hidden) => {
    const relevance = { a: 1, b: 3, c: 2, d: 3 } as Record<string, number>;
    expect(fitToSpace(["a", "b", "c", "d"], capacity, (item) => relevance[item] ?? 0)).toEqual({ shown, hidden });
  });
});

describe("fitBands: columns over time where little room is", () => {
  it.each<[string, number, number, number | null, number[], number]>([
    ["all before the picture is measured", 30, 0, 29, [...Array(30).keys()], 0],
    ["all where each keeps its band", 5, 324, 4, [0, 1, 2, 3, 4], 0],
    ["the latest where not all fit", 30, 90, 29, [25, 26, 27, 28, 29], 25],
    ["the strong one stays among the latest", 30, 90, 3, [3, 26, 27, 28, 29], 25],
  ])("%s", (_, count, width, strong, shown, hidden) => {
    expect(fitBands(count, width, strong)).toEqual({ shown, hidden });
  });
});

describe("apartOf: words along an axis that keep their distance", () => {
  it.each<[string, number[], number, number[], number[]]>([
    ["all where there is room", [20, 20, 20], 200, [0, 2, 1], [0, 1, 2]],
    ["the first and the last before a middle one that would touch them", [60, 60, 60], 140, [0, 2, 1], [0, 2]],
    ["none past the first on an axis not yet measured", [20, 20], 0, [0, 1], [0]],
  ])("%s", (_, sizes, width, wanted, written) => {
    const at = (index: number) => (index / Math.max(1, sizes.length - 1)) * width;
    expect([...apartOf(sizes, at, width, wanted)].sort()).toEqual(written);
  });
});
