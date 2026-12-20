import type { ReactNode } from "react";
import { cn } from "./cn";

// How a figure reads on a dashboard tile and on a module's own screen: a quiet label over a large number.
export const FIGURE_LABEL = "flex items-center gap-1.5 text-small text-ink-muted";
export const FIGURE_VALUE = "mt-1 block truncate text-display font-semibold tracking-[-0.03em] text-ink narrow:text-heading";

// A row of figures with hairlines between them, wrapping to two per row on a narrow screen.
export function Figures({ items, className }: { items: { label: string; value: ReactNode; hint?: ReactNode }[]; className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 border-b border-hairline sm:grid-flow-col sm:auto-cols-fr sm:grid-cols-none", className)}>
      {items.map((item, index) => (
        <div key={item.label} className={cn("min-w-0 px-6 py-5 narrow:px-4 narrow:py-4", index % 2 === 1 && "border-l border-hairline", index > 0 && "sm:border-l", index > 1 && "border-t border-hairline sm:border-t-0")}>
          <span className={FIGURE_LABEL}>{item.label}</span>
          <span className={FIGURE_VALUE}>{item.value}</span>
          {item.hint && <span className="mt-1 block text-small text-ink-muted">{item.hint}</span>}
        </div>
      ))}
    </div>
  );
}
