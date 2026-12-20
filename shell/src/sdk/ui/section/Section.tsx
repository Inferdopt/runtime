import type { ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { GhostContext, InHead, useGhost } from "../basics";
import { Info } from "../info/Info";
import { TITLE } from "../style";

export type SectionProps = {
  // one to four words („Nächste Einsätze“)
  title: string;
  // what the section shows: behind an (i), never on screen
  info?: string;
  // at most one step for this section, a `Button`, right of the title
  action?: ReactNode;
  // the section's parts, one under the other, 16 px apart
  children: ReactNode;
  // the section as a ghost
  ghost?: boolean;
};

// A part of a page under its own title, without a box around it: the title, a hairline, the parts.
export function Section({ title, info, action, children, ghost: asked }: SectionProps) {
  const ghost = useGhost(asked);
  return (
    <section aria-label={title} data-ghost={ghost || undefined} className="flex min-w-0 flex-col gap-4">
      <GhostContext.Provider value={ghost}>
        <header className="flex min-h-9 min-w-0 items-center gap-1 border-b border-(--ui-line) pb-2">
          <h2 className={cn(TITLE, "min-w-0 truncate")} title={ghost ? undefined : title}>
            <span className={cn(ghost && "ui-ghost-text")}>{title}</span>
          </h2>
          {info && !ghost && <Info text={info} />}
          {action && (
            <span className="ml-auto flex max-w-[60%] min-w-0 shrink-0 items-center">
              <InHead.Provider value>{action}</InHead.Provider>
            </span>
          )}
        </header>
        {children}
      </GhostContext.Provider>
    </section>
  );
}
