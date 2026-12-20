import { Check } from "lucide-react";
import { cn } from "../../../ui/cn";
import { useGhost } from "../basics";

export type CheckboxProps = {
  // what is ticked, as a short statement („Kunde per Mail informieren“)
  label: string;
  // ticked or not; `undefined` while the record loads draws a ghost
  checked: boolean | undefined;
  // hears the new state
  onChange: (checked: boolean) => void;
  // not to change now
  disabled?: boolean;
  // a grey box and a grey line
  ghost?: boolean;
};

// A yes or no beside its words; the box is ink once ticked, like everything a person picked.
export function Checkbox({ label, checked, onChange, disabled, ghost: asked }: CheckboxProps) {
  const ghost = useGhost(asked) || checked === undefined;
  return (
    <label data-ghost={ghost || undefined} className="inline-flex min-h-9 w-fit max-w-full min-w-0 cursor-pointer items-center gap-2.5 text-body text-(--ui-text) has-disabled:cursor-default has-disabled:opacity-50 touch:min-h-11">
      <span className="relative grid size-4 shrink-0 place-items-center">
        <input
          type="checkbox"
          checked={!ghost && Boolean(checked)}
          disabled={disabled || ghost}
          onChange={(event) => onChange(event.target.checked)}
          className={cn("peer size-4 appearance-none rounded-[4px] border transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ui-ramp-4)", ghost ? "ui-ghost border-transparent" : "border-(--ui-line-strong) bg-(--ui-card) checked:border-(--ui-ink) checked:bg-(--ui-ink)")}
        />
        <Check className="pointer-events-none absolute size-3 text-white opacity-0 peer-checked:opacity-100" strokeWidth={3} aria-hidden />
      </span>
      <span className={cn("min-w-0 wrap-break-word", ghost && "ui-ghost-text")}>{label}</span>
    </label>
  );
}
