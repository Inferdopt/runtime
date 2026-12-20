import { useEffect, useId, useRef } from "react";
import type { Field, Value } from "../api";
import { cn } from "../ui/cn";
import { ErrorText, FIELD, FIELD_HEIGHT } from "../ui/controls";
import { evaluate, formulaInput, namesIn } from "../lib/formula";
import { formatDate, formatValue, parseDate } from "../lib/format";
import { fieldPathOf, useLiveEntity } from "../lib/livePaths";
import { SpanButton, spanOf, spanText } from "./DayInput";
import type { Draft } from "./draft";
import { FieldEditor } from "./FieldEditor";

// The fields of a form: label over control, the server's or the form's own complaint right under the field.
// `computed`: formula fields shown with their value worked out from what is typed (lib/formula.ts), or as the
// runtime worked it out (`shown`, fields/usePreview) where the formula needs more than the form holds.
// A field that must be filled carries a star; the form says once what the star means.
// `compact`: a field's help shows only while one is in it, so a page of fields fits on the screen.
export function FormFields({ module, fields, names, draft, errors, columns = 1, computed = [], shown = {}, compact = false, onChange }: { module: string; fields: Record<string, Field>; names: string[]; draft: Draft; errors: Record<string, string>; columns?: 1 | 2; computed?: string[]; shown?: Record<string, unknown>; compact?: boolean; onChange: (name: string, value: Value, title?: string) => void }) {
  const formId = useId();
  const box = useRef<HTMLDivElement>(null);
  const liveEntity = useLiveEntity();
  const firstProblem = names.find((name) => errors[name]);
  useEffect(() => {
    if (firstProblem) box.current?.querySelector<HTMLElement>(`[data-field="${firstProblem}"] :is(input, textarea, button)`)?.focus();
  }, [firstProblem]);
  // a span the form holds both days of is picked in one calendar; its days have no field of their own
  const covered = new Set(names.flatMap((name) => spanOf(fields[name], names) ?? []));
  return (
    <div ref={box} className={cn("grid gap-x-5 gap-y-4", columns === 2 ? "grid-cols-2 narrow:grid-cols-1" : "grid-cols-1")}>
      {names.map((name) => {
        const field = fields[name];
        if (!field || covered.has(name)) return null;
        const id = `${formId}-${name}`;
        const label = field.label || name;
        const [first, last] = spanOf(field, names) ?? [];
        if (first && last)
          return (
            <div key={name} data-field={name} className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={id} className="text-small font-medium text-ink">
                {label}
              </label>
              <SpanButton
                id={id}
                text={spanText(draft.values[first], draft.values[last])}
                from={parseDate(String(draft.values[first] ?? ""))}
                to={parseDate(String(draft.values[last] ?? ""))}
                invalid={Boolean(errors[first] ?? errors[last])}
                onPick={(from, to) => {
                  onChange(first, from && formatDate(from));
                  onChange(last, to && formatDate(to));
                }}
                className={cn(FIELD, FIELD_HEIGHT, "data-[invalid=true]:border-danger")}
              />
              {(errors[first] ?? errors[last]) && <ErrorText>{errors[first] ?? errors[last] ?? ""}</ErrorText>}
            </div>
          );
        if (field.readonly) return <Fixed key={name} name={name} label={label} value={formatValue(field, draft.values[name])} />;
        return (
          <div key={name} data-field={name} data-live-path={fieldPathOf(liveEntity, name)} className={cn("group/field flex min-w-0 flex-col gap-1.5", field.type === "longtext" && "col-span-full")}>
            <label htmlFor={id} className="text-small font-medium text-ink">
              {label}
              {field.required && (
                <span aria-hidden className="text-danger">
                  {" *"}
                </span>
              )}
            </label>
            <FieldEditor id={id} module={module} field={field} label={label} value={draft.values[name] ?? null} title={draft.titles[name]} invalid={Boolean(errors[name])} values={draft.values} onChange={(value, title) => onChange(name, value, title)} />
            {errors[name] ? <ErrorText>{errors[name]}</ErrorText> : field.help ? <p className={cn("text-small text-ink-muted", compact && "hidden group-focus-within/field:block")}>{field.help}</p> : null}
          </div>
        );
      })}
      {computed.map((name) => {
        const field = fields[name];
        if (!field?.formula) return null;
        const read = Object.fromEntries(namesIn(field.formula).map((used) => [used, formulaInput(fields[used], draft.values[used])]));
        const worked = evaluate(field.formula, read);
        const value = worked ?? (shown[name] as Value | undefined) ?? null;
        return <Fixed key={name} name={name} label={field.label || name} value={formatValue(field, value)} />;
      })}
    </div>
  );
}

// A value the form shows but nobody types: a readonly field (an action's preview fills it) or a worked-out formula.
function Fixed({ name, label, value }: { name: string; label: string; value: string }) {
  return (
    <div data-field={name} className="flex min-w-0 flex-col gap-1.5">
      <p className="text-small font-medium text-ink">{label}</p>
      <output aria-live="polite" className="flex min-h-10 items-center whitespace-pre-line rounded-control bg-surface-sunken px-3 py-2 text-body text-ink">
        {value === "" ? <span className="text-ink-faint">–</span> : value}
      </output>
    </div>
  );
}
