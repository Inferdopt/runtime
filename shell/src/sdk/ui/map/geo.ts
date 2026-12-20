import { numberOf, textOf, type Row } from "../style";
import SHAPES from "./shapes.json";

// Where rows are and how a map of Germany is drawn (SOURCES.md for the shapes). Ported from feat/app-ui-kit
// screens/DotMap.tsx (itself from the platform's frontend src/features/overview-dotmap.tsx): the equal-area projection, a
// frame that grows to the picture's shape, dots that push each other apart; added here the regions a row can name, the
// figures summed per region or place, and the dot's size by its figure.

export type Box = [west: number, south: number, east: number, north: number];
export type Pair = [x: number, y: number];
type Shape = { id: string; name?: string; names?: string[]; at: Pair; rings: number[][] };
export type AreaLevel = "states" | "postcodes";

const DATA = SHAPES as unknown as { states: Shape[]; postcodes: Shape[]; land: { id: string; rings: number[][] }[] };
export const LEVELS: Record<AreaLevel, Shape[]> = { states: DATA.states, postcodes: DATA.postcodes };
export const LAND = DATA.land;
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const GERMANY: Box = boxOf(DATA.states.flatMap((state) => state.rings));
const MIDDLE: Pair = [(GERMANY[0] + GERMANY[2]) / 2, (GERMANY[1] + GERMANY[3]) / 2];

// dots of one place show the area they cover with a margin, never less than a town and its surroundings
const SMALLEST_AREA: Pair = [0.6, 0.36];
const AREA_MARGIN = 0.2;
const MAP_PADDING = 12;
// a dot's radius from the smallest figure to the largest, by area; without figures each is the smallest
export const DOT_RADIUS: Pair = [5, 16];
const DOT_RING = 1.5;
// past this many dots, those that touch stand as one
const MOST_SEPARATE = 80;
const SPREAD_ROUNDS = 60;

export function boxOf(rings: number[][]): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of rings) for (const [x, y] of pairsOf(ring)) grow(box, x, y);
  return box;
}

export function pairsOf(ring: number[]): Pair[] {
  return Array.from({ length: ring.length / 2 }, (_, index) => [ring[2 * index] ?? 0, ring[2 * index + 1] ?? 0]);
}

