import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { PlaceSize } from "../api";
import { MOST_TABS } from "../lib/screens";
import { catalog } from "../sdk/ui/catalog";
import { BAR, BAR_TITLE, TAB, TAB_OFF } from "../ui/PageBar";
import { cn } from "../ui/cn";
import { useNarrow } from "../ui/width";

// The frame of a canvas app (docs/SCREENS.md, "Canvas"): the app's name on top (unless the frame around names it), two or three pages as tabs beside it
// as a classic app's bar has them, more pages beside the page (on a phone tabs under the name), and the page's places in twelve columns (small a third, large two thirds, wide all;
// one column on a phone). An installed canvas app's places stand in it (screens/CanvasScreen.tsx). A workshop's pages
// are code: the live app (live/) puts the name and the pages around a page it hands in as `body`, whose wired parts
// are the SDK's `Place`.
// No page scrolls: the last part whose catalog height is `fill` (a table) takes the rest of the height and scrolls
// inside, one before it starts at FILL_START. A page without one is full all the same: its last row takes the rest of
// the height. Each place is as tall as its row.

type CanvasPage = { id: string; label: string };
type Spot = { id: string; component: string; size: PlaceSize };

const SPAN: Record<PlaceSize, string> = { small: "col-span-4", large: "col-span-8", wide: "col-span-12" };
const COLUMNS: Record<PlaceSize, number> = { small: 4, large: 8, wide: 12 };
// the parts that take the rest of the page and scroll inside (their catalog `height` is `fill`)
const FILLS = new Set(catalog.filter((entry) => entry.height === "fill").map((entry) => entry.id));
const FILL_START = 240;
// a filling part never stands lower than three of the catalog's rows of 68 px (sdk/ui/contract.ts `height`)
const FILL_LEAST = 3 * 68;

type Props = {
  title: string;
  pages: CanvasPage[];
  page: string | undefined;
  onPage: (page: string) => void;
  places: Spot[];
  // draws a place in its cell; `height` for a part that fills
  place: (spot: Spot, height?: number) => ReactNode;
  // what stands over the page (the live mass while it divides)
  over?: ReactNode;
  // live, before the first page: the name and the pages as grey ghosts
  ghost?: boolean;
  // the frame around (the platform's app or workshop) names the app already: the bar does not say it again
  framed?: boolean;
  // a calm button of the page (live: who sees what), under the pages or beside the name
  extra?: ReactNode;
  // a page written as code in place of the places: it fills the area and lays itself out, padding included
  body?: ReactNode;
};

