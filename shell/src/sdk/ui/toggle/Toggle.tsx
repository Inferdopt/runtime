import { useId } from "react";
import { cn } from "../../../ui/cn";
import { Switch } from "../../../ui/controls";
import { useGhost } from "../basics";

export type ToggleProps = {
  // what is switched on, as a short statement („Gleich an Jonas übergeben“)
  label: string;
  // on or off; `undefined` while the record loads draws a ghost
  checked: boolean | undefined;
  // hears the new state
  onChange: (checked: boolean) => void;
  // not to change now
  disabled?: boolean;
  // a grey line and a grey switch
  ghost?: boolean;
};

// Something that is on or off at once, its words on the left, the switch on the right, ink when on (designlinie 12,
// the order form). A yes to be sent with the form is a `Checkbox`.
export function Toggle({ label, checked, onChange, disabled, ghost: asked }: ToggleProps) {
  const ghost = useGhost(asked) || checked === undefined;
  const id = useId();
  return (
    <div data-ghost={ghost || undefined} className="flex min-h-9 min-w-0 items-center justify-between gap-3 text-body text-(--ui-text) touch:min-h-11">
      <label htmlFor={id} className={cn("min-w-0 wrap-break-word", ghost ? "ui-ghost-text" : "cursor-pointer")}>
        {label}
      </label>
      {ghost ? <span aria-hidden className="ui-ghost h-5 w-9 shrink-0 rounded-full" /> : <Switch id={id} label={label} checked={Boolean(checked)} onChange={onChange} disabled={disabled} />}
    </div>
  );
}
