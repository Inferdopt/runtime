import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { feature, merge } from "topojson-client";
import { topology as topologyOf } from "topojson-server";
import { presimplify, quantile, simplify } from "topojson-simplify";

// Writes the shapes the library's map draws without the network (src/sdk/ui/map/SOURCES.md):
// - shapes.json: Germany's Bundesländer (Natural Earth, from the platform's map-shapes.json, as the app-ui-kit
//   DotMap drew them) and the 95 PLZ-2 areas, merged from OpenStreetMap's postcode areas (yetzt/postleitzahlen, ODbL),
//   then simplified as one topology of their own, so neighbours keep one border and never gap; and as `land` the
//   countries around Germany, faint beside it so a wide card has no empty sides;
// - postcodes.json: the centre of each five-digit postcode (GeoNames, CC BY 4.0, from the platform's
//   postcodes-de.json), loaded only by a map that places rows by their postcode.
//
// Run once when a source changes (the topojson packages are only needed here, not saved):
//   npm i --no-save topojson-client@3 topojson-server@3 topojson-simplify@3
//   curl -LO https://github.com/yetzt/postleitzahlen/releases/download/2026.02/postleitzahlen.topojson.br
//   node scripts/map-shapes.mjs postleitzahlen.topojson.br <the platform's frontend>/src/features
const [topoFile, platformFeatures] = process.argv.slice(2);
if (!topoFile || !platformFeatures) throw new Error("usage: map-shapes.mjs postleitzahlen.topojson[.br] <the platform's frontend>/src/features");

const OUT = path.resolve(import.meta.dirname, "../src/sdk/ui/map");
// how much of the PLZ-2 areas' detail stays: the share of their points kept by weight (Visvalingam), then rounded
const KEEP = 0.0015;
const DECIMALS = 2;
// the land around Germany a card shows beside it, as Natural Earth's countries (the platform's map-shapes.json),
// clipped to this box [west, south, east, north]
const NEIGHBOURS = ["NL", "BE", "LU", "FR", "CH", "LI", "AT", "CZ", "PL", "DK", "SE", "NO", "IT", "SI", "SK", "HU", "HR", "GB", "LT", "LV", "BY", "UA", "RU"];
const AROUND = [-3, 41, 27, 61];
// rings smaller than this (square degrees) are left out: small islands and slivers a card could not show
const SMALLEST_RING = 0.004;

const raw = readFileSync(topoFile);
const topology = JSON.parse((topoFile.endsWith(".br") ? brotliDecompressSync(raw) : raw).toString("utf8"));
const object = topology.objects.postleitzahlen;
object.geometries = object.geometries.filter((geometry) => /^\d{5}$/.test(geometry.properties?.postcode ?? ""));

const round = (value) => Number(value.toFixed(DECIMALS));

