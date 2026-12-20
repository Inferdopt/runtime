import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { cn } from "../ui/cn";
import { PageSaysProvider } from "./creating";
import { PartContext } from "./ui/basics";

// the live preview has the page laid out again at once (live/look.ts `LAY_OUT`)
const LAY_OUT = "inferdopt:lay-out";

// The frame of a page written as code (ui/DESIGN.md): its parts in twelve columns, row after row. The page's own
// width decides how they stand, not the screen's (in the workshop the page stands beside the chat):
// wide   the columns as written. Below ROOMY_PX four parts in a row (figures) stand two by two, so their titles are
//        not cut. Where all parts fit the room, the page is as tall as it and does not scroll: rows take what their
//        parts need, the row of the part that fills (a table), or else the last row, takes the rest.
// mid    small parts (figures) stand two by two, an odd one out and every other part take the whole width
// one    every part takes the whole width (a phone)
// Wide, two figures in a row with a taller part (a chart) stand above each other in the columns both take, so they do
// not stand as tall empty cards: the chart sets the row's height, each figure takes half of it.
// In mid and one, and in wide where the parts need more than the room even with the filling part at its least (a
// chart was squeezed, a form's button stood outside its card), the page scrolls and the filling part has a fixed
// height; where such a page would end above its room's edge, the same row takes the rest there too (a page of one
// table, an import alone). Parts of a row are equally tall.

const SPAN = { 3: "col-span-3", 4: "col-span-4", 6: "col-span-6", 8: "col-span-8", 9: "col-span-9", 12: "col-span-12" };
const ROOMY_PX = 1040;
const WIDE_PX = 840;
const ONE_PX = 480;
const SMALL = 4;
// a filling part is never lower than a table with three rows; where the page scrolls it is this high
const FILL_LEAST = 280;
const FILL_PX = 400;

type Mode = "wide" | "mid" | "one";

// A look of the person's own (ui/DESIGN.md, "Look"): any CSS colour for the card, the ground, the text, the lines, the
// data and the buttons (`action`), a font, how round the corners are and how large everything is. It sets the library's
// tokens on the page or one part, so every component in it takes them; nothing is drawn around the parts.
export type Look = {
  card?: string;
  ground?: string;
  text?: string;
  line?: string;
  data?: string;
  action?: string;
  font?: string;
  corners?: Corners;
  size?: Size;
};
type Corners = "square" | "small" | "round";
type Size = "small" | "large";
type Colours = Exclude<keyof Look, "font" | "corners" | "size">;

const CORNERS: Record<Corners, Record<string, string>> = {
  square: { "--radius-card": "0px", "--radius-panel": "0px", "--radius-control": "0px", "--radius-inner": "0px", "--radius-cell": "0px" },
  small: { "--radius-card": "6px", "--radius-panel": "6px", "--radius-control": "4px", "--radius-inner": "3px" },
  round: { "--radius-card": "20px", "--radius-panel": "22px", "--radius-control": "999px", "--radius-inner": "10px" },
};
// everything in the part drawn smaller or larger, its layout kept
const ZOOM: Record<Size, number> = { small: 0.9, large: 1.15 };

const TOKENS: Record<Colours, Record<string, (colour: string) => string>> = {
  card: { "--ui-card": (c) => c },
  ground: { "--ui-ground": (c) => c, "--ui-tint": (c) => c },
  text: { "--ui-ink": (c) => c, "--ui-text": (c) => c, "--ui-muted": (c) => `color-mix(in srgb, ${c} 72%, var(--ui-card))`, "--ui-axis": (c) => `color-mix(in srgb, ${c} 72%, var(--ui-card))` },
  line: { "--ui-line": (c) => c, "--ui-line-soft": (c) => `color-mix(in srgb, ${c} 60%, transparent)`, "--ui-line-strong": (c) => c },
  data: {
    "--ui-ramp-1": (c) => `color-mix(in srgb, ${c} 18%, var(--ui-card))`,
    "--ui-ramp-2": (c) => `color-mix(in srgb, ${c} 40%, var(--ui-card))`,
    "--ui-ramp-3": (c) => `color-mix(in srgb, ${c} 65%, var(--ui-card))`,
    "--ui-ramp-4": (c) => c,
    "--ui-ramp-5": (c) => `color-mix(in srgb, ${c} 82%, var(--ui-ink))`,
    "--ui-series-1": (c) => c,
    "--ui-figure": (c) => c,
    "--ui-track": (c) => `color-mix(in srgb, ${c} 12%, var(--ui-card))`,
  },
  action: { "--color-action": (c) => c, "--color-action-hover": (c) => `color-mix(in srgb, ${c} 82%, black)` },
};

