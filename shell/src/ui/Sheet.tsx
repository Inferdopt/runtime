import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { copy } from "../copy";
import { cn } from "./cn";
import { useEscape } from "./escape";

const FOCUSABLE = "input:not([disabled]), button:not([disabled]), a[href], [tabindex='0']";

// On a narrow frame what floats under its button on a wide one (a menu, a picker, a filter) rises from the bottom,
// where the thumb is, over a dimmed screen that closes it. Focus goes inside and back to where it was.
export function Sheet({ label, onClose, children, className }: { label?: string; onClose: () => void; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEscape(onClose);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!box.current?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
    return () => before?.focus({ preventScroll: true });
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button type="button" tabIndex={-1} data-browse aria-label={copy.record.close} onClick={onClose} className="appear absolute inset-0 cursor-default bg-ink/25" />
      <div ref={box} role="dialog" aria-modal="true" aria-label={label} data-popover className={cn("rise relative flex max-h-[85dvh] flex-col overflow-hidden rounded-t-panel bg-surface-raised pb-[env(safe-area-inset-bottom)] shadow-window", className)}>
        <span aria-hidden className="mx-auto mt-2 mb-1 h-1 w-9 shrink-0 rounded-full bg-line-strong" />
        <div className="min-h-0 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

// The bottom strip of a narrow frame: what a screen does (create, the record's actions) and the pages of a list sit
// there, under the thumb. Without the strip (a wide frame, a test) the content stays where it is written.
export const FootContext = createContext<HTMLElement | null>(null);

export function Foot({ children }: { children: ReactNode }) {
  const strip = useContext(FootContext);
  return strip ? createPortal(children, strip) : <>{children}</>;
}

// The strip itself, under what it serves; `onStrip` gets it for FootContext. `clear`: it keeps the bottom right free,
// where the platform's help bubble floats over a panel that takes the whole phone.
export function FootStrip({ onStrip, clear = false }: { onStrip: (strip: HTMLElement | null) => void; clear?: boolean }) {
  return <div ref={onStrip} className={cn("flex shrink-0 items-center gap-2 border-t border-hairline px-4 py-2 empty:hidden", clear && "pr-16")} />;
}
