import { describe, expect, it } from "vitest";
import { levelOf, postcodeIn, regionAt, regionOf, spotOf, spread, type Dot } from "./geo";

describe("where a row is", () => {
  it.each([
    ["states", "BY", "BY"],
    ["states", "DE-NW", "NW"],
    ["states", "Bayern", "BY"],
    ["states", " nrw ", "NW"],
    ["states", "Atlantis", undefined],
    ["postcodes", "80", "80"],
    ["postcodes", "1", "01"],
    ["postcodes", "80331", "80"],
    ["postcodes", "1067", "01"],
  ] as const)("a %s region said as %j is %j", (level, said, id) => {
    expect(regionOf(level, said)?.id).toBe(id);
  });

  it.each([
    [[{ r: "80" }, { r: "1" }], "postcodes"],
    [[{ r: "BY" }, { r: "80" }], "states"],
    [[], "states"],
  ])("rows naming %j read as %s", (rows, level) => {
    expect(levelOf(rows, "r")).toBe(level);
  });

  it.each([
    ["80331", "80331"],
    ["Hauptstr. 12, 80331 München", "80331"],
    ["Tel. 0891234567", undefined],
    ["", undefined],
  ])("the postcode in %j is %j", (text, code) => {
    expect(postcodeIn(text)).toBe(code);
  });

  it.each([
    [6.96, 50.94, "states", "NW"],
    [11.58, 48.14, "states", "BY"],
    [13.4, 52.52, "states", "BE"],
    [6.96, 50.94, "postcodes", "50"],
    [2.35, 48.86, "states", undefined],
  ] as const)("the point %d, %d lies in the %s region %j", (lng, lat, level, id) => {
    expect(regionAt(level, lng, lat)?.id).toBe(id);
  });

  it("places a row by its postcode's centre, its area by the postcode, without a centre nowhere", () => {
    const centres = { "80331": [48.14, 11.57] as [number, number] };
    expect(spotOf({ plz: "80331" }, { postcode: "plz" }, "postcodes", centres)).toMatchObject({ point: [11.57, 48.14], region: { id: "80" } });
    expect(spotOf({ plz: "80331" }, { postcode: "plz" }, "states", centres).region?.id).toBe("BY");
    expect(spotOf({ plz: "99999" }, { postcode: "plz" }, "states", centres).point).toBeNull();
  });

  it("leaves out a position of zero or none", () => {
    expect(spotOf({ lat: 0, lng: 0 }, { lat: "lat", lng: "lng" }, "states", null).point).toBeNull();
    expect(spotOf({ lat: "", lng: 7 }, { lat: "lat", lng: "lng" }, "states", null).point).toBeNull();
    expect(spotOf({ lat: "50.94", lng: "6.96" }, { lat: "lat", lng: "lng" }, "states", null).region?.id).toBe("NW");
  });
});

describe("dots", () => {
  const dot = (key: string, x: number, value = 1): Dot => ({ key, label: key, value, rows: [{ id: key }], x, y: 50, atX: x, atY: 50, radius: 0 });

  it("push each other apart and stay inside the picture", () => {
    const [one, other] = spread([dot("a", 50), dot("b", 50)], 100, 100, false);
    expect(Math.hypot((one?.x ?? 0) - (other?.x ?? 0), (one?.y ?? 0) - (other?.y ?? 0))).toBeGreaterThanOrEqual(10);
    expect(spread([dot("c", -20)], 100, 100, false)[0]?.x).toBeGreaterThan(0);
  });

  it("are all small without figures, and grow by area with them", () => {
    expect(spread([dot("a", 10), dot("b", 90, 9)], 100, 100, false).map((one) => one.radius)).toEqual([5, 5]);
    const [small, large] = spread([dot("a", 10, 1), dot("b", 90, 4)], 100, 100, true);
    expect([small?.radius, large?.radius]).toEqual([5 + 11 * 0.5, 16]);
  });

  it("past 80, stand as one where they touch, counting their rows", () => {
    const many = Array.from({ length: 81 }, (_, at) => dot(String(at), 50));
    const [only] = spread(many, 100, 100, false);
    expect(only?.rows).toHaveLength(81);
    expect(only?.radius).toBe(11);
  });
});