export function lookStyle(look: Look | undefined): CSSProperties | undefined {
  if (!look) return undefined;
  const tokens = Object.entries(TOKENS).flatMap(([key, set]) => {
    const colour = look[key as keyof typeof TOKENS];
    return colour ? Object.entries(set).map(([token, value]) => [token, value(colour)]) : [];
  });
  return {
    ...Object.fromEntries(tokens),
    ...(look.corners ? CORNERS[look.corners] : {}),
    ...(look.size ? { zoom: ZOOM[look.size] } : {}),
    ...(look.font ? { fontFamily: look.font } : {}),
  } as CSSProperties;
}

export type PageGridProps = {
  // the page's parts (`PagePart`), in reading order; the parts of a row add up to twelve columns
  children: ReactNode;
  // the person's own look for the whole page
  look?: Look;
};

export function PageGrid({ children, look }: PageGridProps) {
  const grid = useRef<HTMLDivElement>(null);
  // the rows as the parts stand in them (each part says its columns), so parts a component of the page's own returns
  // count like the ones written here
  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return;
    const lay = () => {
      const width = element.clientWidth;
      const mode: Mode = !width || width >= WIDE_PX ? "wide" : width >= ONE_PX ? "mid" : "one";
      const spanOf = (part: HTMLElement) => Number(part.dataset.span) || 12;
      const packed = (parts: HTMLElement[], columns: (part: HTMLElement) => number) => {
        const rows: HTMLElement[][] = [];
        let used = 12;
        for (const part of parts) {
          if (used + columns(part) > 12) [used] = [0, rows.push([])];
          used += columns(part);
          rows.at(-1)?.push(part);
        }
        return rows;
      };
      const shown = new Map<HTMLElement, number>();
      // a part whose content draws nothing (a list in place of the page's large banner) takes no cell
      const parts = ([...element.children] as HTMLElement[]).filter((part) => {
        part.hidden = part.dataset.part !== undefined && !part.hasChildNodes();
        return !part.hidden;
      });
      for (const row of packed(parts, spanOf)) {
        const figures = row.every((part) => spanOf(part) === 3);
        row.forEach((part, index) => {
          const span = spanOf(part);
          // a small part's place in its run of small parts: the last of an odd run stands alone
          const before = row.slice(0, index).reverse().findIndex((one) => spanOf(one) > SMALL);
          const after = row.slice(index + 1).findIndex((one) => spanOf(one) > SMALL);
          const alone = (after < 0 ? row.length - index - 1 : after) === 0 && (before < 0 ? index : before) % 2 === 0;
          const paired = span > SMALL || alone ? 12 : 6;
          shown.set(part, mode === "one" ? 12 : mode === "mid" ? paired : figures && width < ROOMY_PX ? 6 : span);
        });
      }
      const fills = (part: HTMLElement) => part.dataset.fill !== undefined;
      for (const [part, columns] of shown) {
        part.style.gridColumn = columns === spanOf(part) ? "" : `span ${columns}`;
        part.style.gridRow = "";
        part.style.height = fills(part) ? `${FILL_PX}px` : "";
      }
      const rows = packed([...shown.keys()], (part) => shown.get(part) ?? 12);
      // the rows whose two figures stand above each other, and the lines of the grid each row starts at
      const stacked = rows.map((row) => (mode === "wide" ? stackedFigures(row) : null));
      const lines = stacked.reduce<number[]>((starts, pair, index) => [...starts, (starts[index] ?? 1) + (pair ? 2 : 1)], [1]);
      if (stacked.some(Boolean))
        rows.forEach((row, index) => {
          const pair = stacked[index];
          const line = lines[index] ?? 1;
          let column = 1;
          for (const part of row) {
            const columns = shown.get(part) ?? 12;
            if (pair?.includes(part)) {
              const both = pair.reduce((sum, one) => sum + (shown.get(one) ?? 0), 0);
              part.style.gridColumn = `${column} / span ${both}`;
              part.style.gridRow = String(line + pair.indexOf(part));
              if (part === pair[1]) column += both;
            } else {
              part.style.gridColumn = `${column} / span ${columns}`;
              part.style.gridRow = pair ? `${line} / span 2` : String(line);
              column += columns;
            }
          }
        });
      const filling = rows.findLastIndex((row) => row.some(fills));
      const rest = filling < 0 ? rows.length - 1 : filling;
      element.dataset.mode = mode;
      // measured as a page that scrolls: each part as high as it needs, the filling one fixed
      element.style.gridTemplateRows = "";
      delete element.dataset.fits;
      const left = roomBelow(element);
      // what the filling part may give up before the page scrolls: down to its least, and never below what the other
      // parts of its row need (a form beside the table)
      const beside = (rows[filling] ?? []).filter((part) => !fills(part)).map(needed);
      const spare = filling < 0 ? 0 : Math.max(0, FILL_PX - Math.max(FILL_LEAST, ...beside));
      if (mode === "wide" && left + spare >= 0) {
        element.dataset.fits = "";
        for (const part of shown.keys()) part.style.height = "";
        const restRow = stacked[rest] ? `minmax(${FILL_LEAST / 2}px, 1fr) minmax(${FILL_LEAST / 2}px, 1fr)` : `minmax(${FILL_LEAST}px, 1fr)`;
        element.style.gridTemplateRows = rows.map((_, index) => (index === rest ? restRow : stacked[index] ? "auto auto" : "auto")).join(" ");
      } else if (left > 0) {
        for (const part of rows[rest] ?? []) part.style.height = `${(fills(part) ? FILL_PX : part.offsetHeight) + (stacked[rest]?.includes(part) ? left / 2 : left)}px`;
      }
    };
    lay();
    // the live preview measures the page at another width within one task (live/look.ts)
    element.addEventListener(LAY_OUT, lay);
    const changes = new MutationObserver(lay);
    changes.observe(element, { childList: true, attributes: true, attributeFilter: ["data-span", "data-fill"], subtree: true });
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(lay);
    resized?.observe(element);
    if (element.parentElement) resized?.observe(element.parentElement);
    return () => {
      element.removeEventListener(LAY_OUT, lay);
      changes.disconnect();
      resized?.disconnect();
    };
  }, []);
  return (
    <div ref={grid} data-page-grid style={lookStyle(look)} className="grid min-h-0 grid-cols-12 content-start gap-3 p-4 data-[fits]:h-full data-[mode=one]:gap-2 data-[mode=one]:p-3">
      <PageSaysProvider>{children}</PageSaysProvider>
    </div>
  );
}

