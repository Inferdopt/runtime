import { useState, type CSSProperties } from "react";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { DonutOfParts, type DonutParts } from "../legacy";
import { EmptyPicture, PICTURE, valueOf } from "../plot/plot";
import { nameOf, rankedTone, shareOf } from "../ranked";
import { colour, formatFigure, STRONG, toneColour, VALUE, type Format, type Row, type Tone } from "../style";

export type DonutChartProps = {
  // one to four words („Aufträge nach Leistung“)
  title: string;
  // the rows, one part each in their order (a status's steps stay in order); while they are not there yet
  // (`undefined`) the ring is a ghost
  rows: Row[] | undefined;
  // the key that names each part. Default: `group`
  label?: string;
  // the key of each part's figure; a row without it counts once. Default: `count`
  value?: string;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // what the (i) explains: what is counted, where it comes from
  info?: string;
  // the parts' colours by their names in the design, in the rows' order; a part without one keeps the ring's own
  // (steps of the blue, „Sonstige“ grey)
  colours?: Tone[];
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
  // own words for the part at the pointer, after its figure („3 Meldungen“): what the rows hold beyond `value`
  tip?: (row: Row) => string;
};

// The new shape (`rows`), or the SDK's older one (`parts`, sdk/parts.tsx before the library)
export type DonutProps = DonutChartProps | DonutParts;

// Beyond five parts the four largest and the rest as „Sonstige“, as many as the legend shows without scrolling.
const MOST_PARTS = 4;
const RADIUS = 40;
const WIDTH = 14;
// a hairline of the card between two parts, in degrees of the ring
const GAP_DEGREES = 1.2;
// what a figure in the middle may span (of the 100 the ring is drawn in), its largest letters, a digit's width
const MIDDLE = 2 * (RADIUS - WIDTH / 2) - 8;
const MIDDLE_LETTERS = 11;
const DIGIT_WIDTH = 0.6;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
// a ghost's legend rows, as shares of the name's room
const GHOST = [0.7, 0.5, 0.62, 0.45];
// The ring fills the picture (its card can stand in a row as tall as a chart beside it): as high as the picture, as
// wide as the legend beside it leaves (about 13rem with its gap; where the card is narrow the shares go), at least 6rem
// and at most 18rem, so a ring never grows into a dial. Where the picture is higher than wide (a narrow part in a tall
// row) the legend stands under the ring and the ring takes the height the legend leaves, at least 5rem.
const RING = "w-[max(6rem,min(100cqh,calc(100cqi-14.5rem),18rem))] @max-[22rem]:w-[max(6rem,min(100cqh,calc(100cqi-11rem),18rem))]";
const RING_BELOW = "[@container(orientation:portrait)]:w-[max(5rem,min(calc(100cqh-var(--legend)-0.75rem),100cqi,18rem))]";
// a legend row's height (text-small and its padding)
const LEGEND_ROW_REM = 1.75;

type Part = { key: string; label: string; value: number };

// The parts of a whole as a ring (ported from feat/app-ui-kit, screens/DashboardParts.tsx `Donut`): the four largest
// and the rest, the whole in the middle, each part beside it with its figure and share. The largest part is strong,
// the others paler steps of the same blue, „Sonstige“ grey; a part at the pointer stands out, the others fade.
export function Donut(props: DonutProps) {
  return "parts" in props ? <DonutOfParts {...props} /> : <DonutChart {...props} />;
}

