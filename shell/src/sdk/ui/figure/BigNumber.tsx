import type { CSSProperties } from "react";
import { cn } from "../../../ui/cn";
import { Badge } from "../badge/Badge";
import { cutTitle, TITLE_LONGEST } from "../basics";
import { Card } from "../Card";
import { FIGURE, formatFigure, type Format } from "../style";

export type BigNumberProps = {
  // what the figure is, one to four words („Offener Auftragswert“)
  title: string;
  // the figure; while it is not there yet (`undefined`) the card is a ghost, `null` reads „–“
  value: number | null | undefined;
  // how it is written; `percent` in points (82 is „82 %“). Default: `number`
  format?: Format;
  // the same figure for an earlier time, to say how it changed in a mark in the head („Vormonat +23 %“; the earlier
  // figure itself behind the (i))
  previous?: number;
  // what `previous` is. Default: „Vormonat“
  previousLabel?: string;
  // what the (i) explains: what the figure counts and where it comes from; never a sentence under the figure
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

// what a ghost's figure stands for, so it takes the room of a figure
const GHOST_FIGURE = "000.000 €";

// the figure's size (tokens.json `text.figure`), and how wide a digit is against its height: a long figure shrinks to fit
// its card's width
const FIGURE_PX = 32;
// a Kennzahl card is at least this tall, and as tall as what stands beside it (tokens.json `height.figure-card`); a page
// lets figures stand two above each other beside a chart (PageGrid), so a card seldom grows much taller
const CARD_PX = 100;
const DIGIT_WIDTH = 0.6;

const change = (value: number, previous: number) => {
  if (!previous) return "";
  const share = Math.round(((value - previous) / Math.abs(previous)) * 100);
  return `${share > 0 ? "+" : share < 0 ? "−" : "±"}${Math.abs(share)} %`;
};

// One figure that matters, large; what it counts stands behind the (i) (ported from the platform's view
// library, the platform's frontend overview-tiles.tsx `BigNumberView`), in the library's card, at least 100 px tall (designlinie 9
// and 12: the head with a comparison mark, then the figure). The figure is 32 px, smaller where its card is narrow, and
// never breaks; in a taller card it stands in the middle of the room under the head.
export function BigNumber({ title, value, format = "number", previous, previousLabel = "Vormonat", info, ghost: asked = false }: BigNumberProps) {
  const ghost = asked || value === undefined;
  const figure = ghost ? GHOST_FIGURE : formatFigure(format, value);
  const compared = previous !== undefined && change(value ?? 0, previous);
  const [shown, whole] = cutTitle(title, TITLE_LONGEST.figure);
  const said = [whole && `${whole}.`, info, previous !== undefined && `${previousLabel}: ${formatFigure(format, previous)}.`].filter(Boolean).join(" ");
  return (
    <div data-figure className="flex h-full min-w-0 flex-col" style={{ minHeight: CARD_PX }}>
      <Card title={shown} info={said || undefined} action={compared ? <Badge text={`${previousLabel} ${compared}`} tone="blue" /> : undefined} ghost={ghost}>
        {/* in a taller card the figure stands in the middle of the room under the head */}
        <div className="flex min-h-0 flex-1 flex-col justify-center [container-type:size]">
          <span className={cn(FIGURE, "block leading-none whitespace-nowrap")} style={{ fontSize: `min(${FIGURE_PX}px, 100cqh, calc(100cqi / (${Math.max(4, figure.length)} * ${DIGIT_WIDTH})))` } as CSSProperties}>
            <span className={cn(ghost && "ui-ghost-text")}>{figure}</span>
          </span>
        </div>
      </Card>
    </div>
  );
}
