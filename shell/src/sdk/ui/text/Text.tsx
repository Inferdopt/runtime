import { useContext, type ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { GhostContext, InText, useGhost } from "../basics";
import { STRONG, TEXT } from "../style";

export type TextProps = {
  // the words; a `Value` or a strong `Text` may stand inside
  children: ReactNode;
  // normal: what is read (14 px); quiet: what supports it, the line under a title (13 px, grey). Default: `normal`
  tone?: "normal" | "quiet";
  // the word or figure that matters, in ink
  strong?: boolean;
  // one line, cut with „…“ where the room ends
  oneLine?: boolean;
  // a grey box of its size instead of the words
  ghost?: boolean;
};

const TONES = { normal: "text-body text-(--ui-text)", quiet: TEXT };

// Running text in one of the two text styles. Inside another `Text` it is a part of that line, not a new one.
export function Text({ children, tone = "normal", strong = false, oneLine = false, ghost: asked }: TextProps) {
  const ghost = useGhost(asked);
  const inside = useContext(InText);
  if (inside) return <span className={cn(!ghost && tone === "quiet" && "text-(--ui-muted)", !ghost && strong && STRONG)}>{children}</span>;
  return (
    <p className={cn(TONES[tone], strong && STRONG, oneLine ? "truncate" : "wrap-break-word", "min-w-0")} data-ghost={ghost || undefined}>
      <InText.Provider value>
        <GhostContext.Provider value={ghost}>{ghost ? <span className="ui-ghost-text">{children}</span> : children}</GhostContext.Provider>
      </InText.Provider>
    </p>
  );
}