// The two figures of a row that stand above each other: exactly two, side by side, beside at least one part that is
// not a figure (a chart, which is taller).
function stackedFigures(row: HTMLElement[]): [HTMLElement, HTMLElement] | null {
  const figures = row.filter(isFigure);
  if (figures.length !== 2 || figures.length === row.length) return null;
  const [first, second] = figures as [HTMLElement, HTMLElement];
  return row.indexOf(second) === row.indexOf(first) + 1 ? [first, second] : null;
}

// a part that holds one figure and nothing else (BigNumber marks its root)
const isFigure = (part: HTMLElement) => part.querySelectorAll("[data-figure]").length === 1 && part.querySelectorAll("section").length === 1;

// a part's own height, not the height its row stretches it to
function needed(part: HTMLElement): number {
  part.style.alignSelf = "start";
  const height = part.offsetHeight;
  part.style.alignSelf = "";
  return height;
}

// how far the page ends above the lower edge of the room it stands in
function roomBelow(page: HTMLElement): number {
  const around = page.parentElement;
  if (!around) return 0;
  const style = getComputedStyle(around);
  return around.clientHeight - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0) - page.offsetHeight;
}

export type PagePartProps = {
  // the part's name in the code: fixed, unique on the page (a-z, 0-9, - and _)
  id: string;
  // its name for the person, one to three words
  label: string;
  // how many of the twelve columns it takes. Default: 12
  span?: keyof typeof SPAN;
  // takes the rest of the page's height, a table in it scrolls inside; one per page, in its last row
  fill?: boolean;
  // the person's own look for this part
  look?: Look;
  // its height in px where the person wants it taller or lower than its row (a chart, a board)
  height?: number;
  children: ReactNode;
};

// A block of the page: what the preview blooms, points at and measures. What stands in it shares its height (a button
// row over a card), a table in a filling part takes what is left.
export function PagePart({ id, label, span = 12, fill = false, look, height, children }: PagePartProps) {
  const style = { ...lookStyle(look), ...(height ? { height } : {}) };
  return (
    <div data-part={id} data-label={label} data-span={span} data-fill={fill ? "" : undefined} style={style} className={cn(SPAN[span] ?? SPAN[12], "flex min-h-0 min-w-0 flex-col gap-3 [&>*]:min-h-0", fill && "overflow-hidden")}>
      <PartContext.Provider value={{ fill }}>{children}</PartContext.Provider>
    </div>
  );
}
