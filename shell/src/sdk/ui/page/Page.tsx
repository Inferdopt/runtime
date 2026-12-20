import type { ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { GhostContext, useGhost } from "../basics";
import { Info } from "../info/Info";

export type PageProps = {
  // what the page is about, one to three words („Aufträge“)
  title: string;
  // what the page shows and where it comes from: behind an (i), never on screen
  info?: string;
  // the one step the page offers, at most one primary `Button`, right of the title
  action?: ReactNode;
  // the page's parts, one under the other, 24 px apart
  children: ReactNode;
  // the whole page as a ghost
  ghost?: boolean;
};

// A screen of an app: its title with an (i) and the one step it offers, and under it the parts.
export function Page({ title, info, action, children, ghost: asked }: PageProps) {
  const ghost = useGhost(asked);
  return (
    <div role="region" aria-label={title} data-ghost={ghost || undefined} className="mx-auto flex w-full max-w-[1240px] min-w-0 flex-col gap-6 px-6 py-8 narrow:gap-4 narrow:px-4 narrow:py-5">
      <GhostContext.Provider value={ghost}>
        <header className="flex min-h-10 min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="min-w-0 truncate text-heading font-semibold tracking-[-0.02em] text-(--ui-ink)" title={ghost ? undefined : title}>
            <span className={cn(ghost && "ui-ghost-text")}>{title}</span>
          </h1>
          {info && !ghost && <Info text={info} />}
          {action && <span className="ml-auto flex max-w-full min-w-0 shrink-0 items-center gap-2">{action}</span>}
        </header>
        {children}
      </GhostContext.Provider>
    </div>
  );
}
