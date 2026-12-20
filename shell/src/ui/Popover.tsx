import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";
import { useEscape } from "./escape";
import { Sheet } from "./Sheet";
import { useNarrow } from "./width";

const GAP = 4;
const EDGE = 8;

// Floats under its anchor (above it when there is no room), on top of dialogs, so nothing clips it. On a narrow
// frame it is a sheet from the bottom instead.
export function Popover(props: { anchor: RefObject<HTMLElement | null>; onClose: () => void; children: ReactNode; width?: number; align?: "start" | "end"; label?: string; className?: string }) {
  const narrow = useNarrow();
  if (narrow) return <Sheet label={props.label} onClose={props.onClose} className={props.className}>{props.children}</Sheet>;
  return <Floating {...props} />;
}

function Floating({ anchor, onClose, children, width = 0, align = "start", label, className }: { anchor: RefObject<HTMLElement | null>; onClose: () => void; children: ReactNode; width?: number; align?: "start" | "end"; label?: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEscape(onClose);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const place = () => {
      const at = anchor.current?.getBoundingClientRect();
      if (!at) return;
      const wide = Math.max(width, at.width);
      const left = Math.min(Math.max(EDGE, align === "end" ? at.right - wide : at.left), window.innerWidth - wide - EDGE);
      const below = at.bottom + GAP;
      const top = below + element.offsetHeight > window.innerHeight - EDGE ? Math.max(EDGE, at.top - element.offsetHeight - GAP) : below;
      Object.assign(element.style, { top: `${top}px`, left: `${left}px`, width: `${wide}px`, visibility: "visible" });
    };
    place();
    // placing sets the box's own width: done in the next frame, it does not feed the observer that called it
    let frame = 0;
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(place);
    });
    observer.observe(element);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, width, align]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (box.current?.contains(target) || anchor.current?.contains(target)) return;
      // A list opened from inside this one lies later in the page; a click in it is not a click outside.
      const other = target.closest?.("[data-popover]");
      if (other && box.current && box.current.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) return;
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [anchor, onClose]);

  return createPortal(
    <div ref={box} data-popover aria-label={label} style={{ position: "fixed", visibility: "hidden" }} className={cn("appear z-50 overflow-hidden rounded-control bg-surface-raised shadow-floating", className)}>
      {children}
    </div>,
    document.body,
  );
}

export const MENU_ROW = "flex h-9 w-full touch:h-11 items-center gap-2.5 px-3 text-left text-body text-ink-body outline-offset-[-2px] transition-colors duration-100 hover:bg-surface-sunken hover:text-ink";
