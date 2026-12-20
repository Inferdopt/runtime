import { CircleAlert, CircleCheck, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { copy } from "../copy";
import { Button } from "./Button";
import { cn } from "./cn";
import { Linked } from "./Linked";

type Tone = "success" | "danger";
// `undo`: a „Rückgängig“ in the message that does this (what `useUndo().push` gave back)
type ToastInput = { message: string; tone?: Tone; undo?: () => void };
type Shown = ToastInput & { id: number };

const TOAST_MS = 5000;
const TONES = { success: { icon: CircleCheck, color: "text-success" }, danger: { icon: CircleAlert, color: "text-danger" } };
const ToastContext = createContext<(toast: ToastInput) => void>(() => undefined);

export function useToast(): (toast: ToastInput) => void {
  return useContext(ToastContext);
}

function Toast({ toast, onDismiss }: { toast: Shown; onDismiss: (id: number) => void }) {
  const { icon: Icon, color } = TONES[toast.tone ?? "success"];
  const { undo } = toast;
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(() => onDismiss(toast.id), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [paused, onDismiss, toast.id]);
  return (
    <div
      role={toast.tone === "danger" ? "alert" : "status"}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      className="rise pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-card bg-surface-raised py-2 pr-2 pl-4 text-body text-ink shadow-floating"
    >
      <Icon className={cn("size-4 shrink-0", color)} aria-hidden />
      <span className="min-w-0 flex-1">
        <Linked text={toast.message} label={copy.toast.open} />
      </span>
      {undo && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            undo();
            onDismiss(toast.id);
          }}
        >
          {copy.toast.undo}
        </Button>
      )}
      <Button variant="quiet" size="smallIcon" aria-label={copy.toast.dismiss} onClick={() => onDismiss(toast.id)}>
        <X className="size-4" aria-hidden />
      </Button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Shown[]>([]);
  const nextId = useRef(1);
  const dismiss = useCallback((id: number) => setToasts((current) => current.filter((toast) => toast.id !== id)), []);
  const show = useCallback((toast: ToastInput) => {
    const id = nextId.current++;
    // only the newest message offers „Rückgängig“, as Ctrl+Z takes back the last step: an older one's is past
    setToasts((current) => [...current.slice(-2).map((older) => ({ ...older, undo: undefined })), { ...toast, id }]);
  }, []);
  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      {createPortal(
        // narrow, above the strip at the bottom, so a message never covers what the thumb presses next
        <div aria-live="polite" className="pointer-events-none fixed right-6 bottom-6 z-50 flex flex-col items-end gap-2 narrow:inset-x-4 narrow:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] narrow:items-stretch">
          {toasts.map((toast) => (
            <Toast key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}
