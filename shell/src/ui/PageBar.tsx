import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "./cn";
import { NamedIcon } from "./NamedIcon";
import { Foot, Sheet } from "./Sheet";
import { useNarrow } from "./width";

// A place to go: a page of a module beside the page, or in the place menu.
export const PLACE_ROW = "flex h-9 items-center gap-2.5 rounded-control px-2.5 text-body transition-colors duration-100 touch:h-11";
export const PLACE_ON = "bg-surface-raised font-medium text-ink shadow-raised";
export const PLACE_OFF = "text-ink-body hover:bg-black/[0.04] hover:text-ink";
// A view of the bar as a tab, its title as the bar's heading: also the tabs a canvas app draws itself (canvas/Canvas.tsx).
export const BAR = "flex h-14 shrink-0 items-center gap-8 border-b border-hairline px-6";
export const BAR_TITLE = "text-title font-semibold tracking-[-0.015em] whitespace-nowrap text-ink";
export const TAB = "-mb-px flex h-full items-center gap-1.5 border-b-2 text-body font-medium whitespace-nowrap outline-offset-[-2px] transition-colors duration-100";
export const TAB_ON = "border-action text-ink";
export const TAB_OFF = "border-transparent text-ink-muted hover:text-ink";

// `path`: where the workshop points at the tab (lib/livePaths.ts)
type BarTab = { to: string; label: string; icon?: string; active: boolean; path?: string; onClick?: () => void };

// The top of the panel: what this is, its views as tabs, the view's one primary action and a quiet menu (`more`) on
// the right. Narrow, the bar names the place (the view under what it belongs to) and opens the views with one tap;
// the primary action goes to the strip at the bottom, under the thumb.
// `home`: where the title leads without tabs (a record's list). An empty `title` (the frame above names the app) leaves
// the tabs alone.
export function PageBar({ title, tabs = [], label, action, more, home }: { title: string; tabs?: BarTab[]; label?: string; action?: ReactNode; more?: ReactNode; home?: string }) {
  const narrow = useNarrow();
  const nav = useRef<HTMLElement>(null);
  const bar = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  // Tabs that do not fit beside the title and the actions get a row of their own, all of them in sight; the bar goes
  // back to one row once it is as wide as that row needed.
  // other tabs are measured afresh
  const named = tabs.map((tab) => tab.label).join("\n");
  const [stackedFor, setStackedFor] = useState<string | null>(null);
  const stacked = stackedFor === named;
  const needed = useRef(0);
  useLayoutEffect(() => {
    const header = bar.current;
    if (narrow || !header || tabs.length === 0) return;
    const fit = () => {
      const row = nav.current;
      if (!stacked && row && row.scrollWidth > row.clientWidth + 1) {
        needed.current = header.clientWidth + row.scrollWidth - row.clientWidth;
        setStackedFor(named);
      } else if (stacked && header.clientWidth >= needed.current) setStackedFor(null);
    };
    fit();
    const watched = new ResizeObserver(fit);
    watched.observe(header);
    return () => watched.disconnect();
  }, [narrow, stacked, tabs.length, named]);
  const active = tabs.find((tab) => tab.active);
  const place = active && active.label !== title ? active.label : null;
  // in a narrow frame the tabs scroll; the one that is open stays in sight
  // scrollIntoView returns a promise in newer browsers, and an effect may only return its clean-up
  useEffect(() => {
    nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active?.to]);
  if (narrow)
    return (
      <>
        <header className="flex h-14 shrink-0 items-center gap-1 border-b border-hairline px-2">
          <h1 className="min-w-0 flex-1">
            <button type="button" data-browse aria-haspopup="dialog" aria-expanded={open} disabled={tabs.length === 0} onClick={() => setOpen(true)} className="flex h-11 w-full min-w-0 items-center gap-2 rounded-control px-2 text-left transition-colors duration-100 active:bg-surface-tint">
              <span className="flex min-w-0 flex-col">
                {place && title && <span className="truncate text-meta text-ink-muted">{title}</span>}
                <span className={cn("truncate font-semibold tracking-[-0.015em] text-ink", place ? "text-prose leading-tight" : "text-title")}>{place ?? title}</span>
              </span>
              {tabs.length > 0 && <ChevronDown className="size-4 shrink-0 text-ink-muted" aria-hidden />}
            </button>
          </h1>
          {more}
        </header>
        {action && (
          <Foot>
            <div className="order-last ml-auto flex items-center gap-2">{action}</div>
          </Foot>
        )}
        {open && tabs.length > 0 && (
          <Sheet label={label ?? title} onClose={() => setOpen(false)}>
            <nav aria-label={label} className="flex flex-col gap-0.5 px-3 pt-2 pb-4">
              {title && <p className="px-2.5 pb-1 text-meta font-medium text-ink-faint">{title}</p>}
              {tabs.map((tab) => (
                <Link
                  key={tab.to}
                  to={tab.to}
                  aria-current={tab.active ? "page" : undefined}
                  data-live-path={tab.path}
                  onClick={() => {
                    tab.onClick?.();
                    setOpen(false);
                  }}
                  className={cn(PLACE_ROW, tab.active ? PLACE_ON : PLACE_OFF)}
                >
                  {tab.icon && <NamedIcon name={tab.icon} className="size-4" />}
                  <span className="min-w-0 truncate">{tab.label}</span>
                </Link>
              ))}
            </nav>
          </Sheet>
        )}
      </>
    );
  const tabRow = tabs.length > 0 && (
    // tabs scroll in their row only while the bar finds out they need a row of their own
    <nav ref={nav} aria-label={label} className={cn("flex min-w-0 gap-6 overflow-x-auto overflow-y-hidden [scrollbar-width:none]", stacked ? "h-11 px-6" : "h-full")}>
      {tabs.map((tab) => (
        <Link
          key={tab.to}
          to={tab.to}
          aria-current={tab.active ? "page" : undefined}
          data-live-path={tab.path}
          onClick={tab.onClick}
          className={cn(TAB, tab.active ? TAB_ON : TAB_OFF)}
        >
          {tab.icon && <NamedIcon name={tab.icon} className="size-4" />}
          {tab.label}
        </Link>
      ))}
    </nav>
  );
  const tools = (action || more) && (
    <div className="ml-auto flex shrink-0 items-center gap-2">
      {action}
      {more}
    </div>
  );
  // the title leads back to the first view, as people expect of it on a record or another tab
  const first = tabs[0] ?? (home ? { to: home, onClick: undefined } : undefined);
  const heading = title && (
    <h1 className={BAR_TITLE}>
      {first ? (
        <Link to={first.to} onClick={first.onClick} className="rounded-control outline-offset-2 transition-colors duration-100 hover:text-ink-body">
          {title}
        </Link>
      ) : (
        title
      )}
    </h1>
  );
  if (stacked)
    return (
      <header ref={bar} className="flex shrink-0 flex-col border-b border-hairline">
        <div className="flex h-14 items-center gap-8 px-6">
          {heading}
          {tools}
        </div>
        {tabRow}
      </header>
    );
  return (
    <header ref={bar} className={BAR}>
      {heading}
      {tabRow}
      {tools}
    </header>
  );
}
