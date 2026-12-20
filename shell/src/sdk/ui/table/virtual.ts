import { useEffect, useState, type RefObject } from "react";

// Only the rows in view (and a few around them) are drawn, so 5.000 rows scroll like 50. Rows have one height; the
// rows above and below the window are two spacers. Written here rather than taken from a library: it is 40 lines and
// the table needs nothing more (no variable heights, no columns windowed).

export type Window = { start: number; end: number; before: number; after: number };

export function useVirtualRows(scroller: RefObject<HTMLElement | null>, count: number, rowHeight: number, overscan = 8): Window {
  const [view, setView] = useState({ top: 0, height: 800 });
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      setView((old) => (old.top === element.scrollTop && old.height === element.clientHeight ? old : { top: element.scrollTop, height: element.clientHeight }));
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(read);
    };
    read();
    element.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(onScroll);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", onScroll);
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scroller]);
  const start = Math.max(0, Math.floor(view.top / rowHeight) - overscan);
  const end = Math.min(count, Math.ceil((view.top + view.height) / rowHeight) + overscan);
  return { start, end, before: start * rowHeight, after: Math.max(0, (count - end) * rowHeight) };
}
