import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DeclaredTone } from "../api";
import { cn } from "../ui/cn";
import { toneColour } from "../ui/tones";
import type { Certainty } from "./Mindmap";

// `empty`: what a stage without a single box says instead, as plain text: nothing to click, nothing like a box
export type ChainStage = { key: string; label: string; empty?: string };
// `badge`: a short word on the box (Chance, Kunde); `inert`: a box that is no link (it shows, a click does nothing)
export type ChainNode = { id: string; stage: string; label: string; note?: string; tone?: DeclaredTone; certainty?: Certainty; icon?: ReactNode; badge?: string; inert?: boolean };
export type ChainFlow = { from: string; to: string; value?: number; certainty?: Certainty; label?: string };

type Box = { node: ChainNode; x: number; y: number; height: number; value: number };

const MIN_HEIGHT = 60;
const MAX_BAND = 50;
const GAP = 10;
const HEAD = 34;
const CHANCE = "#1f4fd8";
// the least room between two columns for the bands; with less the chain scrolls sideways
const MIN_GAP = 40;
// boxes narrow from 188 to 150 px before the chain scrolls sideways
const NODE_WIDTH = 188;
const NARROWEST = 150;
const boxWidth = (stages: number, width: number) => Math.max(NARROWEST, Math.min(NODE_WIDTH, (width - (stages - 1) * MIN_GAP) / Math.max(stages, 1)));

// Columns by stage; a node as tall as what flows through it (at least a line of text), the nodes of a column in the
// order of what feeds them, so bands cross as little as they can.
export function layoutChain(stages: ChainStage[], nodes: ChainNode[], flows: ChainFlow[], width: number) {
  const through = new Map<string, number>();
  const into = new Map<string, number>();
  const out = new Map<string, number>();
  for (const flow of flows) {
    out.set(flow.from, (out.get(flow.from) ?? 0) + (flow.value ?? 0));
    into.set(flow.to, (into.get(flow.to) ?? 0) + (flow.value ?? 0));
  }
  for (const node of nodes) through.set(node.id, Math.max(into.get(node.id) ?? 0, out.get(node.id) ?? 0));
  const largest = Math.max(1, ...through.values());
  const scale = MAX_BAND / largest;
  const box = boxWidth(stages.length, width);
  const columnX = (index: number) => (stages.length < 2 ? 0 : (index * (width - box)) / (stages.length - 1));
  const boxes = new Map<string, Box>();
  let bottom = HEAD;
  stages.forEach((stage, index) => {
    const column = nodes.filter((node) => node.stage === stage.key);
    const feeder = (node: ChainNode) => {
      const ys = flows.filter((flow) => flow.to === node.id && boxes.has(flow.from)).map((flow) => (boxes.get(flow.from) as Box).y);
      return ys.length ? ys.reduce((sum, y) => sum + y, 0) / ys.length : Number.POSITIVE_INFINITY;
    };
    if (index > 0) column.sort((one, other) => feeder(one) - feeder(other));
    let y = HEAD;
    for (const node of column) {
      const value = through.get(node.id) ?? 0;
      const height = Math.max(MIN_HEIGHT, value * scale + 16);
      boxes.set(node.id, { node, x: columnX(index), y, height, value });
      y += height + GAP;
    }
    bottom = Math.max(bottom, y);
  });
  return { boxes, scale, height: bottom };
}

const fill = (flow: ChainFlow, tone: DeclaredTone | undefined) => (flow.certainty === "chance" ? CHANCE : tone ? toneColour(tone) : "#9aa1ad");

const BOX_LOOK: Record<Certainty, string> = {
  proven: "border-solid border-[#c9c6be] bg-surface-raised",
  guess: "border-dashed border-[#1f4fd8]/60 bg-surface-raised",
  chance: "border-solid border-[#1f4fd8] bg-[#eef2fd]",
};

