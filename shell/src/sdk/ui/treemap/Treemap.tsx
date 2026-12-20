import { useState } from "react";
import { squarified, type Box } from "../../../lib/charts";
import { textWidth } from "../../../lib/measure";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { TreemapOfParts, type TreemapParts } from "../legacy";
import { EmptyPicture, PICTURE, useBox, valueOf } from "../plot/plot";
import { nameOf, rankedTone, shareOf } from "../ranked";
import { colour, formatFigure, STRONG, TEXT, type Format, type Row } from "../style";

export type TreemapChartProps = {
  // one to four words („Umsatz nach Artikel“)
  title: string;
  // the rows, one part each (rows of the same name and parent add up); while they are not there yet (`undefined`)
  // the treemap is a ghost
  rows: Row[] | undefined;
  // the key that names each part. Default: `group`
  label?: string;
  // the key of each part's figure; a row without it counts once. Default: `count`
  value?: string;
  // the key of a coarser group the parts stand in, each with its name above („Palmen“, „Bäume“). Default: none
  parent?: string;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // what the (i) explains: what is summed, over which time
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

// The new shape (`rows`), or the SDK's older one (`parts`, sdk/parts.tsx before the library)
export type TreemapProps = TreemapChartProps | TreemapParts;

// without a parent the twelve largest parts and the rest as „Sonstige“
const MOST_PARTS = 12;
const REST = "\u0000rest";
// a parent's name above its parts where its cell has room for it
const HEAD_PX = 20;
const HEADED = { height: 44, width: 70 };
// the gap between two parents and the hairline of the card between two parts
const PARENT_GAP_PX = 3;
const PART_GAP_PX = 2;
// a part names itself where it is this tall, and says its figure too from this height on
const NAMED_PX = 24;
const NAMED_WIDTH_PX = 56;
const FIGURED_PX = 50;
const PADDING_PX = 16;
// a ghost's parts, fixed so it never hints at real figures
const GHOST = [34, 22, 16, 12, 9, 7];

type Part = { id: string; label: string; parent: string; value: number };
type Placed = Part & Box & { fill: string; strong: boolean };

// The parts of a whole as rectangles by their size (ported from the platform's frontend, overview-charts.tsx `TreemapView`
// and `squarify`), under their parent's name when there is one: the largest part strong, the others paler steps of
// the same blue by their rank, „Sonstige“ grey; the whole in the statement, a part's figure and share at the pointer.
export function Treemap(props: TreemapProps) {
  return "parts" in props ? <TreemapOfParts {...props} /> : <TreemapChart {...props} />;
}

function TreemapChart({ title, rows, label = "group", value = "count", parent, format = value === "count" ? "count" : "number", info, ghost: asked = false }: TreemapChartProps) {
  const ghost = asked || !rows;
  const { box, width, height } = useBox<HTMLDivElement>();
  const [pointed, setPointed] = useState<string | null>(null);
  const parts = partsOf(ghost ? [] : (rows ?? []), label, value, parent);
  const whole = parts.reduce((sum, one) => sum + one.value, 0);
  if (!ghost && whole === 0)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const { heads, placed } = layoutOf(parts, { x: 0, y: 0, width, height }, Boolean(parent));
  const focus = parts.find((one) => one.id === pointed);
  const statement = focus ? (
    <>
      {`${focus.parent ? `${focus.parent} · ` : ""}${focus.label}: `}
      <span className={STRONG}>{formatFigure(format, focus.value)}</span>
      {` · ${shareOf(focus.value, whole)}`}
    </>
  ) : (
    <>
      Zusammen <span className={STRONG}>{formatFigure(format, whole)}</span>
    </>
  );
  const ghostCells = ghost && width > 0 ? squarified(GHOST, { x: 0, y: 0, width, height }) : [];
  return (
    <Card title={title} statement={statement} info={info} ghost={ghost}>
      <div ref={box} className={cn(PICTURE, "relative")} onPointerLeave={() => setPointed(null)}>
        {ghostCells.map((cell, at) => (
          <span key={at} aria-hidden className="ui-ghost absolute rounded-[4px]" style={{ left: cell.x, top: cell.y, width: Math.max(0, cell.width - PART_GAP_PX), height: Math.max(0, cell.height - PART_GAP_PX) }} />
        ))}
        {heads.map((head) => (
          <span key={head.label} aria-hidden className={cn(TEXT, "absolute truncate font-medium text-(--ui-ink)")} style={{ left: head.x, top: head.y, maxWidth: head.width - 4 }}>
            {head.label}
          </span>
        ))}
        <ul aria-label={parts.map((one) => `${one.label} ${formatFigure(format, one.value)}`).join(", ")}>
          {placed.map((one) => {
            const fits = (text: string, px: number) => textWidth(text, px) + PADDING_PX <= one.width;
            // a name too long for its part ends in „…“; a part too small for even that says it at the pointer only
            const named = one.height >= NAMED_PX && one.width >= NAMED_WIDTH_PX;
            const figure = formatFigure(format, one.value);
            return (
              <li
                key={one.id}
                aria-label={`${one.label}: ${figure}`}
                onPointerEnter={() => setPointed(one.id)}
                onPointerDown={() => setPointed(one.id)}
                className={cn("absolute flex flex-col overflow-hidden rounded-[4px] px-2 py-1.5 text-small transition-opacity duration-200", one.strong ? "text-white" : "text-(--ui-ink)", pointed !== null && pointed !== one.id && "opacity-60")}
                style={{ left: one.x, top: one.y, width: Math.max(0, one.width - PART_GAP_PX), height: Math.max(0, one.height - PART_GAP_PX), background: one.fill }}
              >
                {named && <span className="truncate font-medium">{one.label}</span>}
                {named && one.height >= FIGURED_PX && fits(figure, 13) && <span className="whitespace-nowrap">{figure}</span>}
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}

// the rows as parts: the same name in the same parent adds up; without parents the twelve largest and „Sonstige“
function partsOf(rows: Row[], label: string, value: string, parent: string | undefined): Part[] {
  const totals = new Map<string, Part>();
  for (const row of rows) {
    const part = { label: nameOf(row, label), parent: parent ? nameOf(row, parent) : "" };
    const id = `${part.parent}\u0001${part.label}`;
    const entry = totals.get(id) ?? { id, ...part, value: 0 };
    entry.value += valueOf(row, value);
    totals.set(id, entry);
  }
  const parts = [...totals.values()].filter((one) => one.value > 0).sort((left, right) => right.value - left.value);
  if (parent || parts.length <= MOST_PARTS + 1) return parts;
  return [...parts.slice(0, MOST_PARTS), { id: REST, label: "Sonstige", parent: "", value: parts.slice(MOST_PARTS).reduce((sum, one) => sum + one.value, 0) }];
}

// Parents as rectangles by their totals, each with its name above where there is room, and their parts inside them.
function layoutOf(parts: Part[], box: Box, parented: boolean): { heads: (Box & { label: string })[]; placed: Placed[] } {
  if (box.width <= 0 || box.height <= 0 || !parts.length) return { heads: [], placed: [] };
  const totals = new Map<string, number>();
  for (const one of parts) totals.set(one.parent, (totals.get(one.parent) ?? 0) + one.value);
  const parents = [...totals].sort((left, right) => right[1] - left[1]);
  const cells = parented ? squarified(parents.map(([, total]) => total), box) : [box];
  const ranked = parts.filter((one) => one.id !== REST);
  const heads: (Box & { label: string })[] = [];
  const placed = parents.flatMap(([name], at) => {
    const cell = cells[at];
    if (!cell) return [];
    const gap = parented ? PARENT_GAP_PX : 0;
    const headed = parented && cell.height >= HEADED.height && cell.width >= HEADED.width;
    if (headed) heads.push({ ...cell, label: name });
    const inner = { x: cell.x, y: cell.y + (headed ? HEAD_PX : 0), width: cell.width - gap, height: cell.height - gap - (headed ? HEAD_PX : 0) };
    const own = parts.filter((one) => one.parent === name);
    const rects = squarified(own.map((one) => one.value), inner);
    return own.map((one, index): Placed => {
      const rank = ranked.indexOf(one);
      const fill = one.id === REST ? `color-mix(in srgb, ${colour.rest} 45%, var(--ui-card))` : rankedTone(rank, ranked.length);
      return { ...one, ...(rects[index] ?? inner), fill, strong: rank === 0 };
    });
  });
  return { heads, placed };
}
