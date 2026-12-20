import { Field, type FieldOwn } from "../field/Field";
import { Segmented } from "../segmented/Segmented";

export type ChoiceInputProps<T extends string> = FieldOwn & {
  // two to four choices, short words, all in view at once („Montage“, „Wartung“, „Beratung“)
  options: { value: T; label: string }[];
  // the one picked; `undefined` while the record loads (a ghost)
  value: T | undefined;
  // hears the one picked
  onChange: (value: T) => void;
};

// One of two to four choices in a form, all in view: a grey track over the field's width, the picked one white on it
// (designlinie 12, the order form's „Leistung“). More choices go into a `Select`.
export function ChoiceInput<T extends string>({ label, info, error, hideLabel, ghost, value, options, onChange }: ChoiceInputProps<T>) {
  return (
    <Field label={label} info={info} error={error} hideLabel={hideLabel} ghost={ghost || value === undefined}>
      <Segmented label={label} options={options} value={value} onChange={onChange} />
    </Field>
  );
}
