import { useState } from "react";
import type { Field as Typed } from "../../../api";
import { parseNumber, typedText } from "../../../lib/format";
import { Input } from "../../../ui/controls";
import { cn } from "../../../ui/cn";
import { CONTROL, GHOST_CONTROL, useGhost } from "../basics";
import { Field, useField, type FieldOwn } from "../field/Field";
import type { Format } from "../style";

export type NumberInputProps = FieldOwn & {
  // the number; `null` when empty, `undefined` while the record loads (a ghost)
  value: number | null | undefined;
  // hears the number as soon as what is typed is one; `null` when it is emptied
  onChange: (value: number | null) => void;
  // number „1.234,5“, count (whole) „1.234“, money „1.234,50 €“, percent „25 %“ (25 is 25 %). Default: `number`
  format?: Format;
  // not to change now
  disabled?: boolean;
};

const TYPES: Record<Format, Typed> = { number: { type: "decimal" }, count: { type: "int" }, money: { type: "money" }, percent: { type: "percent" } };
const UNITS: Record<Format, string | null> = { number: null, count: null, money: "€", percent: "%" };
// how a number stands in the field while it is not being typed: grouped, money in whole euros unless it has cents
const SHOWN: Record<Format, Intl.NumberFormat> = {
  number: new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 }),
  count: new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 }),
  money: new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  percent: new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 }),
};
const shown = (format: Format, value: number) => (format === "money" && Number.isInteger(value) ? SHOWN.count : SHOWN[format]).format(value);

// A number typed the German way („1.234,50“, „12,5“), standing right like figures in a table; it is written out clean
// once the field is left.
export function NumberInput({ label, info, error, hideLabel, ghost, value, ...control }: NumberInputProps) {
  return (
    <Field label={label} info={info} error={error} hideLabel={hideLabel} ghost={ghost || value === undefined}>
      <Control value={value ?? null} {...control} />
    </Field>
  );
}

function Control({ value, onChange, format = "number", disabled }: Omit<NumberInputProps, keyof FieldOwn> & { value: number | null }) {
  const { id, errorId, invalid } = useField();
  const [typed, setTyped] = useState<string | null>(null);
  const ghost = useGhost(undefined);
  if (ghost) return <span className={GHOST_CONTROL} />;
  const type = TYPES[format];
  const unit = UNITS[format];
  const wrong = typed !== null && typed.trim() !== "" && parseNumber(typed) === null;
  const take = (raw: string) => {
    const text = typedText(type, raw);
    setTyped(text);
    if (!text.trim()) return onChange(null);
    const number = parseNumber(text);
    if (number !== null) onChange(number);
  };
  return (
    <span className="relative block">
      <Input id={id} inputMode={format === "count" ? "numeric" : "decimal"} value={typed ?? (value === null ? "" : shown(format, value))} disabled={disabled} aria-invalid={invalid || wrong || undefined} aria-describedby={errorId} onChange={(event) => take(event.target.value)} onBlur={() => setTyped(null)} className={cn(CONTROL, "text-right tabular-nums", unit && "pr-8")} />
      {unit && <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-body text-(--ui-muted)">{unit}</span>}
    </span>
  );
}
