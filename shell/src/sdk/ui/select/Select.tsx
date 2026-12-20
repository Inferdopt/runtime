import type { ComponentProps, ReactElement } from "react";
import { copy } from "../../../copy";
import { cn } from "../../../ui/cn";
import { FIELD, FIELD_HEIGHT } from "../../../ui/controls";
import { CONTROL, GHOST_CONTROL, useGhost } from "../basics";
import { Field, useField, type FieldOwn } from "../field/Field";

export type SelectProps = FieldOwn & {
  // the choices, in their order
  options: { value: string; label: string }[];
  // the one picked; `null` when none is, `undefined` while the record loads (a ghost)
  value: string | null | undefined;
  // hears the one picked; `null` when the empty choice is picked
  onChange: (value: string | null) => void;
  // the empty choice's words („Alle“); without it nothing can be emptied once picked
  placeholder?: string;
  // not to change now
  disabled?: boolean;
};

// The SDK's older select (sdk/parts.tsx): the browser's list with the select's own props; `onChange` hears the event.
type OlderSelectProps = { options: { value: string; label: string }[]; placeholder?: string } & ComponentProps<"select">;

// One of a few choices from the browser's own list, which a phone shows as its wheel.
export function Select(props: SelectProps): ReactElement;
/** @deprecated a screen written before the library: give `label`, and `onChange` hears the value */
export function Select(props: OlderSelectProps): ReactElement;
export function Select(props: SelectProps | OlderSelectProps) {
  if (!("label" in props && typeof props.label === "string")) return <Older {...(props as OlderSelectProps)} />;
  const { label, info, error, hideLabel, ghost, value, ...control } = props as SelectProps;
  return (
    <Field label={label} info={info} error={error} hideLabel={hideLabel} ghost={ghost || value === undefined}>
      <Control value={value ?? null} {...control} />
    </Field>
  );
}

function Control({ options, value, onChange, placeholder, disabled }: Omit<SelectProps, keyof FieldOwn> & { value: string | null }) {
  const { id, errorId, invalid } = useField();
  const ghost = useGhost(undefined);
  if (ghost) return <span className={GHOST_CONTROL} />;
  return (
    <select
      id={id}
      value={value ?? ""}
      disabled={disabled}
      aria-invalid={invalid || undefined}
      aria-describedby={errorId}
      onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}
      className={cn(FIELD, FIELD_HEIGHT, CONTROL, "select-chevron w-full appearance-none truncate pr-8", value === null && "text-(--ui-muted)")}
    >
      {(placeholder !== undefined || value === null) && <option value="">{placeholder ?? copy.picker.choose}</option>}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function Older({ options, className, placeholder, ...props }: OlderSelectProps) {
  return (
    <select className={cn(FIELD, FIELD_HEIGHT, "select-chevron w-auto max-w-full appearance-none pr-8", className)} {...props}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