function grow(box: Box, x: number, y: number) {
  [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
}

const clamp = (value: number, smallest: number, largest: number) => Math.min(largest, Math.max(smallest, value));

// equal areas around Germany's middle (Lambert's azimuthal projection)
const [MIDDLE_LNG, SIN_MIDDLE, COS_MIDDLE] = [radians(MIDDLE[0]), Math.sin(radians(MIDDLE[1])), Math.cos(radians(MIDDLE[1]))];
function plane(lng: number, lat: number): Pair {
  const [delta, sine, cosine] = [radians(lng) - MIDDLE_LNG, Math.sin(radians(lat)), Math.cos(radians(lat))];
  const stretch = Math.sqrt(2 / Math.max(1e-6, 1 + SIN_MIDDLE * sine + COS_MIDDLE * cosine * Math.cos(delta)));
  return [stretch * cosine * Math.sin(delta), stretch * (COS_MIDDLE * sine - SIN_MIDDLE * cosine * Math.cos(delta))];
}

// Whether a point lies inside rings (even–odd, so holes stay out).
export function inside(rings: number[][], lng: number, lat: number): boolean {
  let within = false;
  for (const ring of rings) {
    const points = pairsOf(ring);
    points.forEach(([x, y], index) => {
      const [beforeX, beforeY] = points[(index + points.length - 1) % points.length] ?? [x, y];
      if (y > lat !== beforeY > lat && lng < ((beforeX - x) * (lat - y)) / (beforeY - y) + x) within = !within;
    });
  }
  return within;
}

const BOXES = new Map([...DATA.states, ...DATA.postcodes].map((shape) => [shape, boxOf(shape.rings)]));

// The region of a level a point lies in.
export function regionAt(level: AreaLevel, lng: number, lat: number): Shape | undefined {
  return LEVELS[level].find((shape) => {
    const [west, south, east, north] = BOXES.get(shape) ?? GERMANY;
    return lng >= west && lng <= east && lat >= south && lat <= north && inside(shape.rings, lng, lat);
  });
}

const fold = (text: string) => text.trim().toLowerCase().replace(/^de-/, "");
const BY_WORD = new Map(DATA.states.flatMap((state) => [state.id, state.name ?? "", ...(state.names ?? [])].map((word) => [fold(word), state] as const)));
const BY_CODE = new Map(DATA.postcodes.map((area) => [area.id, area]));

// A region as a row names it: a Bundesland by its code („BY“, „DE-BY“) or name („Bayern“, „NRW“), a PLZ area by its two
// digits („80“) or a whole postcode („80331“).
export function regionOf(level: AreaLevel, said: string): Shape | undefined {
  if (level === "states") return BY_WORD.get(fold(said));
  const digits = said.trim().match(/^\d{1,5}$/)?.[0];
  if (!digits) return undefined;
  // „1“ is area 01, „1067“ the postcode 01067
  return BY_CODE.get(digits.length <= 2 ? digits.padStart(2, "0") : digits.padStart(5, "0").slice(0, 2));
}

// What the rows name in `region` reads as: two digits are PLZ areas, anything else Bundesländer.
export function levelOf(rows: Row[], region: string | undefined): AreaLevel {
  const said = rows.map((row) => textOf(row, region ?? "")).filter(Boolean);
  return said.length && said.every((text) => /^\d{1,2}$/.test(text.trim())) ? "postcodes" : "states";
}

// a five-digit postcode, alone or as part of an address („Hauptstr. 1, 80331 München“)
const POSTCODE = /(?:^|\D)(\d{5})(?!\d)/;
export const postcodeIn = (text: string) => POSTCODE.exec(text)?.[1];

export type Where = { lat?: string; lng?: string; postcode?: string; region?: string };
// postcodes and their centres as [lat, lng] (postcodes.json, loaded only when a map needs it)
export type Centres = Record<string, Pair>;

// Where a row is, as far as it says: a point and the region of `level` it lies in.
export function spotOf(row: Row, where: Where, level: AreaLevel, centres: Centres | null): { point: Pair | null; region: Shape | undefined } {
  if (where.region) {
    const region = regionOf(level, textOf(row, where.region));
    return { point: region ? region.at : null, region };
  }
  const point = pointOf(row, where, centres);
  if (!point) return { point, region: undefined };
  const code = where.postcode ? postcodeIn(textOf(row, where.postcode)) : undefined;
  return { point, region: level === "postcodes" && code ? BY_CODE.get(code.slice(0, 2)) : regionAt(level, ...point) };
}

function pointOf(row: Row, where: Where, centres: Centres | null): Pair | null {
  if (where.lat && where.lng) {
    const [lat, lng] = [row[where.lat], row[where.lng]];
    if (lat === null || lat === undefined || lat === "" || lng === null || lng === undefined || lng === "") return null;
    const [y, x] = [numberOf(lat), numberOf(lng)];
    return Math.abs(y) <= 90 && Math.abs(x) <= 180 && !(x === 0 && y === 0) ? [x, y] : null;
  }
  const code = where.postcode ? postcodeIn(textOf(row, where.postcode)) : undefined;
  const centre = code ? centres?.[code] : undefined;
  return centre ? [centre[1], centre[0]] : null;
}

// ---- The picture ---------------------------------------------------------------------------------------------------

export type Layout = { width: number; height: number; path: (rings: number[][]) => string; place: (lng: number, lat: number) => Pair };

// The area dots cover with a margin, at least a town's; Germany when there are none or they spread wider.
export function areaOf(points: Pair[]): Box {
  if (!points.length) return GERMANY;
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of points) grow(box, lng, lat);
  const [west, south, east, north] = box;
  const [wide, high] = [Math.max(SMALLEST_AREA[0], (east - west) * (1 + 2 * AREA_MARGIN)), Math.max(SMALLEST_AREA[1], (north - south) * (1 + 2 * AREA_MARGIN))];
  if (wide >= GERMANY[2] - GERMANY[0] || high >= GERMANY[3] - GERMANY[1]) return GERMANY;
  const [middleLng, middleLat] = [(west + east) / 2, (south + north) / 2];
  return [middleLng - wide / 2, middleLat - high / 2, middleLng + wide / 2, middleLat + high / 2];
}

