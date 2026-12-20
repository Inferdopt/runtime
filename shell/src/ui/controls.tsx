import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { cn } from "./cn";

export const FIELD =
  "w-full rounded-control border border-line-strong bg-surface-raised px-3 text-body text-ink transition-colors duration-100 placeholder:text-ink-faint hover:border-border focus:border-brand-strong focus:outline-none aria-[invalid=true]:border-danger data-[invalid=true]:border-danger touch:text-[16px]";
// A phone zooms into a field whose text is smaller than 16px; a finger needs 44px.
export const FIELD_HEIGHT = "h-9 touch:h-11";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(FIELD, FIELD_HEIGHT, className)} {...props} />;
}

// A text field as tall as its whole text, up to most of the screen; beyond that it scrolls.
export function Textarea({ className, value, ...props }: ComponentProps<"textarea">) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
  }, [value]);
  return <textarea ref={box} value={value} className={cn(FIELD, "max-h-[60vh] min-h-20 resize-none py-2 leading-relaxed", className)} {...props} />;
}

export function Switch({ checked, onChange, label, id, disabled = false }: { checked: boolean; onChange: (checked: boolean) => void; label: string; id?: string; disabled?: boolean }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      // a finger gets a target of 44px around the small switch
      className="inline-flex shrink-0 items-center rounded-full disabled:opacity-50 touch:min-h-11 touch:min-w-11 touch:justify-center"
    >
      <span className={cn("relative h-5 w-9 rounded-full transition-colors duration-200", checked ? "bg-ink" : "bg-line-strong")}>
        <span className={cn("absolute top-0.5 left-0.5 size-4 rounded-full bg-white transition-transform duration-200 ease-out", checked && "translate-x-4")} />
      </span>
    </button>
  );
}

export function ErrorText({ children, id }: { children: string; id?: string }) {
  return (
    <p id={id} role="alert" className="text-small text-danger">
      {children}
    </p>
  );
}
