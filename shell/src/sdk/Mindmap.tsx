import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DeclaredTone } from "../api";
import { cn } from "../ui/cn";
import { toneColour } from "../ui/tones";

// How sure a node or a link is: proven (solid), a guess still to check (dashed), or a chance (blue, moving).
export type Certainty = "proven" | "guess" | "chance";
export type MapNode = { id: string; label: string; note?: string; group?: string; tone?: DeclaredTone; certainty?: Certainty; icon?: ReactNode };
// `weight` (0 to 1) draws the line thicker; `rank` puts what matters most on the inner ring first (else `weight`)
export type MapLink = { from: string; to: string; label?: string; certainty?: Certainty; weight?: number; rank?: number };
export type Legend = { label: string; certainty?: Certainty; tone?: DeclaredTone }[];

type Placed = { node: MapNode; ring: 0 | 1 | 2; x: number; y: number; more: number };
type Sector = { group: string; from: number; to: number; x: number; y: number };

const CHANCE = "#1f4fd8";
const GROUP_GAP = 0.9;
const CHILD_WEIGHT = 0.55;
const START = -Math.PI / 2;

const neighbours = (links: MapLink[]) => {
  const near = new Map<string, { id: string; weight: number }[]>();
  for (const link of links) {
    const weight = link.rank ?? link.weight ?? 0;
    near.set(link.from, [...(near.get(link.from) ?? []), { id: link.to, weight }]);
    near.set(link.to, [...(near.get(link.to) ?? []), { id: link.from, weight }]);
  }
  for (const list of near.values()) list.sort((one, other) => other.weight - one.weight);
  return near;
};

// The focus in the middle, what touches it on an inner ring grouped by `group`, what touches those on an outer ring
// beside its parent. Each inner node gets a share of the circle by how much hangs on it, so branches do not cross.
export function layoutMindmap(nodes: MapNode[], links: MapLink[], focus: string, size: { width: number; height: number }, limit: number, branch: number) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const near = neighbours(links);
  const centre = byId.get(focus);
  if (!centre) return { placed: [] as Placed[], sectors: [] as Sector[] };
  const taken = new Set([focus]);
  const inner = (near.get(focus) ?? []).filter((one) => byId.has(one.id) && !taken.has(one.id) && (taken.add(one.id), true)).slice(0, limit);
  const groups = [...new Set(inner.map((one) => byId.get(one.id)?.group ?? ""))];
  inner.sort((one, other) => groups.indexOf(byId.get(one.id)?.group ?? "") - groups.indexOf(byId.get(other.id)?.group ?? ""));
  const children = new Map(
    inner.map((one) => {
      const found = (near.get(one.id) ?? []).filter((next) => byId.has(next.id) && !taken.has(next.id));
      const kept = found.slice(0, branch);
      for (const next of kept) taken.add(next.id);
      return [one.id, { kept: kept.map((next) => next.id), more: found.length - kept.length }];
    }),
  );
  const share = (id: string) => 1 + CHILD_WEIGHT * (children.get(id)?.kept.length ?? 0);
  const total = inner.reduce((sum, one) => sum + share(one.id), 0) + (groups.length > 1 ? GROUP_GAP * groups.length : 0);
  const step = (2 * Math.PI) / Math.max(total, 1);
  const { width, height } = size;
  const at = (angle: number, rx: number, ry: number) => ({ x: width / 2 + Math.cos(angle) * rx, y: height / 2 + Math.sin(angle) * ry });
  const placed: Placed[] = [{ node: centre, ring: 0, x: width / 2, y: height / 2, more: 0 }];
  const sectors: Sector[] = [];
  let angle = START + (groups.length > 1 ? (GROUP_GAP * step) / 2 : 0);
  let group: string | null = null;
  for (const one of inner) {
    const node = byId.get(one.id) as MapNode;
    if (group !== null && node.group !== group) angle += GROUP_GAP * step;
    // a group's name stands in the gap before its first node, on the inner ring
    if (node.group !== group) sectors.push({ group: node.group ?? "", from: angle, to: angle, ...at(angle - (GROUP_GAP * step) / 2, width * 0.3, height * 0.32) });
    group = node.group ?? "";
    const sector = share(one.id) * step;
    const middle = angle + sector / 2;
    const { kept, more } = children.get(one.id) ?? { kept: [], more: 0 };
    placed.push({ node, ring: 1, ...at(middle, width * 0.3, height * 0.32), more });
    kept.forEach((id, index) => {
      const spread = sector * 0.92;
      const child = middle - spread / 2 + ((index + 0.5) * spread) / kept.length;
      placed.push({ node: byId.get(id) as MapNode, ring: 2, ...at(child, width * 0.44, height * 0.44), more: 0 });
    });
    angle += sector;
    (sectors.at(-1) as Sector).to = angle;
  }
  // the group names take room too, so nodes keep clear of them
  const names: Placed[] = (sectors.length > 1 ? sectors : []).map((sector) => ({ node: { id: `group:${sector.group}`, label: sector.group }, ring: 2, x: sector.x, y: sector.y, more: 0 }));
  separate([...placed, ...names], width, height);
  sectors.forEach((sector, index) => Object.assign(sector, { x: names[index]?.x, y: names[index]?.y }));
  return { placed, sectors: sectors.length > 1 ? sectors : [] };
}

