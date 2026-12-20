import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const TIP_WIDTH = 320;

// Something that says more while the pointer rests on it: `tip` in a dark box above it (below, near the top of the
// window), drawn over everything, so that no scrolling list cuts it (docs/SCREENS.md).
export function Hover({ tip, children, className }: { tip: ReactNode; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; below: boolean } | null>(null);
  const show = () => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const below = box.top < 160;
    const half = TIP_WIDTH / 2 + 8;
    setAt({ x: Math.min(Math.max(box.left + box.width / 2, half), window.innerWidth - half), y: below ? box.bottom + 6 : box.top - 6, below });
  };
  return (
    <span ref={ref} className={className} onMouseEnter={show} onMouseLeave={() => setAt(null)} onFocus={show} onBlur={() => setAt(null)}>
      {children}
      {at &&
        createPortal(
          <div role="tooltip" className="pointer-events-none fixed z-50 rounded-control bg-[#0b1b2e] px-3 py-2 text-meta leading-snug text-white shadow-lg" style={{ left: at.x, top: at.y, maxWidth: TIP_WIDTH, transform: `translate(-50%, ${at.below ? "0" : "-100%"})` }}>
            {tip}
          </div>,
          document.body,
        )}
    </span>
  );
}