// The area fills the whole picture: its box grows to the picture's shape, the land around shows at the sides.
export function layoutOf(area: Box, width: number, height: number): Layout {
  const bounds: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const across of [0, 0.5, 1]) for (const up of [0, 0.5, 1]) grow(bounds, ...plane(area[0] + (area[2] - area[0]) * across, area[1] + (area[3] - area[1]) * up));
  const [left, bottom, right, top] = bounds;
  const room: Pair = [Math.max(1, width - 2 * MAP_PADDING), Math.max(1, height - 2 * MAP_PADDING)];
  const scale = Math.min(room[0] / Math.max(1e-6, right - left), room[1] / Math.max(1e-6, top - bottom));
  const [originX, originY] = [width / 2 - ((left + right) / 2) * scale, height / 2 + ((bottom + top) / 2) * scale];
  const place = (lng: number, lat: number): Pair => {
    const [x, y] = plane(lng, lat);
    return [originX + x * scale, originY - y * scale];
  };
  const path = (rings: number[][]) => rings.map((ring) => `M${pairsOf(ring).map(([lng, lat]) => place(lng, lat).map((value) => value.toFixed(1)).join(" ")).join("L")}Z`).join("");
  return { width, height, path, place };
}

// ---- Dots ----------------------------------------------------------------------------------------------------------

export type Dot = { key: string; label: string; value: number; rows: Row[]; x: number; y: number; atX: number; atY: number; radius: number };

// A dot's radius by its figure's share of the largest, so its area grows with the figure; without figures all are small.
export const radiusOf = (value: number, largest: number | null) => (largest === null ? DOT_RADIUS[0] : DOT_RADIUS[0] + (DOT_RADIUS[1] - DOT_RADIUS[0]) * Math.sqrt(Math.max(0, value) / Math.max(1e-9, largest)));
// a dot of several rows without figures is as wide as its count needs (DotMap's circles of many)
const GROUP_RADII: Pair[] = [
  [10, 9],
  [100, 11],
  [Infinity, 13],
];
export const groupRadius = (count: number) => GROUP_RADII.find(([below]) => count < below)?.[1] ?? DOT_RADIUS[0];

// Dots that would cover each other at their smallest stand as one, with all their rows and figures.
function merged(dots: Dot[]): Dot[] {
  const out: Dot[] = [];
  for (const dot of dots) {
    const close = out.find((other) => Math.hypot(other.x - dot.x, other.y - dot.y) < 2 * (DOT_RADIUS[0] + DOT_RING));
    if (!close) out.push({ ...dot });
    else Object.assign(close, { rows: [...close.rows, ...dot.rows], value: close.value + dot.value });
  }
  return out;
}

// Dots push each other apart until none covers another, inside the picture, each remembering where it belongs. Past
// MOST_SEPARATE those that touch stand as one; `sized` says whether their figures set their size.
export function spread(given: Dot[], width: number, height: number, sized: boolean): Dot[] {
  const together = given.length > MOST_SEPARATE ? merged(given) : given;
  const largest = sized ? Math.max(0, ...together.map((dot) => dot.value)) : null;
  const dots = together.map((dot) => ({ ...dot, radius: dot.rows.length > 1 && !sized ? groupRadius(dot.rows.length) : radiusOf(dot.value, largest) }));
  for (let round = 0; round < SPREAD_ROUNDS; round += 1) {
    dots.forEach((one, first) => {
      dots.slice(first + 1).forEach((other, offset) => {
        const needed = one.radius + other.radius + 2 * DOT_RING;
        const distance = Math.hypot(one.x - other.x, one.y - other.y);
        if (distance >= needed) return;
        const second = first + 1 + offset;
        const [towardsX, towardsY] = distance > 0.01 ? [(one.x - other.x) / distance, (one.y - other.y) / distance] : [Math.cos(first + second), Math.sin(first + second)];
        const push = (needed - distance) / 2;
        [one.x, one.y, other.x, other.y] = [one.x + towardsX * push, one.y + towardsY * push, other.x - towardsX * push, other.y - towardsY * push];
      });
    });
  }
  for (const dot of dots) [dot.x, dot.y] = [clamp(dot.x, dot.radius + DOT_RING, width - dot.radius - DOT_RING), clamp(dot.y, dot.radius + DOT_RING, height - dot.radius - DOT_RING)];
  return dots;
}