// The room a node takes (its box with a little air), by ring.
const BOX = [
  { width: 240, height: 72 },
  { width: 168, height: 54 },
  { width: 140, height: 38 },
] as const;
const ROUNDS = 300;
const PAD = 12;

// Pushes overlapping boxes apart, a little each round, the middle staying put, all inside the frame.
function separate(placed: Placed[], width: number, height: number) {
  for (let round = 0; round < ROUNDS; round++) {
    let moved = false;
    for (let one = 0; one < placed.length; one++) {
      for (let other = one + 1; other < placed.length; other++) {
        const [a, b] = [placed[one] as Placed, placed[other] as Placed];
        const overlapX = (BOX[a.ring].width + BOX[b.ring].width) / 2 - Math.abs(a.x - b.x);
        const overlapY = (BOX[a.ring].height + BOX[b.ring].height) / 2 - Math.abs(a.y - b.y);
        if (overlapX <= 0 || overlapY <= 0) continue;
        moved = true;
        // apart along the line between them (so one at the frame's edge still gets out sideways), the middle never moves
        const dx = b.x - a.x || 1;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        const push = Math.min(overlapX, overlapY) / 2 + 1;
        const [moveA, moveB] = a.ring === 0 ? [0, 2] : b.ring === 0 ? [2, 0] : [1, 1];
        a.x -= (dx / length) * push * moveA;
        a.y -= (dy / length) * push * moveA;
        b.x += (dx / length) * push * moveB;
        b.y += (dy / length) * push * moveB;
      }
    }
    for (const one of placed) {
      if (one.ring === 0) continue;
      one.x = Math.min(Math.max(one.x, BOX[one.ring].width / 2 + PAD), width - BOX[one.ring].width / 2 - PAD);
      one.y = Math.min(Math.max(one.y, BOX[one.ring].height / 2 + PAD), height - BOX[one.ring].height / 2 - PAD);
    }
    if (!moved) return;
  }
}

function useSize<T extends HTMLElement>(height: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(960);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, size: { width, height } };
}

const stroke = (certainty: Certainty | undefined, tone: DeclaredTone | undefined) => (certainty === "chance" ? CHANCE : tone ? toneColour(tone) : "#9aa1ad");

const NODE_LOOK: Record<Certainty, string> = {
  proven: "border-solid border-[#c9c6be] bg-surface-raised",
  guess: "border-dashed border-[#1f4fd8]/60 bg-surface-raised",
  chance: "border-solid border-[#1f4fd8] bg-[#eef2fd]",
};

