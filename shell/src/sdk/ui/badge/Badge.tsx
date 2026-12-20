import { CircleCheck, CircleX, TriangleAlert } from "lucide-react";
import type { ComponentProps, ReactElement } from "react";
import { cn } from "../../../ui/cn";
import { Mark } from "../../../ui/StatusMark";
import { useGhost } from "../basics";
import { BADGE, ICON, ICON_STROKE, TINTS } from "../style";

export type BadgeProps = {
  // one or two words or a figure („Entwurf“, „+4.200 €“, „Passt“)
  text: string;
  // grey: a state without a judgement; blue: a figure or a change; good, warn, bad: a judgement (passt, knapp, zu
  // viel), with its symbol. Default: `grey`
  tone?: "grey" | "blue" | "good" | "warn" | "bad";
  // a grey mark of its size instead of the words
  ghost?: boolean;
};

// The SDK's older badge (a dot and words, sdk/parts.tsx `Mark as Badge`), kept for screens written for it.
type OlderBadgeProps = ComponentProps<typeof Mark>;

const SYMBOLS = { good: CircleCheck, warn: TriangleAlert, bad: CircleX };

// A small mark beside a title or in a row, the table's pill (style.ts BADGE, TINTS): 24 px, 6 px corners, 12 px words.
// A judgement always brings its symbol, so the colour is never alone.
export function Badge(props: BadgeProps): ReactElement;
/** @deprecated a screen written before the library: use `text` and `tone` */
export function Badge(props: OlderBadgeProps): ReactElement;
export function Badge(props: BadgeProps | OlderBadgeProps) {
  return "text" in props ? <Drawn {...props} /> : <Mark {...props} />;
}

function Drawn({ text, tone = "grey", ghost: asked }: BadgeProps) {
  const ghost = useGhost(asked);
  const Symbol = tone in SYMBOLS ? SYMBOLS[tone as keyof typeof SYMBOLS] : null;
  return (
    <span data-ghost={ghost || undefined} className={cn(BADGE, ghost ? "ui-ghost text-transparent" : TINTS[tone])}>
      {Symbol && <Symbol className={cn(ICON.small, "shrink-0", ghost && "invisible")} strokeWidth={ICON_STROKE} aria-hidden />}
      <span className="truncate" title={ghost ? undefined : text}>{text}</span>
    </span>
  );
}
