import { cn } from "../../../ui/cn";
import { Input, Textarea } from "../../../ui/controls";
import { CONTROL, GHOST_CONTROL, useGhost } from "../basics";
import { Field, useField, type FieldOwn } from "../field/Field";

export type TextInputProps = FieldOwn & {
  // what stands in it; `undefined` while the record loads draws a ghost
  value: string | undefined;
  // hears every change
  onChange: (text: string) => void;
  // a hint how it is typed („Muster GmbH“), never a second label
  placeholder?: string;
  // several lines that grow with the text (a note, a description)
  multiline?: boolean;
  // not to change now
  disabled?: boolean;
};

// A text in a field: one line, or with `multiline` as many as it needs.
export function TextInput({ label, info, error, hideLabel, ghost, value, ...control }: TextInputProps) {
  return (
    <Field label={label} info={info} error={error} hideLabel={hideLabel} ghost={ghost || value === undefined}>
      <Control value={value ?? ""} {...control} />
    </Field>
  );
}

function Control({ value, onChange, placeholder, multiline = false, disabled }: Omit<TextInputProps, keyof FieldOwn> & { value: string }) {
  const { id, errorId, invalid } = useField();
  const ghost = useGhost(undefined);
  if (ghost) return <span className={multiline ? "ui-ghost block h-18 rounded-control" : GHOST_CONTROL} />;
  const shared = { id, value, placeholder, disabled, "aria-invalid": invalid || undefined, "aria-describedby": errorId };
  return multiline ? <Textarea {...shared} className={cn(CONTROL, "min-h-18")} onChange={(event) => onChange(event.target.value)} /> : <Input {...shared} className={CONTROL} onChange={(event) => onChange(event.target.value)} />;
}
