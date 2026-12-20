import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DeclaredTone } from "../api";
import { squarified, type Box } from "../lib/charts";
import { cn } from "../ui/cn";
import { TONE_TINTS, toneColour } from "../ui/tones";

export type MapTile = { id: string; label: string; group: string; value: number; note?: string; tone?: DeclaredTone; strong?: boolean };
export type TileLegend = { label: string; tone: DeclaredTone; strong?: boolean }[];

type Placed = Box & { tile: MapTile } | Box & { rest: MapTile[]; group: string };
type GroupBox = Box & { group: string; total: number; count: number; placed: Placed[] };

const HEAD = 26;
const GAP = 3;
// the smallest tile that still shows its name; smaller ones go into the group's „+n weitere“
const MIN_WIDTH = 100;
const MIN_HEIGHT = 44;

// The tiles of one group in its box: as many of the largest as fit with a readable size, the rest as one tile. The rest
// is drawn a little larger than it weighs (a quarter of the largest), only so it can be read; a rest of one is that tile.
function placeGroup(group: string, tiles: MapTile[], box: Box): Placed[] {
  const sorted = [...tiles].sort((one, other) => other.value - one.value);
  const sizes = sorted.map((tile) => Math.max(tile.value, 1e-6));
  for (let shown = sorted.length; shown >= 0; shown -= 1) {
    const rest = sizes.slice(shown).reduce((sum, value) => sum + value, 0);
    const values = rest > 0 ? [...sizes.slice(0, shown), Math.max(rest, (sizes[0] ?? 1) / 4)] : sizes.slice(0, shown);
    const rects = squarified(values, box);
    if (shown > 0 && rects.some((rect) => rect.width < MIN_WIDTH || rect.height < MIN_HEIGHT)) continue;
    return rects.map((rect, at) =>
      at < shown || shown === sorted.length - 1 ? { ...rect, tile: sorted[at] as MapTile } : { ...rect, rest: sorted.slice(shown), group },
    );
  }
  return [];
}

export function layoutTiles(tiles: MapTile[], width: number, height: number, zoom: string | null): GroupBox[] {
  const groups = new Map<string, MapTile[]>();
  for (const tile of tiles) if (!zoom || tile.group === zoom) groups.set(tile.group, [...(groups.get(tile.group) ?? []), tile]);
  const ordered = [...groups].map(([group, members]) => ({ group, members, total: members.reduce((sum, tile) => sum + Math.max(tile.value, 0), 0) })).sort((one, other) => other.total - one.total);
  const rects = squarified(ordered.map((one) => Math.max(one.total, 1e-6)), { x: 0, y: 0, width, height });
  return ordered.map((one, at) => {
    const rect = rects[at] as Box;
    const inner = { x: rect.x + GAP, y: rect.y + HEAD, width: Math.max(0, rect.width - 2 * GAP), height: Math.max(0, rect.height - HEAD - GAP) };
    return { ...rect, group: one.group, total: one.total, count: one.members.length, placed: placeGroup(one.group, one.members, inner) };
  });
}