function DonutChart({ title, rows, label = "group", value = "count", format = value === "count" ? "count" : "number", info, colours = [], ghost: asked = false, tip }: DonutChartProps) {
  const ghost = asked || !rows;
  const [pointed, setPointed] = useState<string | null>(null);
  const parts = foldedOf((ghost ? [] : (rows ?? [])).map((row, at) => ({ key: String(at), label: nameOf(row, label), value: Math.abs(valueOf(row, value)) })).filter((one) => one.value > 0));
  const whole = parts.reduce((sum, one) => sum + one.value, 0);
  if (!ghost && whole === 0)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const ranked = parts.filter((one) => one.key !== REST).sort((left, right) => right.value - left.value);
  const toneOf = (one: Part) => (one.key === REST ? colour.rest : (toneColour(colours[Number(one.key)]) ?? rankedTone(ranked.indexOf(one), ranked.length)));
  const gap = parts.length > 1 ? (GAP_DEGREES / 360) * CIRCUMFERENCE : 0;
  const arcs = parts.map((one, at) => ({
    one,
    length: Math.max(0, (one.value / whole) * CIRCUMFERENCE - gap),
    offset: (-parts.slice(0, at).reduce((sum, before) => sum + before.value, 0) / whole) * CIRCUMFERENCE,
  }));
  const named = parts.find((one) => one.key === pointed) ?? ranked[0];
  const middle = pointed !== null && named ? shareOf(named.value, whole) : formatFigure(format, whole);
  const middleSize = Math.min(MIDDLE_LETTERS, MIDDLE / (middle.length * DIGIT_WIDTH));
  const tipped = pointed !== null && named ? rows?.[Number(named.key)] : undefined;
  const statement = named && (
    <>
      {`${named.label}: `}
      <span className={STRONG}>{formatFigure(format, named.value)}</span>
      {` · ${shareOf(named.value, whole)}`}
      {tip && tipped ? ` · ${tip(tipped)}` : ""}
    </>
  );
  return (
    <Card title={title} statement={statement ?? ""} info={info} ghost={ghost}>
      <div className={cn(PICTURE, "justify-center [container-type:size]")}>
        <div className="flex h-full items-center justify-center gap-6 @max-[22rem]:gap-3 [@container(orientation:portrait)]:flex-col [@container(orientation:portrait)]:gap-3" style={{ "--legend": `${(ghost ? GHOST.length : parts.length) * LEGEND_ROW_REM}rem` } as CSSProperties} onPointerLeave={() => setPointed(null)}>
          <svg viewBox="0 0 100 100" role="img" aria-label={parts.map((one) => `${one.label} ${shareOf(one.value, whole)}`).join(", ")} className={cn("aspect-square h-auto shrink-0 -rotate-90", RING, RING_BELOW)}>
            <circle cx="50" cy="50" r={RADIUS} fill="none" stroke={ghost ? "var(--ui-ghost)" : "var(--ui-ground)"} strokeWidth={WIDTH} className={cn(ghost && "ui-ghost")} />
            {arcs.map(({ one, length, offset }) => (
              <circle
                key={one.key}
                cx="50"
                cy="50"
                r={RADIUS}
                fill="none"
                stroke={toneOf(one)}
                strokeWidth={WIDTH}
                strokeDasharray={`${length} ${CIRCUMFERENCE}`}
                strokeDashoffset={offset}
                onPointerEnter={() => setPointed(one.key)}
                onPointerDown={() => setPointed(one.key)}
                className={cn("transition-opacity duration-200", pointed !== null && pointed !== one.key && "opacity-60")}
              />
            ))}
            {!ghost && (
              <text x="50" y="50" textAnchor="middle" dominantBaseline="central" transform="rotate(90 50 50)" fontSize={middleSize} fill={colour.ink} className="font-semibold">
                {middle}
              </text>
            )}
          </svg>
          <ul className="flex max-w-80 min-w-0 flex-1 flex-col [@container(orientation:portrait)]:w-full [@container(orientation:portrait)]:flex-none">
            {ghost
              ? GHOST.map((share, at) => (
                  <li key={at} className="flex items-center gap-2.5 py-1 text-small">
                    <span aria-hidden className="ui-ghost size-2.5 shrink-0 rounded-full" />
                    <span className="min-w-0 flex-1">
                      <span className="ui-ghost-text inline-block" style={{ width: `${share * 100}%` }}>
                        &nbsp;
                      </span>
                    </span>
                    <span className="ui-ghost-text inline-block w-8">&nbsp;</span>
                  </li>
                ))
              : parts.map((one) => (
                  <li key={one.key} aria-label={`${one.label}: ${formatFigure(format, one.value)}`} onPointerEnter={() => setPointed(one.key)} onPointerDown={() => setPointed(one.key)} className="flex items-center gap-2.5 py-1 text-small @max-[22rem]:gap-1.5">
                    <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: toneOf(one) }} />
                    <span className={cn("min-w-0 flex-1 truncate transition-colors duration-200", pointed === one.key ? "text-(--ui-ink)" : "text-(--ui-text)")}>{one.label}</span>
                    <span className={VALUE}>{formatFigure(format, one.value)}</span>
                    <span className="w-10 shrink-0 text-right text-small text-(--ui-muted) @max-[22rem]:hidden">{shareOf(one.value, whole)}</span>
                  </li>
                ))}
          </ul>
        </div>
      </div>
    </Card>
  );
}

const REST = "rest";

// the parts in their order; beyond five the four largest stay and the others fold into „Sonstige“ at the end
function foldedOf(parts: Part[]): Part[] {
  if (parts.length <= MOST_PARTS + 1) return parts;
  const largest = new Set([...parts].sort((left, right) => right.value - left.value).slice(0, MOST_PARTS));
  const rest = parts.filter((one) => !largest.has(one)).reduce((sum, one) => sum + one.value, 0);
  return [...parts.filter((one) => largest.has(one)), { key: REST, label: "Sonstige", value: rest }];
}
