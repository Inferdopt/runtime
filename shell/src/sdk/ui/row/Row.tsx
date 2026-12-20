import type { ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { GAPS, GhostContext, useGhost, type Gap } from "../basics";

export type RowProps = {
  // what stands side by side
  children: ReactNode;
  // the room between them on the 4 px grid: xs 4, sm 8, md 16, lg 24, xl 32 px. Default: `sm`
  gap?: Gap;
  // how they line up across: centred, at the top, or on the first line of text. Default: `center`
  align?: "center" | "start" | "baseline";
  // where the room left over goes: after them, between them (first left, last right), or before them. Default: `start`
  justify?: "start" | "between" | "end";
  // everything in it as a ghost
  ghost?: boolean;
};

const ALIGN = { center: "items-center", start: "items-start", baseline: "items-baseline" };
const JUSTIFY = { start: "justify-start", between: "justify-between", end: "justify-end" };

// Parts side by side; where the room runs out (a phone) they wrap onto the next line.
export function Row({ children, gap = "sm", align = "center", justify = "start", ghost: asked }: RowProps) {
  const ghost = useGhost(asked);
  return (
    <div className={cn("flex min-w-0 flex-wrap", GAPS[gap], ALIGN[align], JUSTIFY[justify])} data-ghost={ghost || undefined}>
      <GhostContext.Provider value={ghost}>{children}</GhostContext.Provider>
    </div>
  );
}
