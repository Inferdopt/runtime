import { useState } from "react";
import { cn } from "../../../ui/cn";
import { useGhost } from "../basics";
import { useField } from "../field/Field";
import { AllSheet } from "../More";
import { fitToSpace } from "../space";
import { STEP, STEP_OFF, STEP_ON, TRACK } from "../style";

export type SegmentedProps<T extends string> = {
  // what is switched, read out („Zeitraum“)
  label: string;
  // two to four ways to see the same data, short words („Woche“, „Monat“, „Jahr“)
  options: { value: T; label: string }[];
  // the one picked; `undefined` while it loads draws a ghost
  value: T | undefined;
  // hears the new one
  onChange: (value: T) => void;
  // the grey track with nothing on it
  ghost?: boolean;
};

// more than this many choices: the picked one and the first others stand, the last segment says „+N weitere“ and opens all
const MOST = 4;

// A switch between views of the same data: a grey track, the picked one white with a hairline (designlinie 13). Inside
// a field (ChoiceInput) it fills the field's width in equal parts, like the other controls of a form.
export function Segmented<T extends string>({ label, options, value, onChange, ghost: asked }: SegmentedProps<T>) {
  const ghost = useGhost(asked) || value === undefined;
  const inField = useField().id !== undefined;
  const [all, setAll] = useState(false);
  const { shown, hidden } = options.length > MOST ? fitToSpace(options, MOST - 1, (option) => (option.value === value ? 1 : 0)) : { shown: options, hidden: 0 };
  const segment = (picked: boolean) => cn(STEP, inField ? "flex-1 basis-0 px-2" : "flex-auto", ghost ? "text-transparent" : picked ? STEP_ON : STEP_OFF);
  const pick = (next: T) => {
    setAll(false);
    onChange(next);
  };
  return (
    <div role="radiogroup" aria-label={label} data-ghost={ghost || undefined} className={cn(TRACK, inField && "h-9 w-full", ghost && "ui-ghost")}>
      {shown.map((option) => {
        const picked = !ghost && option.value === value;
        return (
          <button key={option.value} type="button" role="radio" aria-checked={picked} title={option.label} disabled={ghost} onClick={() => onChange(option.value)} className={segment(picked)}>
            {option.label}
          </button>
        );
      })}
      {hidden > 0 && (
        <button type="button" disabled={ghost} onClick={() => setAll(true)} className={cn(segment(false), "flex-none basis-auto")}>
          {`+${hidden} weitere`}
        </button>
      )}
      {all && (
        <AllSheet title={label} onClose={() => setAll(false)}>
          <div role="radiogroup" aria-label={label} className="flex flex-col">
            {options.map((option) => (
              <button key={option.value} type="button" role="radio" aria-checked={option.value === value} onClick={() => pick(option.value)} className={cn("min-h-11 border-b border-(--ui-line-soft) py-2 text-left text-body wrap-break-word", option.value === value ? "font-semibold text-(--ui-ink)" : "text-(--ui-text) hover:text-(--ui-ink)")}>
                {option.label}
              </button>
            ))}
          </div>
        </AllSheet>
      )}
    </div>
  );
}
