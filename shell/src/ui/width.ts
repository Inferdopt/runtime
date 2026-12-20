import { useSyncExternalStore } from "react";

// Below this width the frame lays out for one column: the module navigation beside a screen (208px) would leave the
// screen less than a record's section or a list's search and first filter need. index.css `narrow` is the same width.
export const NARROW_PX = 720;

// From this width a list opens its record beside itself (`side`), both with room for their columns.
export const WIDE_PX = 1024;

const NARROW = `(width < ${NARROW_PX}px)`;
const WIDE = `(width >= ${WIDE_PX}px)`;
const TOUCH = "(pointer: coarse)";

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      if (typeof window.matchMedia !== "function") return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    () => typeof window.matchMedia === "function" && window.matchMedia(query).matches,
    () => false,
  );
}

export function useNarrow(): boolean {
  return useMedia(NARROW);
}

// A finger instead of a mouse: what a mouse finds by hovering stays visible, and dragging gives way to a menu.
export function useTouch(): boolean {
  return useMedia(TOUCH);
}

export function useWide(): boolean {
  return useMedia(WIDE);
}
