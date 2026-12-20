import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { copy } from "../../../copy";
import { cn } from "../../../ui/cn";
import { Card, Empty } from "../Card";
import { AllList, More } from "../More";
import { useBox } from "../plot/plot";
import { nameOf } from "../ranked";
import { fitToSpace } from "../space";
import { colour, formatFigure, STRONG, VALUE, type Format, type Row } from "../style";
import { areaOf, LAND, layoutOf, LEVELS, levelOf, spotOf, spread, type AreaLevel, type Centres, type Dot, type Pair, type Where } from "./geo";

// The street map (MapLibre with VersaTiles, the map screen's own) comes only with `look: "streets"`. Its tiles come
// from tiles.versatiles.org, which core's content security policy already allows (core/app.py MAP_TILES): a public
// service without a promise. For one we answer for, host the tiles ourselves under our domain (Protomaps PMTiles or
// VersaTiles in our storage behind a CDN): nobody else sees who looks where, and only MAP_TILES and the style change.
const StreetMap = lazy(() => import("../../../screens/StreetMap").then((loaded) => ({ default: loaded.StreetMap })));

export type GeoMapProps = {
  // one to four words („Kunden nach Region“)
  title: string;
  // the rows in any order; while they are not there yet (`undefined`) the map is a ghost
  rows: Row[] | undefined;
  // where each row is, one of these: `lat` and `lng` (two decimal fields); `postcode` (a field with a five-digit
  // postcode, alone or in an address: its centre, looked up in the shell, never sent anywhere); `region` (a Bundesland
  // as code or name, „BY“, „Bayern“, or a two-digit PLZ area, „80“; `group` of a `useAggregate` by such a field)
  lat?: string;
  lng?: string;
  postcode?: string;
  region?: string;
  // `areas`: each region coloured by its figure; `dots`: a dot per place, sized by its figure when `value` is given.
  // Default: areas with `region`, else dots
  mark?: "areas" | "dots";
  // the regions coloured and listed: `states` (Bundesländer) or `postcodes` (two-digit PLZ areas). Default: postcodes
  // when `region` holds two digits, else states
  areas?: AreaLevel;
  // the key of each row's figure, summed per region or place; a row without it counts once. Default: `count`
  value?: string;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // the key that names a row (a dot's tip). Default: `title`, `name` or `label`
  label?: string;
  // `calm`: our quiet map of Germany; `streets`: a street map to pan and zoom, dots only. Default: `calm`
  look?: "calm" | "streets";
  // a dot of one row was clicked: its `id` (to open the record)
  onOpen?: (id: string) => void;
  // a region was clicked, on the map or in the list: its key („BY“, „80“), `null` when clicked again (to filter a list)
  onRegion?: (key: string | null) => void;
  // what the (i) explains: what is counted, over which time
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

// A region or a place: on the map, in the list beside it, in a tip.
type Entry = { key: string; label: string; value: number; rows: Row[]; at: Pair };

// The list stands beside a picture at least this wide, at least this wide itself, beside a map at most 1.5 times as
// wide as tall (wider, it would show more of the neighbours than of Germany); in a narrower card it stands under a map
// about as tall as wide, with at least three lines.
const LIST_FROM_PX = 640;
const LIST_LEAST_PX = 280;
const WIDEST_MAP = 1.5;
const ROW_PX = 28;
const MORE_PX = 24;
const GAP_PX = 12;
const NARROW_ROWS = 3;
const NARROW_MOST_PX = 420;
const NARROW_LEAST_PX = 180;
const WIDE_BASIS_PX = 280;
const TIP_ROOM_PX = 96;
const LABEL_KEYS = ["title", "name", "label", "titel"];
// a ghost's list, as shares of the largest
const GHOST_ROWS = [1, 0.8, 0.62, 0.48, 0.36, 0.26, 0.2, 0.15, 0.1];

const idOf = (row: Row, at: number) => String(row.id ?? at);

// The postcode centres (postcodes.json, 58 KB gzip), loaded only by a map that places rows by their postcode.
function useCentres(needed: boolean): Centres | null {
  const [centres, setCentres] = useState<Centres | null>(null);
  useEffect(() => {
    if (!needed || centres) return;
    let current = true;
    void import("./postcodes.json").then((loaded) => current && setCentres(loaded.default as unknown as Centres));
    return () => {
      current = false;
    };
  }, [needed, centres]);
  return centres;
}

// A region's tone by its figure's share of the largest: the ramp from pale to strong, no figure the land's grey.
function areaTone(value: number, largest: number): string {
  if (value <= 0 || largest <= 0) return "var(--ui-tint)";
  const share = value / largest;
  return share > 0.75 ? colour.now : share > 0.5 ? colour.pointed : share > 0.25 ? colour.past : colour.faint;
}

function add(into: Map<string, Entry>, key: string, label: string, at: Pair, row: Row, figure: number) {
  const entry = into.get(key) ?? { key, label, value: 0, rows: [], at };
  entry.rows.push(row);
  entry.value += figure;
  into.set(key, entry);
}

const byValue = (entries: Map<string, Entry>) => [...entries.values()].sort((one, other) => other.value - one.value);

// Where rows are, on a map of Germany (ported from feat/app-ui-kit screens/DotMap.tsx; README.md „Ansichten“): regions
// coloured by their figure, or a dot per place; the land around Germany faint at the sides, so the picture fills its
// card; beside it (under it on a phone) the regions with the largest figures. A tip names what is under the pointer; a
// click on a region filters (`onRegion`), on a dot of one row opens it (`onOpen`). With `look: "streets"` the dots
// stand on a street map to pan and zoom. Nothing is looked up outside the shell.
export function GeoMap({ title, rows, lat, lng, postcode, region, mark, areas, value: valueKey, format: asFormat, label: labelKey, look = "calm", onOpen, onRegion, info, ghost: asked = false }: GeoMapProps) {
  const byPostcode = Boolean(postcode) && !region;
  const centres = useCentres(byPostcode);
  const ghost = asked || !rows || (byPostcode && !centres);
  const level = areas ?? levelOf(rows ?? [], region);
  const drawn = look === "streets" ? "dots" : (mark ?? (region ? "areas" : "dots"));
  const first = rows?.[0] ?? {};
  const value = valueKey ?? ("count" in first ? "count" : undefined);
  const format = asFormat ?? (!value || value === "count" ? "count" : "number");
  const label = labelKey ?? LABEL_KEYS.find((key) => key in first) ?? "title";
  const [pointed, setPointed] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const { box, width, height } = useBox<HTMLDivElement>();

  // the regions (the list, the areas) and the places (the dots) the rows fall into, largest first
  const { regions, places, unplaced } = useMemo(() => {
    const where: Where = { lat, lng, postcode, region };
    const [inRegions, atPlaces] = [new Map<string, Entry>(), new Map<string, Entry>()];
    let missing = 0;
    (ghost ? [] : (rows ?? [])).forEach((row, at) => {
      const { point, region: area } = spotOf(row, where, level, centres);
      const figure = value ? Number(row[value] ?? 0) || 0 : 1;
      if (!point) return void (missing += 1);
      if (area) add(inRegions, area.id, area.name ?? `PLZ ${area.id}`, area.at, row, figure);
      if (drawn === "dots") add(atPlaces, region && area ? area.id : point.join(","), region && area ? (area.name ?? `PLZ ${area.id}`) : nameOf(row, label) || idOf(row, at), point, row, figure);
    });
    const named = byValue(atPlaces).map((place) => (place.rows.length > 1 && !region ? { ...place, label: `${place.rows.length} Einträge` } : place));
    return { regions: byValue(inRegions), places: named, unplaced: missing };
  }, [ghost, rows, lat, lng, postcode, region, level, centres, value, drawn, label]);

  const largest = Math.max(0, ...regions.map((entry) => entry.value));
  const said = regions.find((entry) => entry.key === chosen) ?? regions[0];
  const statement = said && (
    <>
      {`${said.label}: `}
      <span className={STRONG}>{formatFigure(format, said.value)}</span>
      {unplaced > 0 && ` · ${unplaced.toLocaleString("de-DE")} ohne Ort`}
    </>
  );
  const credit = [drawn === "areas" && level === "postcodes" && "© OpenStreetMap-Mitwirkende", byPostcode && "GeoNames"].filter(Boolean).join(" · ");

  if (!ghost && !rows?.length)
    return (
      <Card title={title} statement="" info={info}>
        <div className="flex min-h-[240px] flex-1 flex-col">
          <Empty />
        </div>
      </Card>
    );

  // the box takes the room the card gives it; the map and the list are sized from it, so they never push it
  const wide = width >= LIST_FROM_PX;
  const narrowMap = Math.min(NARROW_MOST_PX, width);
  const basis = wide ? WIDE_BASIS_PX : narrowMap + GAP_PX + NARROW_ROWS * ROW_PX + MORE_PX;
  const size: Pair = wide ? [Math.round(Math.min(width - LIST_LEAST_PX - 16, height * WIDEST_MAP)), height] : [width, Math.round(Math.max(NARROW_LEAST_PX, Math.min(narrowMap, height - (basis - narrowMap))))];
  const listHeight = wide ? height : height - size[1] - GAP_PX;
  const capacity = Math.max(1, Math.floor((listHeight - MORE_PX) / ROW_PX));
  const { shown, hidden } = fitToSpace(regions, capacity, (entry) => entry.value);
  const strong = chosen ?? regions[0]?.key;
  const pickRegion = (key: string) => {
    const next = chosen === key ? null : key;
    setChosen(next);
    onRegion?.(next);
  };
  const pickPlace = (place: Entry) => {
    if (region) return pickRegion(place.key);
    const [only] = place.rows;
    if (place.rows.length === 1 && only) onOpen?.(idOf(only, rows?.indexOf(only) ?? 0));
  };
  const ghostRows = GHOST_ROWS.slice(0, capacity).map((share, at) => ({ key: String(at), label: "", value: share, rows: [], at: [0, 0] as Pair }));

  return (
    <Card title={title} statement={statement ?? ""} info={info} ghost={ghost}>
      <div ref={box} className={cn("flex min-h-[240px] min-w-0 flex-[1_1_auto] gap-4", !wide && "flex-col gap-3")} style={{ flexBasis: width ? basis : WIDE_BASIS_PX }}>
        {width > 0 && (
          <>
            {look === "streets" && !ghost ? (
              <div className="relative shrink-0 overflow-hidden rounded-inner" style={{ width: size[0], height: size[1] }}>
                <Suspense fallback={<div className="ui-ghost absolute inset-0" />}>
                  <StreetMap
                    pins={places.flatMap((place) => place.rows.map((row) => ({ id: idOf(row, rows?.indexOf(row) ?? 0), lat: place.at[1], lng: place.at[0], dot: "bg-(--ui-ramp-4)" })))}
                    chosen={null}
                    placing={false}
                    label={title}
                    onPick={(id) => id && onOpen?.(id)}
                    onPlace={() => undefined}
                  />
                </Suspense>
                <span className="pointer-events-none absolute bottom-0 left-0 bg-(--ui-card)/80 px-1 text-[10px] text-(--ui-muted)">{copy.map.credit}</span>
              </div>
            ) : (
              <CalmMap size={size} regions={regions} places={places} drawn={drawn} level={level} sized={Boolean(value)} format={format} ghost={ghost} pointed={pointed} chosen={chosen} credit={credit} onPoint={setPointed} onRegion={pickRegion} onPlace={pickPlace} />
            )}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" onPointerLeave={() => setPointed(null)}>
              <ol className="m-0 flex list-none flex-col p-0">
                {(ghost ? ghostRows : shown).map((entry) => (
                  <ListRow key={entry.key} entry={entry} share={ghost ? entry.value : entry.value / Math.max(1e-9, largest)} format={format} ghost={ghost} strong={entry.key === strong} pointed={pointed === entry.key} onPoint={setPointed} onPick={() => pickRegion(entry.key)} />
                ))}
              </ol>
              {!ghost && <More hidden={hidden} title={title} all={() => <AllList items={regions.map((entry) => ({ key: entry.key, label: entry.label, figure: formatFigure(format, entry.value), strong: entry.key === strong }))} />} />}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

// A line of the list beside the map, as a ranking's: the name, a lying bar, the figure at its end.
function ListRow({ entry, share, format, ghost, strong, pointed, onPoint, onPick }: { entry: Entry; share: number; format: Format; ghost: boolean; strong: boolean; pointed: boolean; onPoint: (key: string) => void; onPick: () => void }) {
  const figure = formatFigure(format, entry.value);
  return (
    <li className="h-7 shrink-0">
      <button
        type="button"
        disabled={ghost}
        aria-label={ghost ? undefined : `${entry.label}: ${figure}`}
        aria-pressed={ghost ? undefined : strong}
        onPointerEnter={() => onPoint(entry.key)}
        onFocus={() => onPoint(entry.key)}
        onClick={onPick}
        className="grid size-full cursor-pointer grid-cols-[minmax(0,min(11rem,50%))_minmax(0,1fr)] items-center gap-3 text-left text-small disabled:cursor-default"
      >
        <span className={cn("truncate transition-colors duration-200", pointed || strong ? "text-(--ui-ink)" : "text-(--ui-text)")}>{ghost ? <span className="ui-ghost-text inline-block w-4/5">&nbsp;</span> : entry.label}</span>
        <span className="flex min-w-0 items-center gap-2">
          <span className={cn("h-2.5 min-w-0.5 shrink rounded-full transition-colors duration-200", ghost && "ui-ghost")} style={{ width: `${Math.max(0.02, share) * 70}%`, background: ghost ? undefined : strong ? colour.now : pointed ? colour.pointed : colour.past }} />
          {ghost ? <span className="ui-ghost-text inline-block w-10">&nbsp;</span> : <span className={VALUE}>{figure}</span>}
        </span>
      </button>
    </li>
  );
}

type CalmProps = {
  size: Pair;
  regions: Entry[];
  places: Entry[];
  drawn: "areas" | "dots";
  level: AreaLevel;
  sized: boolean;
  format: Format;
  ghost: boolean;
  pointed: string | null;
  chosen: string | null;
  credit: string;
  onPoint: (key: string | null) => void;
  onRegion: (key: string) => void;
  onPlace: (place: Entry) => void;
};

// Our quiet map: the land around in the page's grey, Germany's regions a step darker with white borders, the data in
// the blue ramp, the region at the pointer or picked outlined in ink; a ghost is Germany alone, grey and breathing.
function CalmMap({ size: [width, height], regions, places, drawn, level, sized, format, ghost, pointed, chosen, credit, onPoint, onRegion, onPlace }: CalmProps) {
  const area = useMemo(() => areaOf(drawn === "dots" ? places.map((place) => place.at) : []), [drawn, places]);
  const layout = useMemo(() => layoutOf(area, width, height), [area, width, height]);
  const byKey = useMemo(() => new Map(regions.map((entry) => [entry.key, entry])), [regions]);
  const shapes = LEVELS[level];
  const largest = Math.max(0, ...regions.map((entry) => entry.value));
  const dots = useMemo<Dot[]>(() => {
    const placed = places.map((place) => {
      const [x, y] = layout.place(...place.at);
      return { key: place.key, label: place.label, value: place.value, rows: place.rows, x, y, atX: x, atY: y, radius: 0 };
    });
    return spread(placed, width, height, sized);
  }, [places, layout, width, height, sized]);
  const dotAt = (key: string) => dots.find((dot) => dot.key === key);
  const tipped = pointed ? (dotAt(pointed) ?? byKey.get(pointed)) : undefined;
  const tipAt: Pair | null = tipped ? ("radius" in tipped ? [tipped.x, tipped.y - tipped.radius - 4] : layout.place(...tipped.at)) : null;
  const outlined = [pointed, chosen].find((key) => key && byKey.has(key));

  return (
    <div className="relative shrink-0 overflow-hidden" style={{ width, height }} onPointerLeave={() => onPoint(null)}>
      <svg width={width} height={height} role="img" aria-label={regions.map((entry) => `${entry.label}: ${formatFigure(format, entry.value)}`).join(", ") || undefined} className="block">
        {!ghost && LAND.map((land) => <path key={land.id} d={layout.path(land.rings)} fillRule="evenodd" fill="var(--ui-ground)" fillOpacity={0.7} stroke="var(--ui-card)" strokeWidth={1} />)}
        {shapes.map((shape) => {
          const entry = byKey.get(shape.id);
          return (
            <path
              key={shape.id}
              d={layout.path(shape.rings)}
              fillRule="evenodd"
              fill={ghost ? "var(--ui-ghost)" : drawn === "areas" && entry ? areaTone(entry.value, largest) : "var(--ui-tint)"}
              stroke="var(--ui-card)"
              strokeWidth={level === "postcodes" ? 0.75 : 1}
              strokeLinejoin="round"
              className={cn(ghost && "ui-ghost", entry && "cursor-pointer")}
              onPointerEnter={() => entry && onPoint(entry.key)}
              onClick={() => entry && onRegion(entry.key)}
            />
          );
        })}
        {outlined && <path d={layout.path(shapes.find((shape) => shape.id === outlined)?.rings ?? [])} fill="none" stroke={colour.ink} strokeWidth={1.5} strokeLinejoin="round" className="pointer-events-none" />}
        {dots.map((dot) => {
          const many = !sized && dot.rows.length > 1;
          const on = dot.key === pointed;
          return (
            <g key={dot.key} className={cn("cursor-pointer transition-opacity duration-200", pointed && dotAt(pointed) && !on && "opacity-60")} onPointerEnter={() => onPoint(dot.key)} onClick={() => onPlace({ key: dot.key, label: dot.label, value: dot.value, rows: dot.rows, at: [0, 0] })}>
              {Math.hypot(dot.x - dot.atX, dot.y - dot.atY) > dot.radius + 2 && <line x1={dot.atX} y1={dot.atY} x2={dot.x} y2={dot.y} strokeWidth={1} stroke={colour.muted} />}
              <circle cx={dot.x} cy={dot.y} r={dot.radius + 2} fill="transparent" />
              <circle cx={dot.x} cy={dot.y} r={dot.radius} fill={many ? colour.deep : colour.now} stroke={on ? colour.ink : "var(--ui-card)"} strokeWidth={on ? 2 : 1.5} />
              {many && (
                <text x={dot.x} y={dot.y} textAnchor="middle" dominantBaseline="central" fill="var(--ui-card)" className="pointer-events-none text-[10px] font-semibold tabular-nums">
                  {dot.rows.length}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {tipped && tipAt && (
        <div role="tooltip" className="pointer-events-none absolute z-10 max-w-56 truncate rounded-control bg-(--ui-card) px-2.5 py-1.5 text-small text-(--ui-text) shadow-floating" style={{ left: Math.min(Math.max(tipAt[0], TIP_ROOM_PX), width - TIP_ROOM_PX), top: tipAt[1], transform: "translate(-50%, -100%)" }}>
          {tipped.label} · <span className={VALUE}>{formatFigure(format, tipped.value)}</span>
        </div>
      )}
      {credit && !ghost && <span className="pointer-events-none absolute bottom-0 left-0 text-[10px] text-(--ui-muted)">{credit}</span>}
    </div>
  );
}
