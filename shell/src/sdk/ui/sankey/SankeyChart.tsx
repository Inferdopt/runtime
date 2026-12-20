import { createElement, useState } from "react";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { AllList, AllSheet } from "../More";
import { EmptyPicture, PICTURE, useBox, valueOf } from "../plot/plot";
import { nameOf, shareOf } from "../ranked";
import { colour, formatFigure, STRONG, type Format, type Row } from "../style";

export type SankeyChartProps = {
  // one to four words („Woher Aufträge kommen“)
  title: string;
  // the rows, each flowing from its `from` value to its `to` value (and on to `then`); while they are not there yet
  // (`undefined`) the chart is a ghost
  rows: Row[] | undefined;
  // the key on the left, where it comes from („quelle“)
  from: string;
  // the key beside it, where it flows („leistung“)
  to: string;
  // a third key on the right, where it flows on („ergebnis“). Default: none
  then?: string;
  // the key of each row's figure; a row without it counts once. Default: `count`
  value?: string;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // what the (i) explains: what flows, over which time
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

type Flow = { from: string; to: string; value: number };
type Node = { id: string; label: string; column: number; value: number; y: number; height: number };
type Placed = Flow & { fromY: number; toY: number; thickness: number };

// a column shows its six largest values and the rest as one
const MOST_NODES = 7;
const GAP = 10;
const NODE_PX = 8;
// the ribbons' own width, stretched to the card's
const SPAN = 1000;
// a value's name stands beside its node where node and gap are this tall (px)
const NAMED_PX = 15;
// the share of the room between two columns a name may take
const NAME_ROOM = 0.45;
const SWEEPS = 6;
const REST = "Sonstige";
// a ghost's flows, fixed so it never hints at real figures
const GHOST: Flow[] = [
  { from: "0:a", to: "1:a", value: 5 },
  { from: "0:a", to: "1:b", value: 2 },
  { from: "0:b", to: "1:a", value: 2 },
  { from: "0:b", to: "1:c", value: 2 },
  { from: "0:c", to: "1:b", value: 3 },
  { from: "0:c", to: "1:c", value: 1 },
];

// How rows spread from the values of one key over those of a second (and third), ribbons as wide as their figure
// (ported from feat/app-ui-kit, components/core/sankey/Sankey.tsx): the largest flow strong and named in the
// statement, the others pale; a flow's or a value's figure at the pointer or a tap.
export function SankeyChart({ title, rows, from, to, then, value = "count", format = value === "count" ? "count" : "number", info, ghost: asked = false }: SankeyChartProps) {
  const ghost = asked || !rows;
  const { box, height } = useBox<HTMLDivElement>();
  const [pointed, setPointed] = useState<string | null>(null);
  const [all, setAll] = useState<number | null>(null);
  const keys = then ? [from, to, then] : [from, to];
  const { flows, totals } = ghost ? { flows: GHOST, totals: [] } : flowsOf(rows ?? [], keys, value);
  if (!ghost && !flows.length)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const columns = ghost ? 2 : keys.length;
  const { nodes, placed } = layoutOf(flows, columns, height);
  const total = flows.filter((flow) => flow.from.startsWith("0:")).reduce((sum, flow) => sum + flow.value, 0);
  const nameOfNode = (id: string) => id.slice(id.indexOf(":") + 1);
  const at = (column: number) => column / Math.max(1, columns - 1);
  const largest = placed.reduce<Placed | undefined>((best, flow) => (!best || flow.value > best.value ? flow : best), undefined);
  const link = pointed?.startsWith("link:") ? placed[Number(pointed.slice(5))] : undefined;
  const node = nodes.find((one) => one.id === pointed);
  const flowWords = (flow: Flow) => `${nameOfNode(flow.from)} → ${nameOfNode(flow.to)}`;
  const shown = link ?? (node ? null : largest);
  const statement = node ? (
    <>
      {`${node.label}: `}
      <span className={STRONG}>{formatFigure(format, node.value)}</span>
      {` · ${shareOf(node.value, total)}`}
    </>
  ) : (
    shown && (
      <>
        {`${link ? "" : "Am meisten: "}${flowWords(shown)} · `}
        <span className={STRONG}>{formatFigure(format, shown.value)}</span>
      </>
    )
  );
  const lit = (flow: Flow, index: number) => pointed === `link:${index}` || pointed === flow.from || pointed === flow.to;
  const strongNode = (id: string) => !pointed && (largest?.from === id || largest?.to === id);
  return (
    <Card title={title} statement={statement ?? ""} info={info} ghost={ghost}>
      <div ref={box} role="img" aria-label={ghost ? undefined : placed.map((flow) => `${flowWords(flow)}: ${formatFigure(format, flow.value)}`).join(", ")} className={cn(PICTURE, "relative")} onPointerLeave={() => setPointed(null)}>
        {height > 0 && (
          <svg viewBox={`0 0 ${SPAN} ${height}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            <g className={cn(ghost && "ui-ghost")}>
            {placed.map((flow, index) => {
              const [x0, x1] = [at(Number(flow.from.split(":")[0])) * SPAN, at(Number(flow.to.split(":")[0])) * SPAN];
              const middle = (x0 + x1) / 2;
              const [top0, top1, bottom0, bottom1] = [flow.fromY, flow.toY, flow.fromY + flow.thickness, flow.toY + flow.thickness];
              const opacity = ghost ? 0.6 : lit(flow, index) ? 0.36 : pointed ? 0.07 : flow === largest ? 0.32 : 0.14;
              return (
                <path
                  key={`${flow.from}-${flow.to}`}
                  d={`M${x0} ${top0}C${middle} ${top0} ${middle} ${top1} ${x1} ${top1}L${x1} ${bottom1}C${middle} ${bottom1} ${middle} ${bottom0} ${x0} ${bottom0}Z`}
                  fill={ghost ? "var(--ui-ghost)" : colour.now}
                  fillOpacity={opacity}
                  onPointerEnter={() => !ghost && setPointed(`link:${index}`)}
                  onPointerDown={() => !ghost && setPointed(`link:${index}`)}
                  className="transition-[fill-opacity] duration-200"
                />
              );
            })}
            </g>
          </svg>
        )}
        {nodes.map((one) => {
          const share = at(one.column);
          const last = one.column === columns - 1;
          const named = !ghost && (one.height + GAP >= NAMED_PX || pointed === one.id);
          const room = `calc(${(100 / Math.max(1, columns - 1)) * NAME_ROOM}% - ${NODE_PX}px)`;
          // the rest of a column says how many values it holds, and a tap on it opens them all
          const folded = one.label === REST ? Math.max(0, (totals[one.column]?.length ?? 0) - (MOST_NODES - 1)) : 0;
          return (
            <span key={one.id} onPointerEnter={() => !ghost && setPointed(one.id)} onPointerDown={() => !ghost && setPointed(one.id)}>
              <span
                className={cn("absolute rounded-[2px] transition-colors duration-200", ghost && "ui-ghost")}
                style={{ left: `calc(${share * 100}% - ${share * NODE_PX}px)`, top: one.y, width: NODE_PX, height: Math.max(1, one.height), background: ghost ? undefined : strongNode(one.id) ? colour.now : pointed === one.id ? colour.pointed : colour.past }}
              />
              {named &&
                createElement(
                  folded ? "button" : "span",
                  {
                    ...(folded ? { type: "button", onClick: () => setAll(one.column) } : {}),
                    className: cn("absolute -translate-y-1/2 truncate text-small", pointed === one.id ? "text-(--ui-ink)" : "text-(--ui-text)", last && "text-right", folded > 0 && "cursor-pointer hover:text-(--ui-ink)"),
                    style: { top: one.y + one.height / 2, maxWidth: room, ...(last ? { right: NODE_PX + 6 } : { left: `calc(${share * 100}% - ${share * NODE_PX}px + ${NODE_PX + 6}px)` }) },
                  },
                  folded ? `+${folded} weitere` : one.label,
                )}
            </span>
          );
        })}
      </div>
      {all !== null && (
        <AllSheet title={title} onClose={() => setAll(null)}>
          <AllList items={(totals[all] ?? []).map(([word, figure]) => ({ key: word, label: word, figure: formatFigure(format, figure) }))} />
        </AllSheet>
      )}
    </Card>
  );
}

// The flows from each column's values to the next column's: a column's six largest values keep their name, the rest
// flow as one („Sonstige“, named „+N weitere“ where it folds values).
function flowsOf(rows: Row[], keys: string[], value: string): { flows: Flow[]; totals: [string, number][][] } {
  // each column's values with their figures, the largest first
  const totals = keys.map((key) => {
    const sums = new Map<string, number>();
    for (const row of rows) sums.set(nameOf(row, key), (sums.get(nameOf(row, key)) ?? 0) + valueOf(row, value));
    return [...sums].sort((left, right) => right[1] - left[1]);
  });
  const kept = totals.map((ranked) => new Set((ranked.length > MOST_NODES ? ranked.slice(0, MOST_NODES - 1) : ranked).map(([word]) => word)));
  const nodeOf = (row: Row, column: number) => {
    const word = nameOf(row, keys[column] ?? "");
    return `${column}:${kept[column]?.has(word) ? word : REST}`;
  };
  const flows = new Map<string, Flow>();
  for (const row of rows) {
    for (let column = 0; column + 1 < keys.length; column += 1) {
      const [start, end] = [nodeOf(row, column), nodeOf(row, column + 1)];
      const flow = flows.get(`${start}\u0001${end}`) ?? { from: start, to: end, value: 0 };
      flow.value += valueOf(row, value);
      flows.set(`${start}\u0001${end}`, flow);
    }
  }
  return { flows: [...flows.values()].filter((flow) => flow.value > 0), totals };
}

// Nodes as tall as what passes them, stacked per column in the order that crosses the fewest ribbons (a few sweeps of
// each node to the weighted middle of its neighbours), and each ribbon's ends on its two nodes.
function layoutOf(flows: Flow[], columns: number, height: number): { nodes: Node[]; placed: Placed[] } {
  if (height <= 0) return { nodes: [], placed: [] };
  const [incoming, outgoing] = [new Map<string, number>(), new Map<string, number>()];
  for (const flow of flows) {
    outgoing.set(flow.from, (outgoing.get(flow.from) ?? 0) + flow.value);
    incoming.set(flow.to, (incoming.get(flow.to) ?? 0) + flow.value);
  }
  const sizeOf = (id: string) => Math.max(incoming.get(id) ?? 0, outgoing.get(id) ?? 0);
  const ids = [...new Set(flows.flatMap((flow) => [flow.from, flow.to]))];
  const stacks = Array.from({ length: columns }, (_, column) => ids.filter((id) => id.startsWith(`${column}:`)).sort((left, right) => sizeOf(right) - sizeOf(left)));
  const middle = new Map<string, number>();
  const remember = () => {
    for (const stack of stacks) {
      let along = 0;
      for (const id of stack) {
        middle.set(id, along + sizeOf(id) / 2);
        along += sizeOf(id);
      }
    }
  };
  const resort = (column: number, side: "from" | "to") => {
    const weighted = new Map<string, { sum: number; weight: number }>();
    for (const flow of flows) {
      const [own, other] = side === "from" ? [flow.to, flow.from] : [flow.from, flow.to];
      const entry = weighted.get(own) ?? { sum: 0, weight: 0 };
      entry.sum += (middle.get(other) ?? 0) * flow.value;
      entry.weight += flow.value;
      weighted.set(own, entry);
    }
    const centre = (id: string) => {
      const entry = weighted.get(id);
      return entry?.weight ? entry.sum / entry.weight : (middle.get(id) ?? 0);
    };
    stacks[column]?.sort((left, right) => centre(left) - centre(right));
    remember();
  };
  remember();
  for (let sweep = 0; sweep < SWEEPS; sweep += 1) {
    for (let column = 1; column < columns; column += 1) resort(column, "from");
    for (let column = columns - 2; column >= 0; column -= 1) resort(column, "to");
  }
  const scale = Math.min(...stacks.map((stack) => (height - GAP * Math.max(0, stack.length - 1)) / Math.max(1, stack.reduce((sum, id) => sum + sizeOf(id), 0))));
  const nodes = stacks.flatMap((stack, column) => {
    const used = stack.reduce((sum, id) => sum + sizeOf(id) * scale, 0) + GAP * Math.max(0, stack.length - 1);
    let y = (height - used) / 2;
    return stack.map((id) => {
      const node = { id, label: id.slice(id.indexOf(":") + 1), column, value: sizeOf(id), y, height: sizeOf(id) * scale };
      y += node.height + GAP;
      return node;
    });
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const centreOf = (id: string) => (byId.get(id)?.y ?? 0) + (byId.get(id)?.height ?? 0) / 2;
  // each ribbon leaves its node in the order of where it arrives, and arrives in the order of where it left
  const ends = (side: "from" | "to") => {
    const used = new Map<string, number>();
    const other = side === "from" ? "to" : "from";
    const at = new Map<Flow, number>();
    for (const flow of [...flows].sort((left, right) => centreOf(left[other]) - centreOf(right[other]))) {
      const taken = used.get(flow[side]) ?? 0;
      at.set(flow, (byId.get(flow[side])?.y ?? 0) + taken);
      used.set(flow[side], taken + flow.value * scale);
    }
    return at;
  };
  const [starts, arrivals] = [ends("from"), ends("to")];
  return { nodes, placed: flows.map((flow) => ({ ...flow, fromY: starts.get(flow) ?? 0, toY: arrivals.get(flow) ?? 0, thickness: flow.value * scale })) };
}
