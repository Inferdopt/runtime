import { Info, type LucideIcon } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../../ui/cn";
import { FOCUS, POP } from "./look";

// A box that floats under (or over) what opened it, outside the table's scrolling, so a picker or a menu is never cut
// off by a cell. It closes on a press outside it and when the page or the table scrolls under it (it would stand beside
// a row it no longer belongs to); keys are the content's business.

export type Anchor = { left: number; top: number; bottom: number; width: number };

export const anchorOf = (element: Element): Anchor => {
  const rect = element.getBoundingClientRect();
  return { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width };
};

export function Popover({ anchor, onClose, children, width, label }: { anchor: Anchor; onClose: (by: "press" | "scroll") => void; children: ReactNode; width?: number; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const height = element.offsetHeight;
    const boxWidth = element.offsetWidth;
    const below = anchor.bottom + 4;
    const top = below + height > window.innerHeight - 8 && anchor.top - height - 4 > 8 ? anchor.top - height - 4 : below;
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - boxWidth - 8));
    setPlace({ left, top });
  }, [anchor]);
  const closing = useRef(onClose);
  useEffect(() => {
    closing.current = onClose;
  });
  useEffect(() => {
    const outside = (event: Event) => {
      if (box.current && !box.current.contains(event.target as Node)) closing.current(event.type === "scroll" ? "scroll" : "press");
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", outside, true);
    };
  }, []);
  return createPortal(
    // the press stays in the box, so the table under it keeps its choice
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div ref={box} role="dialog" aria-label={label} className={POP} style={{ left: place?.left ?? anchor.left, top: place?.top ?? anchor.bottom + 4, width, opacity: place ? 1 : 0 }} onMouseDown={(event) => event.stopPropagation()}>
      {children}
    </div>,
    document.body,
  );
}

// An (i): its words show while the pointer is on it or it has the focus (a tap on a phone), above everything. In a
// column's header (`quiet`) it shows only while the pointer is on the header or it has the focus. `icon` draws another
// small mark in its place (a sensitive field's lock).
export function InfoTip({ text, size = 14, quiet = false, icon: Icon = Info }: { text: string; size?: number; quiet?: boolean; icon?: LucideIcon }) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const id = useId();
  const show = (element: Element) => setAnchor(anchorOf(element));
  return (
    <>
      <button
        type="button"
        data-info=""
        className={cn(
          "relative inline-grid size-5 flex-none cursor-help place-items-center rounded-full p-0 text-(--ui-faint) after:absolute after:-inset-2.5 hover:text-(--ui-ink) focus-visible:text-(--ui-ink)",
          FOCUS,
          quiet && "ml-auto hidden after:-inset-1 group-focus-within/th:inline-grid group-hover/th:inline-grid",
        )}
        aria-label={text}
        aria-describedby={anchor ? id : undefined}
        onMouseEnter={(event) => show(event.currentTarget)}
        onMouseLeave={() => setAnchor(null)}
        onFocus={(event) => show(event.currentTarget)}
        onBlur={() => setAnchor(null)}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          show(event.currentTarget);
        }}
      >
        <Icon size={size} strokeWidth={1.75} aria-hidden />
      </button>
      {anchor &&
        createPortal(
          <div role="tooltip" id={id} className="pointer-events-none fixed z-60 w-64 rounded-control bg-(--ui-card) px-3 py-2 text-small leading-[1.45] text-(--ui-text) shadow-floating" style={{ left: Math.max(8, Math.min(anchor.left - 120, window.innerWidth - 272)), top: anchor.bottom + 6 }}>
            {text}
          </div>,
          document.body,
        )}
    </>
  );
}

// Words or a list that float quietly under a cell (over it where the page ends), never taking the pointer: what a cell
// had no room for.
export function Tip({ anchor, children }: { anchor: Anchor; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const below = anchor.bottom + 4;
    const top = below + element.offsetHeight > window.innerHeight - 8 && anchor.top - element.offsetHeight - 4 > 8 ? anchor.top - element.offsetHeight - 4 : below;
    setPlace({ left: Math.max(8, Math.min(anchor.left, window.innerWidth - element.offsetWidth - 8)), top });
  }, [anchor]);
  return createPortal(
    <div ref={box} role="tooltip" className="pointer-events-none fixed z-60 box-border max-w-[min(320px,calc(100vw-16px))] rounded-control bg-(--ui-card) px-3 py-2 text-small leading-[1.45] text-(--ui-text) shadow-floating [overflow-wrap:anywhere]" style={{ left: place?.left ?? anchor.left, top: place?.top ?? anchor.bottom + 4, opacity: place ? 1 : 0 }}>
      {children}
    </div>,
    document.body,
  );
}