// A mind map of how things hang together, one of them in the middle. A click on a node calls `onFocus` with its id;
// the screen puts it in the middle (the map moves there) and shows what it knows about it beside. `legend` explains
// the lines; `limit` inner nodes at most, `branch` outer ones per inner node, the rest counted as „+n“.
export function Mindmap({ nodes, links, focus, onFocus, selected, legend, height = 560, limit = 12, branch = 3, className }: { nodes: MapNode[]; links: MapLink[]; focus: string; onFocus: (id: string) => void; selected?: string; legend?: Legend; height?: number; limit?: number; branch?: number; className?: string }) {
  const { ref, size } = useSize<HTMLDivElement>(height);
  const { placed, sectors } = useMemo(() => layoutMindmap(nodes, links, focus, size, limit, branch), [nodes, links, focus, size, limit, branch]);
  const [hover, setHover] = useState<string | null>(null);
  const where = new Map(placed.map((one) => [one.node.id, one]));
  const shown = links.filter((link) => where.has(link.from) && where.has(link.to) && (link.from === focus || link.to === focus || where.get(link.from)?.ring !== where.get(link.to)?.ring));
  const lit = (link: MapLink) => !hover || link.from === hover || link.to === hover;
  return (
    <div className={cn("flex flex-col gap-2", className)}>
    <div ref={ref} role="figure" aria-label={`Mindmap um ${where.get(focus)?.node.label ?? ""}`} className="relative overflow-hidden rounded-card border border-hairline bg-[radial-gradient(circle,#e4e2dc_1px,transparent_1px)] [background-size:18px_18px]" style={{ height }}>
      <svg className="pointer-events-none absolute inset-0" width={size.width} height={height} aria-hidden>
        {shown.map((link) => {
          const from = where.get(link.from) as Placed;
          const to = where.get(link.to) as Placed;
          const [x1, y1, x2, y2] = [from.x, from.y, to.x, to.y];
          // a gentle bend away from the middle, so lines to the same node fan out
          const bend = 0.12;
          const cx = (x1 + x2) / 2 - (y2 - y1) * bend;
          const cy = (y1 + y2) / 2 + (x2 - x1) * bend;
          const tone = (to.ring > from.ring ? to : from).node.tone;
          const width = 1.5 + Math.min(link.weight ?? 0, 1) * 4;
          return (
            <g key={`${link.from}>${link.to}`} className="transition-opacity duration-300" opacity={lit(link) ? 1 : 0.15}>
              <path d={`M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`} fill="none" stroke={stroke(link.certainty, tone)} strokeWidth={width} strokeLinecap="round" strokeDasharray={link.certainty && link.certainty !== "proven" ? "6 6" : undefined} className={link.certainty === "chance" ? "animate-[dash_1.2s_linear_infinite]" : undefined} />
              {link.label && (hover === link.from || hover === link.to) && (
                <text x={(x1 + 2 * cx + x2) / 4} y={(y1 + 2 * cy + y2) / 4 - 6} textAnchor="middle" className="fill-ink-muted text-[11px]" paintOrder="stroke" stroke="#fafaf7" strokeWidth={4}>
                  {link.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {placed.map(({ node, ring, x, y, more }) => (
        <button
          key={node.id}
          type="button"
          onClick={() => onFocus(node.id)}
          onMouseEnter={() => setHover(node.id)}
          onMouseLeave={() => setHover(null)}
          aria-current={node.id === focus ? "true" : undefined}
          className={cn(
            "absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-control border text-center shadow-[0_1px_2px_rgba(11,27,46,0.06)] transition-[left,top,transform,opacity] duration-500 ease-out hover:z-20 hover:scale-105",
            ring === 0 ? "z-10 w-56 rounded-[18px] border-transparent bg-[#0b1b2e] px-5 py-3 text-white shadow-[0_8px_24px_rgba(11,27,46,0.25)]" : NODE_LOOK[node.certainty ?? "proven"],
            ring === 1 && "w-40 px-3 py-2",
            ring === 2 && "w-32 px-2.5 py-1.5",
            node.id === selected && ring !== 0 && "ring-2 ring-[#1f4fd8] ring-offset-2",
            hover && hover !== node.id && !links.some((link) => (link.from === hover && link.to === node.id) || (link.to === hover && link.from === node.id)) && "opacity-40",
          )}
          style={{ left: x, top: y }}
        >
          <span className={cn("flex items-center gap-1.5 font-semibold leading-tight", ring === 0 ? "text-body" : ring === 1 ? "text-small text-ink" : "text-meta text-ink")}>
            {node.tone && ring !== 0 && <span className="size-2 shrink-0 rounded-full" style={{ background: node.certainty === "chance" ? CHANCE : toneColour(node.tone) }} aria-hidden />}
            {node.icon}
            <span className="line-clamp-2">{node.label}</span>
          </span>
          {node.note && ring !== 2 && <span className={cn("mt-0.5 line-clamp-2 text-meta leading-snug", ring === 0 ? "text-white/70" : "text-ink-muted")}>{node.note}</span>}
          {more > 0 && <span className="mt-0.5 text-meta text-ink-faint">+{more}</span>}
        </button>
      ))}
      {sectors.map((sector) => (
            <span key={sector.group} className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-surface/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted transition-[left,top] duration-500" style={{ left: sector.x, top: sector.y }}>
              {sector.group}
            </span>
      ))}
    </div>
      {legend && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-meta text-ink-muted">
          {legend.map((one) => (
            <li key={one.label} className="flex items-center gap-1.5">
              <svg width="22" height="6" aria-hidden>
                <line x1="1" y1="3" x2="21" y2="3" stroke={stroke(one.certainty, one.tone)} strokeWidth="2" strokeDasharray={one.certainty && one.certainty !== "proven" ? "4 3" : undefined} />
              </svg>
              {one.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