// A process from left to right: the stages as numbered steps on top, each thing as a box in its stage's column, what
// goes from one to the next as a band as wide as its `value` (in `unit`). A flow without a value is a line, dashed for
// a guess or a chance. A click on a box calls `onSelect` with its id. `focus` is the thing the chain is about, dark.
export function Chain({ stages, nodes, flows, focus, selected, onSelect, unit = "", className }: { stages: ChainStage[]; nodes: ChainNode[]; flows: ChainFlow[]; focus?: string; selected?: string; onSelect?: (id: string) => void; unit?: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1100);
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const box = boxWidth(stages.length, width);
  const wide = Math.max(width, stages.length * box + (stages.length - 1) * MIN_GAP);
  const { boxes, scale, height } = layoutChain(stages, nodes, flows, wide);
  // where the next band leaves a box (right edge) and enters one (left edge), from the top down
  const leaving = new Map<string, number>();
  const entering = new Map<string, number>();
  const lit = (flow: ChainFlow) => !hover || flow.from === hover || flow.to === hover;
  const amount = (value: number) => `${value.toLocaleString("de-DE", { maximumFractionDigits: 0 })}${unit ? ` ${unit}` : ""}`;
  return (
    <div ref={ref} className={cn("overflow-x-auto", className)}>
    <div role="figure" aria-label={`Kette: ${stages.map((stage) => stage.label).join(" → ")}`} className="relative" style={{ height, width: wide }}>
      <ol className="absolute inset-x-0 top-0 flex">
        {stages.map((stage, index) => (
          <li key={stage.key} className="absolute flex items-center gap-2 text-small font-semibold text-ink" style={{ left: (index * (wide - box)) / Math.max(stages.length - 1, 1), width: box }}>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[#0b1b2e] text-meta text-white">{index + 1}</span>
            <span className="truncate">{stage.label}</span>
          </li>
        ))}
      </ol>
      <svg className="pointer-events-none absolute inset-0" width={wide} height={height} aria-hidden>
        {flows.map((flow) => {
          const from = boxes.get(flow.from);
          const to = boxes.get(flow.to);
          if (!from || !to) return null;
          const band = flow.value ? Math.max(2, flow.value * scale) : 0;
          const top1 = from.y + 8 + (leaving.get(flow.from) ?? 0);
          const top2 = to.y + 8 + (entering.get(flow.to) ?? 0);
          leaving.set(flow.from, (leaving.get(flow.from) ?? 0) + band);
          entering.set(flow.to, (entering.get(flow.to) ?? 0) + band);
          const x1 = from.x + box;
          const x2 = to.x;
          const middle = (x1 + x2) / 2;
          const tone = to.node.tone ?? from.node.tone;
          const opacity = lit(flow) ? 1 : 0.15;
          if (!band || (flow.certainty && flow.certainty !== "proven")) {
            const y1 = band ? top1 + band / 2 : from.y + from.height / 2;
            const y2 = band ? top2 + band / 2 : to.y + to.height / 2;
            return (
              <g key={`${flow.from}>${flow.to}`} opacity={opacity} className="transition-opacity duration-300">
                <path d={`M ${x1} ${y1} C ${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`} fill="none" stroke={fill(flow, tone)} strokeWidth={2} strokeDasharray={flow.certainty && flow.certainty !== "proven" ? "6 6" : undefined} className={flow.certainty === "chance" ? "animate-[dash_1.2s_linear_infinite]" : undefined} />
                {flow.label && (hover === flow.from || hover === flow.to) && <text x={middle} y={(y1 + y2) / 2 - 6} textAnchor="middle" className="fill-ink-muted text-[11px]" paintOrder="stroke" stroke="#fafaf7" strokeWidth={4}>{flow.label}</text>}
              </g>
            );
          }
          const path = `M ${x1} ${top1} C ${middle} ${top1} ${middle} ${top2} ${x2} ${top2} L ${x2} ${top2 + band} C ${middle} ${top2 + band} ${middle} ${top1 + band} ${x1} ${top1 + band} Z`;
          return (
            <g key={`${flow.from}>${flow.to}`} opacity={opacity} className="transition-opacity duration-300">
              <path d={path} fill={fill(flow, tone)} fillOpacity={0.28} />
              {/* at the band's start, where bands of one box lie side by side and never cross */}
              {band >= 14 && <text x={x1 + 8} y={top1 + band / 2 + 4} className="fill-ink text-[11px] font-semibold" paintOrder="stroke" stroke="#fafaf7" strokeWidth={3}>{flow.label ?? amount(flow.value ?? 0)}</text>}
            </g>
          );
        })}
      </svg>
      {stages.map((stage, index) =>
        stage.empty && !nodes.some((node) => node.stage === stage.key) ? (
          <p key={`empty:${stage.key}`} className="absolute px-1 text-meta italic leading-snug text-ink-faint" style={{ left: (index * (wide - box)) / Math.max(stages.length - 1, 1), top: HEAD + 4, width: box }}>
            {stage.empty}
          </p>
        ) : null,
      )}
      {[...boxes.values()].map(({ node, x, y, height: tall, value }) => {
        const centre = node.id === focus;
        const Tag = node.inert ? "div" : "button";
        return (
          <Tag
            key={node.id}
            {...(node.inert ? {} : { type: "button" as const, onClick: () => onSelect?.(node.id) })}
            onMouseEnter={() => setHover(node.id)}
            onMouseLeave={() => setHover(null)}
            className={cn(
              "absolute flex flex-col justify-center overflow-hidden rounded-control border border-l-4 px-3 py-1.5 text-left transition-[opacity,box-shadow] duration-300",
              centre ? "border-[#0b1b2e] bg-[#0b1b2e] text-white" : BOX_LOOK[node.certainty ?? "proven"],
              !node.inert && "hover:shadow-[0_4px_14px_rgba(11,27,46,0.12)]",
              node.id === selected && "ring-2 ring-[#1f4fd8] ring-offset-2",
              hover && hover !== node.id && !flows.some((flow) => (flow.from === hover && flow.to === node.id) || (flow.to === hover && flow.from === node.id)) && "opacity-40",
            )}
            style={{ left: x, top: y, width: box, height: tall, borderLeftColor: centre ? undefined : node.certainty === "chance" ? CHANCE : node.tone ? toneColour(node.tone) : undefined }}
          >
            {node.badge && <span className={cn("absolute right-1.5 top-1 rounded-full px-1.5 text-[10px] font-semibold leading-4", node.certainty === "chance" ? "bg-[#1f4fd8] text-white" : "bg-surface-sunken text-ink-muted")}>{node.badge}</span>}
            <span title={node.label} className={cn("flex items-center gap-1.5 text-small font-semibold leading-tight", centre ? "text-white" : "text-ink", node.badge && "pr-12")}>
              {node.icon}
              <span className="line-clamp-2">{node.label}</span>
            </span>
            {node.note && <span className={cn("line-clamp-1 text-meta leading-snug", centre ? "text-white/75" : "text-ink-muted")}>{node.note}</span>}
            {value > 0 && tall > 60 && !centre && !node.note?.startsWith(amount(value)) && <span className={cn("mt-0.5 text-meta font-semibold", centre ? "text-white" : "text-ink-body")}>{amount(value)}</span>}
          </Tag>
        );
      })}
    </div>
    </div>
  );
}