export function CanvasFrame({ title, pages, page, onPage, places, place, over, ghost = false, framed = false, extra, body }: Props) {
  const area = useRef<HTMLElement>(null);
  const cells = useRef<HTMLDivElement>(null);
  const filler = places.findLast((spot) => FILLS.has(spot.component))?.id;
  const room = useRoom(area, cells, filler);
  // on a phone every place is wide and the page scrolls
  const narrow = useNarrow();
  const rows = filler || narrow ? 0 : rowsOf(places);
  const navigation = ghost || pages.length > 1;
  // up to three pages stand as tabs in the bar on top, as a classic app's (screens/ModuleBar.tsx); more beside the page
  const beside = !narrow && !ghost && pages.length > MOST_TABS;
  // narrow, the pages stand as tabs under the name
  const stacked = narrow && navigation;
  const name = framed ? null : title ? <p className="truncate px-2 text-prose font-semibold text-(--ui-ink) narrow:px-1">{title}</p> : <span className="ui-ghost-text mx-2 block h-5 w-24" />;
  // the open page's mark is one element, so a morph lets it glide to the next page (live/morph.ts)
  const mark = (one: CanvasPage, className: string) => one.id === page && <span data-flip="nav-active" className={className} aria-hidden />;
  const grid = (
    <div ref={cells} className={cn("relative grid grid-cols-12 content-start gap-4 narrow:gap-3", rows > 0 && "min-h-0 flex-1")} style={rows > 0 ? { gridTemplateRows: `${"auto ".repeat(rows - 1)}1fr` } : undefined}>
      {places.map((spot) => (
        <div key={spot.id} data-place={spot.id} className={cn(SPAN[spot.size], "relative min-w-0 narrow:col-span-12")}>
          {place(spot, FILLS.has(spot.component) ? (spot.id === filler ? room : FILL_START) : undefined)}
        </div>
      ))}
    </div>
  );
  return (
    <div className={cn("relative flex h-full min-h-0 w-full bg-(--ui-ground)", !beside && "flex-col")} data-canvas>
      {!narrow && !beside && (navigation || !framed || extra) && (
        <header className={cn(BAR, "px-4", ghost && "start-ghost")}>
          {!framed && (ghost ? <span className="ui-ghost-text block h-5 w-24" /> : <h1 className={cn(BAR_TITLE, "min-w-0 truncate")}>{title}</h1>)}
          {ghost ? (
            <div className="flex gap-6">
              <span className="ui-ghost-text block h-4 w-20" />
              <span className="ui-ghost-text block h-4 w-16" />
            </div>
          ) : (
            navigation && (
              <nav aria-label={title} className="flex h-full min-w-0 gap-6 overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
                {pages.map((one) => (
                  <button key={one.id} type="button" onClick={() => onPage(one.id)} aria-current={one.id === page ? "page" : undefined} className={cn(TAB, "relative", one.id === page ? "border-transparent text-ink" : TAB_OFF)}>
                    {one.label}
                    {mark(one, "absolute inset-x-0 -bottom-0.5 h-0.5 bg-action")}
                  </button>
                ))}
              </nav>
            )
          )}
          {extra && <div className="ml-auto flex shrink-0 items-center gap-2">{extra}</div>}
        </header>
      )}
      {(beside || stacked) && (
        <nav aria-label={title} className={cn("flex w-52 shrink-0 flex-col border-r border-(--ui-line) px-3 py-5 narrow:w-full narrow:border-r-0 narrow:border-b narrow:py-3", ghost && "start-ghost")}>
          {ghost ? (
            <>
              {!framed && <span className="ui-ghost-text mx-2 block h-5 w-24" />}
              <div className={cn("flex flex-row gap-2 px-2", !framed && "mt-2")}>
                <span className="ui-ghost-text block h-4 w-16" />
                <span className="ui-ghost-text block h-4 w-14" />
              </div>
            </>
          ) : (
            name
          )}
          <ul className={cn("flex flex-col gap-0.5 narrow:flex-row narrow:overflow-x-auto", name && "mt-4 narrow:mt-2")}>
            {pages.map((one) => (
              <li key={one.id} className="relative shrink-0">
                {mark(one, "absolute inset-0 rounded-control bg-(--ui-card)")}
                <button
                  type="button"
                  onClick={() => onPage(one.id)}
                  aria-current={one.id === page ? "page" : undefined}
                  className={cn("relative block w-full truncate rounded-control px-2 py-1.5 text-left text-small", one.id === page ? "font-medium text-(--ui-ink)" : "text-(--ui-muted) hover:text-(--ui-ink)")}
                >
                  {one.label}
                </button>
              </li>
            ))}
          </ul>
          {extra && <div className="mt-auto px-2 pt-4 narrow:absolute narrow:top-2 narrow:right-3 narrow:p-0">{extra}</div>}
        </nav>
      )}
      <main ref={area} className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden", body === undefined && "p-4 narrow:p-3")}>
        {narrow && !navigation && (name || extra) && (
          <div className={cn("flex items-center justify-between gap-3", body === undefined ? "mb-3" : "px-3 pt-3")}>
            {name}
            {extra}
          </div>
        )}
        {body !== undefined ? <div className="min-h-0 flex-1 overflow-y-auto">{body}</div> : grid}
        {over}
      </main>
    </div>
  );
}

// how many rows the places stand in, each filling the twelve columns from the left in their order
function rowsOf(places: Spot[]): number {
  let rows = 0;
  let used = 12;
  for (const { size } of places) {
    if (used + COLUMNS[size] > 12) [rows, used] = [rows + 1, 0];
    used += COLUMNS[size];
  }
  return rows;
}

// the height from a place's top to the end of the page, kept as the page and what stands above the place change
function useRoom(area: React.RefObject<HTMLElement | null>, grid: React.RefObject<HTMLDivElement | null>, place: string | undefined): number {
  const [room, setRoom] = useState(FILL_START);
  useLayoutEffect(() => {
    const page = area.current;
    const cell = place ? page?.querySelector(`[data-place="${place}"]`) : null;
    if (!page || !cell || !grid.current) return;
    const measure = () => {
      const bottom = page.getBoundingClientRect().bottom - parseFloat(getComputedStyle(page).paddingBottom || "0");
      const top = cell.getBoundingClientRect().top;
      if (bottom > top) setRoom(Math.max(FILL_LEAST, Math.floor(bottom - top)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    observer.observe(grid.current);
    return () => observer.disconnect();
  }, [area, grid, place]);
  return room;
}