function area(points) {
  let total = 0;
  points.forEach(([x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    total += x * nextY - nextX * y;
  });
  return total / 2;
}

function centre(points) {
  const whole = area(points) || 1e-9;
  let [x, y] = [0, 0];
  points.forEach(([pointX, pointY], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    const cross = pointX * nextY - nextX * pointY;
    x += (pointX + nextX) * cross;
    y += (pointY + nextY) * cross;
  });
  return [round(x / (6 * whole)), round(y / (6 * whole))];
}

// a ring as flat [lng, lat, lng, lat, …], rounded, without repeated points and without the closing one
function flat(points) {
  const out = [];
  for (const [x, y] of points) {
    const [lng, lat] = [round(x), round(y)];
    if (out.length && out[out.length - 2] === lng && out[out.length - 1] === lat) continue;
    out.push(lng, lat);
  }
  if (out.length > 2 && out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) out.length -= 2;
  return out;
}

const groups = new Map();
for (const geometry of object.geometries) {
  const key = geometry.properties.postcode.slice(0, 2);
  groups.set(key, [...(groups.get(key) ?? []), geometry]);
}
const areas = { type: "FeatureCollection", features: [...groups.keys()].sort().map((id) => ({ type: "Feature", id, properties: {}, geometry: merge(topology, groups.get(id)) })) };
const ready = presimplify(topologyOf({ areas }, 1e6));
const simple = feature(simplify(ready, quantile(ready, KEEP)), ready.objects.areas);

const postcodes = simple.features.map(({ id, geometry }) => {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const size = (polygon) => Math.abs(area(polygon[0]));
  const bySize = polygons.toSorted((one, other) => size(other) - size(one));
  // small islands and slivers go; an area keeps at least its largest piece
  const kept = bySize.filter((polygon, index) => index === 0 || size(polygon) >= SMALLEST_RING);
  const rings = kept.flatMap((polygon) => polygon.filter((ring, index) => index === 0 || Math.abs(area(ring)) >= SMALLEST_RING).map(flat)).filter((ring) => ring.length >= 6);
  return { id, at: centre(bySize[0][0]), rings };
});

const shapes = JSON.parse(readFileSync(path.join(platformFeatures, "map-shapes.json"), "utf8"));
const states = shapes.regions
  .filter((region) => region.parent === "DE")
  .map((region) => ({ id: region.code, name: region.de, ...(region.names ? { names: region.names } : {}), at: region.at, rings: region.rings }));

// a ring cut to the box, edge by edge (Sutherland–Hodgman): enough for land that only has to fill the picture's sides
function clipped(ring) {
  const [west, south, east, north] = AROUND;
  const edges = [
    [(x) => x >= west, (a, b) => [west, a[1] + ((b[1] - a[1]) * (west - a[0])) / (b[0] - a[0])]],
    [(x, y) => y >= south, (a, b) => [a[0] + ((b[0] - a[0]) * (south - a[1])) / (b[1] - a[1]), south]],
    [(x) => x <= east, (a, b) => [east, a[1] + ((b[1] - a[1]) * (east - a[0])) / (b[0] - a[0])]],
    [(x, y) => y <= north, (a, b) => [a[0] + ((b[0] - a[0]) * (north - a[1])) / (b[1] - a[1]), north]],
  ];
  let points = Array.from({ length: ring.length / 2 }, (_, index) => [ring[2 * index], ring[2 * index + 1]]);
  for (const [inside, cut] of edges) {
    points = points.flatMap((point, index) => {
      const before = points[(index + points.length - 1) % points.length];
      const [now, then] = [inside(...point), inside(...before)];
      return now ? (then ? [point] : [cut(before, point), point]) : then ? [cut(before, point)] : [];
    });
    if (!points.length) return [];
  }
  return flat(points);
}
const land = shapes.regions
  .filter((region) => NEIGHBOURS.includes(region.id))
  .map((region) => ({ id: region.id, rings: region.rings.map(clipped).filter((ring) => ring.length >= 6) }))
  .filter((region) => region.rings.length);

writeFileSync(path.join(OUT, "shapes.json"), `${JSON.stringify({ states, postcodes, land })}\n`);

// five-digit postcodes and their centres as [lat, lng], two decimals (about a kilometre)
const table = JSON.parse(readFileSync(path.join(platformFeatures, "postcodes-de.json"), "utf8")).postcodes;
const centres = Object.fromEntries(Object.entries(table).map(([code, [lat, lng]]) => [code, [round(lat), round(lng)]]));
writeFileSync(path.join(OUT, "postcodes.json"), `${JSON.stringify(centres)}\n`);

const size = (name) => (readFileSync(path.join(OUT, name)).length / 1024).toFixed(1);
console.log(`shapes.json ${size("shapes.json")} KB (${states.length} Bundesländer, ${postcodes.length} PLZ-Gebiete), postcodes.json ${size("postcodes.json")} KB (${Object.keys(centres).length} Postleitzahlen)`);
