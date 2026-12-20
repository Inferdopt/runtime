import { useState, type ReactNode } from "react";
import { useEscape } from "../ui/escape";
import { FootContext, FootStrip } from "../ui/Sheet";

// The panel that slides in from the right over the page, which keeps its width (a record, a longer form); on a phone
// it takes the whole screen. X, Esc or a click beside it closes it.
export function Panel({ label, onClose, children, mark }: { label: string; onClose: () => void; children: ReactNode; mark?: string }) {
  useEscape(onClose);
  // on a phone a record's buttons go to a strip at its bottom, as on a record page; the frame's own is under the panel
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  return (
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} aria-hidden data-record-veil />
      <section aria-label={label} data-record-view={mark === "record" ? "" : undefined} data-side-sheet={mark === "sheet" ? "" : undefined} className="record-in fixed inset-y-0 right-0 z-30 flex w-[min(40rem,100%)] flex-col bg-surface shadow-floating narrow:w-full narrow:shadow-none">
        <FootContext.Provider value={strip}>{children}</FootContext.Provider>
        <FootStrip onStrip={setStrip} clear />
      </section>
    </>
  );
}
