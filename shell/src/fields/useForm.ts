import { useRef, useState } from "react";
import { ApiError, messageOf, type Field, type Value } from "../api";
import { readDraft, toDraft, type Draft } from "./draft";

// One form: what was typed, what is wrong at which field, and the sending. The server's complaint about a field
// (`error.field`) lands at that field; anything else is shown once, above the buttons.
export function useForm(fields: Record<string, Field>, names: string[], start: () => Draft) {
  const [draft, setDraft] = useState(start);
  const touched = useRef(new Set<string>());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const change = (name: string, value: Value, title?: string) => {
    setDraft((current) => ({ values: { ...current.values, [name]: value }, titles: title === undefined ? current.titles : { ...current.titles, [name]: title } }));
    touched.current.add(name);
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => field !== name)));
  };

  // What the module's code filled in (lib preview) goes into the fields the person has not typed into themselves.
  const fill = (values: Record<string, unknown>, titles: Record<string, string>) => {
    const open = names.filter((name) => !touched.current.has(name) && name in values);
    if (!open.length) return;
    const filled = toDraft(fields, open, values, Object.fromEntries(Object.entries(titles).map(([name, title]) => [name, { entity: "", id: "", title }])));
    setDraft((current) => {
      const changed = open.filter((name) => filled.values[name] !== current.values[name] || filled.titles[name] !== current.titles[name]);
      if (!changed.length) return current;
      return { values: { ...current.values, ...filled.values }, titles: { ...current.titles, ...filled.titles } };
    });
  };

  // what the person typed or picked themselves: the rest the runtime works out (lib preview) and so decides again
  const typed = (values: Record<string, Value>) => Object.fromEntries(Object.entries(values).filter(([name]) => touched.current.has(name)));

  const submit = async (send: (values: Record<string, Value>) => Promise<void>) => {
    const read = readDraft(fields, names, draft);
    setErrors(read.errors);
    setProblem(null);
    if (Object.keys(read.errors).length) return;
    setBusy(true);
    try {
      await send(read.values);
    } catch (error) {
      if (error instanceof ApiError && error.field && names.includes(error.field)) setErrors({ [error.field]: error.message });
      else setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  return { draft, errors, problem, busy, change, fill, typed, submit };
}

export type Form = ReturnType<typeof useForm>;
