import { X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { copy } from "../../copy";
import { cn } from "../../ui/cn";
import { Sheet } from "../../ui/Sheet";

// What shows the rest where not all fit (README.md, „Wenig Platz“, fitToSpace in space.ts): a quiet „+N weitere“ under
// what stands, and a tap on it opens all of them, through the host's `onShowAll`, else in a sheet over the whole screen.

// the sheet over the whole screen: the title, a close button, and all entries under it
export function AllSheet({ title, onClose, frame, children }: { title: string; onClose: () => void; frame?: string; children: ReactNode }) {
  return (
    <Sheet label={title} onClose={onClose} className="h-dvh max-h-dvh rounded-none">
      <div className={cn("flex flex-col px-4 pb-6", frame)}>
        <div className="flex h-12 items-center justify-between gap-2">
          <span className="truncate text-body font-semibold text-(--ui-ink)">{title}</span>
          <button type="button" aria-label={copy.record.close} onClick={onClose} className="grid size-10 shrink-0 place-items-center rounded-control text-(--ui-muted) hover:text-(--ui-ink)">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </Sheet>
  );
}

// „+N weitere“ as a line of 24 px under a picture or a list; `all` draws everything in the sheet, only once it opens
export function More({ hidden, title, onShowAll, frame, all }: { hidden: number; title: string; onShowAll?: () => void; frame?: string; all: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  if (hidden <= 0) return null;
  return (
    <>
      <button type="button" onClick={() => (onShowAll ? onShowAll() : setOpen(true))} className="relative flex h-6 shrink-0 items-end self-start text-small font-medium text-(--ui-muted) before:absolute before:inset-x-0 before:-top-2.5 before:bottom-0 hover:text-(--ui-ink)">
        +{hidden.toLocaleString("de-DE")} weitere
      </button>
      {open && (
        <AllSheet title={title} onClose={() => setOpen(false)} frame={frame}>
          {all()}
        </AllSheet>
      )}
    </>
  );
}

// all entries of a picture as lines in the sheet: the name, its figure right, the one that matters in ink
export function AllList({ items }: { items: { key: string; label: string; figure: string; strong?: boolean }[] }) {
  return (
    <ul className="m-0 list-none p-0 text-body">
      {items.map((item) => (
        <li key={item.key} className={cn("flex min-h-11 items-center justify-between gap-4 border-b border-(--ui-line-soft) py-2", item.strong ? "font-semibold text-(--ui-ink)" : "text-(--ui-text)")}>
          <span className="min-w-0 wrap-break-word">{item.label}</span>
          <span className="shrink-0 tabular-nums">{item.figure}</span>
        </li>
      ))}
    </ul>
  );
}
