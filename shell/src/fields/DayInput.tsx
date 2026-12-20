import { CalendarDays } from "lucide-react";
import { useRef, useState, type ComponentProps } from "react";
import type { Field } from "../api";
import { copy } from "../copy";
import { formatDate, parseDate, typedText } from "../lib/format";
import { cn } from "../ui/cn";
import { Input } from "../ui/controls";
import { DatePicker, SpanPicker } from "../ui/DatePicker";

const DAY: Field = { type: "date" };

type DayInputProps = Omit<ComponentProps<"input">, "value" | "onChange"> & { value: string; onChange: (text: string) => void; onPicked?: (text: string) => void };

// A day typed as TT.MM.JJJJ (the dots come by themselves, nothing else gets in) or picked from the month behind the
// calendar beside it. The input keeps the focus while the month is open, so leaving it does not save half a choice;
// `onPicked` hears a picked day at once, for a control that saves on its own (a cell, a value of a record).
export function DayInput({ value, onChange, onPicked, onBlur, onKeyDown, className, ...props }: DayInputProps) {
  const input = useRef<HTMLInputElement>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <span className="relative block">
      <Input
        ref={input}
        value={value}
        inputMode="numeric"
        placeholder="TT.MM.JJJJ"
        autoComplete="off"
        maxLength={10}
        onChange={(event) => onChange(typedText(DAY, event.target.value))}
        onBlur={(event) => !open && onBlur?.(event)}
        onKeyDown={(event) => {
          // Esc closes the month only: the cell or dialog around stays
          if (open && event.key === "Escape") {
            event.stopPropagation();
            return setOpen(false);
          }
          onKeyDown?.(event);
        }}
        className={cn("pr-10", className)}
        {...props}
      />
      <button ref={anchor} type="button" aria-label={copy.picker.day} tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen(true)} className="absolute top-1/2 right-1 grid size-7 -translate-y-1/2 place-items-center rounded-inner text-ink-muted hover:bg-surface-tint hover:text-ink">
        <CalendarDays className="size-4" aria-hidden />
      </button>
      {open && (
        <DatePicker
          anchor={anchor}
          selected={parseDate(value)}
          onClose={() => setOpen(false)}
          onPick={(day) => {
            const text = formatDate(day);
            setOpen(false);
            onChange(text);
            if (onPicked) onPicked(text);
            else input.current?.focus();
          }}
        />
      )}
    </span>
  );
}

// The same for a day held as 2026-12-15 (a filter, a module's own screen): what is typed counts once it is a whole
// day, on leaving or Enter; null when it is emptied.
export function DateInput({ value, onChange, className, ...props }: Omit<ComponentProps<"input">, "value" | "onChange"> & { value: string | null; onChange: (iso: string | null) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const parsed = typed === null || typed.trim() === "" ? null : parseDate(typed);
  const take = (text: string) => {
    const day = text.trim() === "" ? null : parseDate(text);
    if (text.trim() !== "" && day === null) return;
    setTyped(null);
    if (day !== value) onChange(day);
  };
  return (
    <DayInput
      value={typed ?? (value ? formatDate(value) : "")}
      aria-invalid={typed !== null && typed.trim() !== "" && parsed === null}
      onChange={setTyped}
      onPicked={take}
      onBlur={() => typed !== null && take(typed)}
      onKeyDown={(event) => event.key === "Enter" && typed !== null && take(typed)}
      className={className}
      {...props}
    />
  );
}

// A span of two days in one control: its text (what the module wrote, or „Zeitraum wählen“) with a calendar; a
// click opens the month to pick the first and the last day, which go into both date fields at once.
export function SpanButton({ id, text, placeholder = copy.picker.span, from, to, invalid, className, onPick }: { id?: string; text: string | null; placeholder?: string; from: string | null; to: string | null; invalid?: boolean; className?: string; onPick: (from: string | null, to: string | null) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={anchor} id={id} type="button" aria-haspopup="dialog" aria-expanded={open} data-invalid={invalid} onClick={() => setOpen(true)} className={cn("flex min-w-0 items-center gap-2 text-left", className)}>
        <span className={cn("min-w-0 flex-1 truncate", !text && "text-ink-faint")}>{text || placeholder}</span>
        <CalendarDays className="size-4 shrink-0 text-ink-muted" aria-hidden />
      </button>
      {open && (
        <SpanPicker
          anchor={anchor}
          from={from}
          to={to}
          onClose={() => setOpen(false)}
          onPick={(first, last) => {
            setOpen(false);
            anchor.current?.focus();
            onPick(first, last);
          }}
        />
      )}
    </>
  );
}

// A field that shows a span (`dates`) whose two days are among `names`: what a form or a line can pick it into.
export function spanOf(field: Field | undefined, names: readonly string[]): [string, string] | null {
  const [first, last] = field?.dates ?? [];
  return first && last && names.includes(first) && names.includes(last) ? [first, last] : null;
}

// The span of two typed or stored days as the calendar fills it, short enough for a line's cell: „15.–18.12.“,
// „29.12.–02.01.“, the year only where it is not this one (`today`, ISO), one day once.
export function spanText(first: unknown, last: unknown, today = new Date().toISOString()): string | null {
  const from = first ? parseDate(String(first)) : null;
  if (!from) return null;
  const to = (last ? parseDate(String(last)) : null) ?? from;
  const shown = (day: string, withYear: boolean) => (withYear ? formatDate(day) : formatDate(day).slice(0, 6));
  const end = shown(to, to.slice(0, 4) !== today.slice(0, 4));
  if (to === from) return end;
  if (to.slice(0, 7) === from.slice(0, 7)) return `${from.slice(8, 10)}.–${end}`;
  return `${shown(from, from.slice(0, 4) !== to.slice(0, 4))}–${end}`;
}
