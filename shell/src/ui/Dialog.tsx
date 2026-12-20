import { X } from "lucide-react";
import { useEffect, useId, useRef, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { copy } from "../copy";
import { Button } from "./Button";
import { cn } from "./cn";
import { ErrorText } from "./controls";
import { useEscape } from "./escape";
import { InputRoom } from "./room";

const FOCUSABLE = 'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

// A window over the page: 12px corners, the actions in a footer strip on the right. With onSubmit it is a form, so
// Enter in a field submits. Focus goes to the first field and comes back to where it was. Narrow, it is a sheet over
// the whole width from the bottom, as tall as its content and at most the screen; its fields scroll under the title
// and the actions stay above the thumb. Without a footer (a `Form` inside brings its own buttons) none is drawn.
export function Dialog({ title, description, children, footer, onClose, onSubmit, wide = false, widest = false }: { title: string; description?: string | null; children?: ReactNode; footer?: ReactNode; onClose: () => void; onSubmit?: () => void; wide?: boolean; widest?: boolean }) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  useEscape(onClose);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>("[data-start]") ?? box.current?.querySelector<HTMLElement>(`[data-body] :is(${FOCUSABLE})`) ?? box.current?.querySelector<HTMLElement>("[data-footer] button:last-child");
    first?.focus();
    return () => before?.focus();
  }, []);

  const keepFocusInside = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const [first, last] = [all[0], all.at(-1)];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onSubmit?.();
  };

  const content = (
    <>
      <div className="px-6 pt-5 pb-6 narrow:min-h-0 narrow:flex-1 narrow:overflow-y-auto narrow:overscroll-contain narrow:px-4">
        <div className="flex items-start justify-between gap-6">
          <div className="min-w-0">
            <h2 id={titleId} className="text-title font-semibold tracking-[-0.015em] text-ink">
              {title}
            </h2>
            {description && <p className="mt-1 text-body text-ink-muted">{description}</p>}
          </div>
          <Button variant="quiet" size="smallIcon" onClick={onClose} aria-label={copy.record.close} className="-mt-0.5 -mr-2">
            <X className="size-4" aria-hidden />
          </Button>
        </div>
        {children && (
          <div data-body className="mt-5">
            <InputRoom.Provider value>{children}</InputRoom.Provider>
          </div>
        )}
      </div>
      {footer && <div data-footer className="flex items-center justify-end gap-2 border-t border-hairline bg-surface-sunken px-6 py-3 narrow:shrink-0 narrow:px-4 narrow:pb-[calc(0.75rem+env(safe-area-inset-bottom))] narrow:[&>button:last-child]:flex-1">
        {footer}
      </div>}
    </>
  );

  return createPortal(
    <div className="fixed inset-0 z-40 overflow-y-auto overscroll-contain narrow:overflow-hidden">
      <button type="button" tabIndex={-1} aria-label={copy.record.close} onClick={onClose} className="appear fixed inset-0 cursor-default bg-ink/25" />
      <div className="pointer-events-none relative flex min-h-full items-center justify-center p-4 narrow:h-full narrow:items-end narrow:p-0 narrow:pt-[max(1rem,env(safe-area-inset-top))]">
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the dialog only keeps Tab inside itself */}
        <div
          ref={box}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onKeyDown={keepFocusInside}
          className={cn("window-in pointer-events-auto relative w-full overflow-hidden rounded-card bg-surface-raised shadow-window narrow:flex narrow:max-h-full narrow:max-w-none narrow:flex-col narrow:rounded-b-none", widest ? "max-w-[1180px]" : wide ? "max-w-[680px]" : "max-w-[480px]")}
        >
          {onSubmit ? (
            <form onSubmit={submit} noValidate className="narrow:flex narrow:min-h-0 narrow:flex-1 narrow:flex-col">
              {content}
            </form>
          ) : (
            content
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ title, text, confirmLabel, busy = false, error, onConfirm, onClose }: { title: string; text: string; confirmLabel: string; busy?: boolean; error?: string | null; onConfirm: () => void; onClose: () => void }) {
  return (
    <Dialog
      title={title}
      description={text}
      onClose={onClose}
      onSubmit={onConfirm}
      footer={
        <>
          {/* What cannot be undone does not sit under the first Enter. */}
          <Button data-start variant="ghost" onClick={onClose} disabled={busy}>
            {copy.record.cancel}
          </Button>
          <Button type="submit" variant="danger" loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {error && <ErrorText>{error}</ErrorText>}
    </Dialog>
  );
}
