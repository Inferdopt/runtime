import { X } from "lucide-react";
import type { ReactNode } from "react";
import { copy } from "../copy";
import { InputRoom } from "../ui/room";
import { Panel } from "./Panel";
import { OVERLAY_TITLE } from "./ui/style";
import { cn } from "../ui/cn";

export type SideSheetProps = {
  // one to four words: what is filled in („Neuer Antrag“, „Adresse ändern“)
  title: string;
  // one quiet line under the title
  line?: string;
  // X, Esc, a click beside it, and the form's „Abbrechen“
  onClose: () => void;
  // the fields, mostly one `Form` (its buttons end the sheet)
  children: ReactNode;
};

// A longer form beside the page: it slides in from the right like an opened record and takes the whole phone. An
// app's fields stand only here or in a `Dialog` (a short one), never on the page; a button or a row opens it.
export function SideSheet({ title, line, onClose, children }: SideSheetProps) {
  return (
    <Panel label={title} onClose={onClose} mark="sheet">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-5 narrow:px-4">
        <header className="flex min-h-16 shrink-0 items-center gap-3 py-3">
          <div className="min-w-0 flex-1">
            <h2 className={cn(OVERLAY_TITLE, "truncate")}>{title}</h2>
            {line && <p className="truncate text-small text-ink-muted">{line}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label={copy.record.close} title={copy.record.close} className="-mr-2 grid size-8 shrink-0 place-items-center rounded-control text-ink-muted transition-colors duration-100 hover:bg-surface-tint hover:text-ink touch:size-11">
            <X className="size-4" aria-hidden />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col">
          <InputRoom.Provider value>{children}</InputRoom.Provider>
        </div>
      </div>
    </Panel>
  );
}
