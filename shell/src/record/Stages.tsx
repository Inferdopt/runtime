import { Check } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Field } from "../api";
import { copy } from "../copy";
import { cn } from "../ui/cn";
import { TONE_DOTS } from "../ui/tones";

// The steps of a choice above a record (the header's `stages`, an offer from „Angebot“ to „Bezahlt“): those behind
// it ticked, where it stands marked, those ahead open. A step the person may set it to is a button; narrow, the row
// scrolls sideways rather than wrapping.
export function Stages({ field, value, canPick, onPick }: { field: Field; value: string | null; canPick: (option: string) => boolean; onPick: (option: string) => void }) {
  const options = field.options ?? [];
  const at = options.findIndex((option) => option.value === value);
  const row = useRef<HTMLOListElement>(null);
  // where the row scrolls, the step it stands at is in view
  useEffect(() => {
    const list = row.current;
    const now = list?.querySelector<HTMLElement>("[aria-current=step]");
    if (list && now && list.scrollWidth > list.clientWidth) list.scrollLeft += now.getBoundingClientRect().left - list.getBoundingClientRect().left - (list.clientWidth - now.offsetWidth) / 2;
  }, [at]);
  return (
    <ol ref={row} aria-label={copy.record.stages(field.label ?? "")} className="-mx-2 -mt-2 mb-3 flex shrink-0 items-center overflow-x-auto narrow:-mx-1 narrow:mt-0">
      {options.map((option, index) => {
        const state = index < at ? "done" : index === at ? "now" : "next";
        const content = (
          <>
            {state === "done" ? (
              <Check className="size-3.5 shrink-0 text-success" strokeWidth={3} aria-hidden />
            ) : (
              <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", state === "now" ? cn(TONE_DOTS[option.tone ?? "blue"], "ring-4 ring-note") : "border-[1.5px] border-line-strong")} />
            )}
            <span className={cn("whitespace-nowrap", state === "now" ? "font-semibold text-ink" : "text-ink-muted")}>{option.label}</span>
            {state === "done" && <span className="sr-only">{copy.record.stageDone}</span>}
          </>
        );
        const step = "flex h-8 items-center gap-2 rounded-control px-2 text-small touch:h-11";
        return (
          <li key={option.value} aria-current={state === "now" ? "step" : undefined} className="flex shrink-0 items-center">
            {index > 0 && <span aria-hidden className={cn("h-px w-5 shrink-0 narrow:w-3", index <= at ? "bg-ink-faint" : "bg-hairline")} />}
            {state !== "now" && canPick(option.value) ? (
              <button type="button" onClick={() => onPick(option.value)} className={cn(step, "transition-colors duration-100 hover:bg-surface-tint hover:[&>span]:text-ink")}>
                {content}
              </button>
            ) : (
              <span className={step}>{content}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
