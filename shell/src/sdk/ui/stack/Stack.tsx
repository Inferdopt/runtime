import type { ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { GAPS, GhostContext, useGhost, type Gap } from "../basics";

export type StackProps = {
  // what stands one under the other
  children: ReactNode;
  // the room between them on the 4 px grid: xs 4, sm 8, md 16, lg 24, xl 32 px. Default: `md`
  gap?: Gap;
  // everything in it as a ghost
  ghost?: boolean;
};

// Parts one under the other, as wide as the room they get.
export function Stack({ children, gap = "md", ghost: asked }: StackProps) {
  const ghost = useGhost(asked);
  return (
    <div className={cn("flex min-w-0 flex-col", GAPS[gap])} data-ghost={ghost || undefined}>
      <GhostContext.Provider value={ghost}>{children}</GhostContext.Provider>
    </div>
  );
}
