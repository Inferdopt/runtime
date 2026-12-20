import type { ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { GhostContext, useGhost } from "../basics";

export type GridProps = {
  // the parts, row by row; parts side by side are equally tall
  children: ReactNode;
  // how many side by side on a wide screen; a phone shows one (four: two). Default: 2
  columns?: 1 | 2 | 3 | 4;
  // the room between them: sm 12 px (two short fields of a form), md 16 px, lg 24 px (12 px on a phone, as between
  // cards). Default: `lg`
  gap?: "sm" | "md" | "lg";
  // everything in it as a ghost
  ghost?: boolean;
};

const COLUMNS = {
  1: "grid-cols-1",
  2: "grid-cols-2 narrow:grid-cols-1",
  3: "grid-cols-3 max-[64rem]:grid-cols-2 narrow:grid-cols-1",
  4: "grid-cols-4 max-[64rem]:grid-cols-2",
};
const GAP = { sm: "gap-3", md: "gap-4", lg: "gap-6 narrow:gap-3" };

// Parts in columns of equal width; side by side they are equally tall (designlinie 9).
export function Grid({ children, columns = 2, gap = "lg", ghost: asked }: GridProps) {
  const ghost = useGhost(asked);
  return (
    <div className={cn("grid min-w-0 items-stretch", COLUMNS[columns], GAP[gap])} data-ghost={ghost || undefined}>
      <GhostContext.Provider value={ghost}>{children}</GhostContext.Provider>
    </div>
  );
}
