import type { ReactNode } from "react";
import type { DataRecord, Field } from "../api";
import { toneOf, type Tone } from "../lib/screens";
import { cn } from "./cn";
import { TONE_DOTS, TONE_TINTS } from "./tones";

export const DOTS: Record<Tone, string> = {
  open: "border-[1.5px] border-ink-faint",
  neutral: "bg-ink-muted",
  quiet: "bg-line-strong",
  good: "bg-success",
  bad: "bg-danger",
  ...TONE_DOTS,
};

// A state in words with a calm dot: a ring where things start, ink for what is under way, the one green and the
// one red for won and lost.
export function Mark({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOTS[tone])} />
      <span className="truncate">{children}</span>
    </span>
  );
}

export function StatusMark({ field, value, className }: { field: Field; value: string; className?: string }) {
  return (
    <Mark tone={toneOf(field, value)} className={className}>
      {field.options?.find((option) => option.value === value)?.label ?? value}
    </Mark>
  );
}

// What a record's entity marks it with (`marks` in the manifest), in words on its pale tone beside the record's name;
// where room is short the words are cut before the name is.
export function RecordMark({ record }: { record: DataRecord }) {
  const mark = record._mark;
  return mark ? (
    <span title={mark.label} className={cn("min-w-0 truncate rounded-full px-2 py-0.5 text-meta font-medium", TONE_TINTS[mark.tone])}>
      {mark.label}
    </span>
  ) : null;
}
