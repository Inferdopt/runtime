import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText, Printer, X } from "lucide-react";
import { PdfPages } from "./PdfPages";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { downloads, type Api, type RecordDocument, type StoredFile } from "../api";
import { copy } from "../copy";
import { formatWhen } from "../lib/format";
import { cn } from "../ui/cn";
import { useEscape } from "../ui/escape";
import { isPage, isPhoto, useLink } from "./links";
import { printPdf } from "./print";

export type Shown = StoredFile & Partial<Pick<RecordDocument, "uploaded_at" | "uploaded_by" | "taken_at" | "original">>;

const SAVE = "inline-flex h-9 shrink-0 touch:h-11 items-center gap-2 rounded-control bg-white px-3.5 text-body font-medium text-ink transition-colors duration-100 hover:bg-white/90";
const LINK = "inline-flex h-9 touch:h-11 items-center gap-2 rounded-control px-3 text-body font-medium text-white/90 transition-colors duration-100 hover:bg-white/10 hover:text-white";

// The small picture of a photo, as lists, cards and galleries show it; a soft box until it is there.
export function Thumbnail({ api, file, className, onOpen }: { api: Pick<Api, "link">; file: Pick<StoredFile, "id" | "name">; className?: string; onOpen?: () => void }) {
  const url = useLink(api, downloads.file(file.id, "thumbnail"));
  const picture = url ? <img src={url} alt={copy.files.photo(file.name)} loading="lazy" draggable={false} className="size-full object-cover" /> : null;
  const box = cn("block shrink-0 overflow-hidden rounded-inner bg-surface-tint", className);
  if (!onOpen) return <span className={box}>{picture}</span>;
  return (
    <button
      type="button"
      aria-label={copy.files.photo(file.name)}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      className={cn(box, "cursor-zoom-in transition-opacity duration-100 hover:opacity-90")}
    >
      {picture}
    </button>
  );
}

function said(file: Shown): string | null {
  const who = file.uploaded_by?.name ?? null;
  if (file.taken_at) return copy.files.taken(formatWhen(file.taken_at), who);
  return file.uploaded_at ? copy.files.added(formatWhen(file.uploaded_at), who) : null;
}

// One file large over the page: a photo whole, a PDF to read, anything else with what can be done with it. Several
// files are paged with the arrows (buttons or keys); Esc closes. Fits a phone's width.
export function Viewer({ api, files, start = 0, onClose }: { api: Pick<Api, "link">; files: Shown[]; start?: number; onClose: () => void }) {
  const [at, setAt] = useState(start);
  const file = files[at];
  useEscape(onClose);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") setAt((current) => Math.max(0, current - 1));
      if (event.key === "ArrowRight") setAt((current) => Math.min(files.length - 1, current + 1));
    };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [files.length]);
  const seen = useLink(api, file ? downloads.file(file.id) : null);
  const saved = useLink(api, file ? downloads.file(file.id, "save") : null);
  const original = useLink(api, file?.original ? downloads.file(file.id, "original") : null);
  if (!file) return null;
  const meta = said(file);

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={file.name} className="appear fixed inset-0 z-50 flex flex-col bg-ink/95 text-white">
      <div className="flex shrink-0 items-center gap-3 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="min-w-0 flex-1">
          <p className="truncate text-body font-medium">{file.name}</p>
          {meta && <p className="truncate text-small text-white/70">{meta}</p>}
        </div>
        {files.length > 1 && <span className="text-small text-white/70 narrow:hidden">{copy.files.position(at + 1, files.length)}</span>}
        {/* the file is always to be had straight away, beside what shows it */}
        <a href={saved ?? undefined} aria-disabled={!saved} download className={cn(SAVE, !saved && "pointer-events-none opacity-60")}>
          <Download className="size-4" aria-hidden />
          {copy.files.save}
        </a>
        <button type="button" aria-label={copy.record.close} onClick={onClose} className="grid size-9 shrink-0 place-items-center rounded-control text-white/90 hover:bg-white/10 touch:size-11">
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-14 narrow:px-2">
        {isPhoto(file.mime) && seen && <img src={seen} alt={file.name} className="max-h-full max-w-full object-contain" />}
        {/* the platform's frame is sandboxed and browsers show no PDF inside it: the shell draws the pages */}
        {isPage(file.mime) && seen && (
          <div className="h-full w-full max-w-3xl overflow-y-auto py-2">
            <PdfPages url={seen} label={file.name} className="[&_p]:text-white/80" />
          </div>
        )}
        {!isPhoto(file.mime) && !isPage(file.mime) && (
          <div className="flex max-w-sm flex-col items-center gap-4 text-center">
            <FileText className="size-10 text-white/70" aria-hidden />
            <p className="text-body text-white/80">{copy.files.noPreview}</p>
          </div>
        )}
        {files.length > 1 && (
          <>
            <button type="button" aria-label={copy.files.previous} disabled={at === 0} onClick={() => setAt(at - 1)} className="absolute top-1/2 left-3 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-ink/50 text-white hover:bg-ink/70 disabled:opacity-30 narrow:left-1 touch:size-11">
              <ChevronLeft className="size-5" aria-hidden />
            </button>
            <button type="button" aria-label={copy.files.next} disabled={at === files.length - 1} onClick={() => setAt(at + 1)} className="absolute top-1/2 right-3 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-ink/50 text-white hover:bg-ink/70 disabled:opacity-30 narrow:right-1 touch:size-11">
              <ChevronRight className="size-5" aria-hidden />
            </button>
          </>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-1 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {original && (
          <a href={original} download className={LINK}>
            <Download className="size-4" aria-hidden />
            {copy.files.saveOriginal}
          </a>
        )}
        {seen && isPage(file.mime) && (
          <button type="button" onClick={() => void printPdf(seen)} className={LINK}>
            <Printer className="size-4" aria-hidden />
            {copy.files.print}
          </button>
        )}
        {seen && (
          <a href={seen} target="_blank" rel="noreferrer" className={LINK}>
            <ExternalLink className="size-4" aria-hidden />
            {copy.files.openInTab}
          </a>
        )}
      </div>
    </div>,
    document.body,
  );
}