// Many things at a glance: one box per group (as large as its things together), in it a tile per thing as large as its
// `value`, coloured by its `tone` (`strong`: filled). Tiles too small to read gather in „+n weitere“; a click on it or
// on the group's name zooms into the group. A click on a tile calls `onSelect` with its id; `sized` says in the legend
// what the size stands for.
export function TileMap({ tiles, onSelect, format = (value) => value.toLocaleString("de-DE"), legend, sized, height = 520, className }: { tiles: MapTile[]; onSelect?: (id: string) => void; format?: (value: number) => string; legend?: TileLegend; sized?: string; height?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1100);
  const [zoom, setZoom] = useState<string | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const groups = new Set(tiles.map((tile) => tile.group));
  const zoomed = zoom && groups.has(zoom) ? zoom : null;
  const boxes = useMemo(() => layoutTiles(tiles, width, height, zoomed), [tiles, width, height, zoomed]);
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {zoomed && (
        <button type="button" onClick={() => setZoom(null)} className="flex w-fit items-center gap-1.5 text-small font-medium text-[#1f4fd8] hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> Alle Gruppen
        </button>
      )}
      <div ref={ref} role="figure" aria-label={zoomed ? `Kacheln: ${zoomed}` : "Kacheln nach Gruppe"} className="relative" style={{ height }}>
        {tiles.length === 0 && <p className="absolute inset-0 flex items-center justify-center text-body text-ink-muted">Nichts gefunden.</p>}
        {boxes.map((box) => (
          <section key={box.group} aria-label={box.group} className="absolute rounded-[6px] bg-surface-sunken transition-all duration-500" style={{ left: box.x + 1, top: box.y + 1, width: Math.max(0, box.width - 2), height: Math.max(0, box.height - 2) }}>
            <button type="button" disabled={Boolean(zoomed)} onClick={() => setZoom(box.group)} className="flex h-[26px] w-full items-center gap-2 px-2 text-left text-small enabled:hover:text-[#1f4fd8]">
              <span className="truncate font-semibold text-ink">{box.group}</span>
              <span className="shrink-0 text-meta text-ink-muted">{format(box.total)} · {box.count}</span>
            </button>
          </section>
        ))}
        {boxes.flatMap((box) => box.placed).map((place) => {
          const style = { left: place.x + 1, top: place.y + 1, width: Math.max(0, place.width - 2), height: Math.max(0, place.height - 2) };
          if ("rest" in place) {
            const names = place.rest.map((tile) => tile.label).join(", ");
            return zoomed ? (
              <div key={`rest:${place.group}`} className="absolute flex flex-wrap content-start gap-1 overflow-auto rounded-[4px] border border-dashed border-hairline bg-surface-raised p-1.5 transition-all duration-500" style={style}>
                {place.rest.map((tile) => (
                  <button key={tile.id} type="button" onClick={() => onSelect?.(tile.id)} className={cn("rounded-full px-2 py-0.5 text-meta hover:underline", TONE_TINTS[tile.tone ?? "gray"])}>{tile.label}</button>
                ))}
              </div>
            ) : (
              <button key={`rest:${place.group}`} type="button" title={names} onClick={() => setZoom(place.group)} className="absolute flex flex-col justify-center overflow-hidden rounded-[4px] border border-dashed border-ink-faint bg-surface-raised px-2 text-left text-small text-ink-muted transition-all duration-500 hover:text-ink" style={style}>
                <span className="font-semibold">+{place.rest.length} weitere</span>
                {place.height > 50 && <span className="line-clamp-2 text-meta">{names}</span>}
              </button>
            );
          }
          const { tile } = place;
          const strong = tile.strong && tile.tone;
          return (
            <button
              key={tile.id}
              type="button"
              onClick={() => onSelect?.(tile.id)}
              aria-label={[tile.label, format(tile.value), tile.note].filter(Boolean).join(" · ")}
              className={cn("absolute flex flex-col items-start overflow-hidden rounded-[4px] px-2.5 py-2 text-left transition-all duration-500 hover:shadow-[0_4px_14px_rgba(11,27,46,0.18)] hover:ring-2 hover:ring-[#0b1b2e]/30", strong ? "text-white" : TONE_TINTS[tile.tone ?? "gray"])}
              style={{ ...style, background: strong ? toneColour(tile.tone as DeclaredTone) : undefined }}
            >
              <span className="line-clamp-2 text-small font-semibold leading-tight">{tile.label}</span>
              {place.height >= 58 && <span className="mt-0.5 text-meta opacity-80">{format(tile.value)}</span>}
              {tile.note && place.height >= 76 && <span className="mt-auto line-clamp-1 text-meta font-medium">{tile.note}</span>}
            </button>
          );
        })}
      </div>
      {legend && (
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-ink-muted">
          {legend.map((entry) => (
            <li key={entry.label} className="flex items-center gap-1.5">
              <span className={cn("size-3 rounded-[3px]", !entry.strong && TONE_TINTS[entry.tone])} style={entry.strong ? { background: toneColour(entry.tone) } : undefined} aria-hidden />
              {entry.label}
            </li>
          ))}
          {sized && <li>Größe: {sized}</li>}
        </ul>
      )}
    </div>
  );
}
