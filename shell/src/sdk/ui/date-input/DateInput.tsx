import { DateInput as DayField } from "../../../fields/DayInput";
import { cn } from "../../../ui/cn";
import { CONTROL, GHOST_CONTROL, useGhost } from "../basics";
import { Field, useField, type FieldOwn } from "../field/Field";

export type DateInputProps = FieldOwn & {
  // the day as ISO („2026-12-10“); `null` when empty, `undefined` while the record loads (a ghost)
  value: string | null | undefined;
  // hears the day once it is whole (on leaving or Enter, or picked from the month); `null` when it is emptied
  onChange: (iso: string | null) => void;
  // not to change now
  disabled?: boolean;
};

// A day typed as TT.MM.JJJJ (the dots come by themselves) or picked from the month behind the calendar beside it.
export function DateInput({ label, info, error, hideLabel, ghost, value, ...control }: DateInputProps) {
  return (
    <Field label={label} info={info} error={error} hideLabel={hideLabel} ghost={ghost || value === undefined}>
      <Control value={value ?? null} {...control} />
    </Field>
  );
}

// The calendar's place and the room the text leaves for it, spelled here: hosts that build their styles from the library
// and ui/ only (the workshop's viewer, a module's preview) never see fields/, and without these the calendar fell back
// to the field's left edge, over the first digits.
const ROOM = "pr-10";
const CALENDAR = "block [&>span>button]:right-1";

function Control({ value, onChange, disabled }: Omit<DateInputProps, keyof FieldOwn> & { value: string | null }) {
  const { id, errorId, invalid } = useField();
  const ghost = useGhost(undefined);
  if (ghost) return <span className={GHOST_CONTROL} />;
  return (
    <span className={CALENDAR}>
      <DayField id={id} value={value} onChange={onChange} disabled={disabled} aria-describedby={errorId} data-invalid={invalid || undefined} className={cn(CONTROL, ROOM)} />
    </span>
  );
}
