import { useEffect, useState } from "react";
import type { Field, Value } from "../api";
import { useOrg } from "../org";
import { readDraft } from "./draft";
import type { Form } from "./useForm";

const QUIET_MS = 300;

// While a form is typed, the runtime works out the record as it would be saved (defaults, the module's `on_save`
// code: an article's name and price, a rental's days) and the fields the person has not typed into show it.
// Whatever the runtime refuses at this point (a field still missing, `_refused`) waits for the real save to be said.
export function usePreview(module: string, entity: string, fields: Record<string, Field>, names: string[], form: Form, fixed: Record<string, Value> = {}, recordId?: string): { values: Record<string, unknown> } {
  const { api } = useOrg();
  const [values, setValues] = useState<Record<string, unknown>>({});
  const typed = form.typed(readDraft(fields, names, form.draft).values);
  const key = JSON.stringify([typed, fixed]);
  const { fill } = form;

  useEffect(() => {
    const control = new AbortController();
    const timer = window.setTimeout(() => {
      const given = JSON.parse(key) as [Record<string, Value>, Record<string, Value>];
      api.preview(module, entity, { ...given[1], ...given[0] }, recordId, control.signal).then(
        (record) => {
          if (record._refused) return;
          const titles = Object.fromEntries(Object.entries(record._refs ?? {}).flatMap(([name, ref]) => (ref ? [[name, ref.title]] : [])));
          setValues(record);
          fill(record, titles);
        },
        () => undefined,
      );
    }, QUIET_MS);
    return () => {
      window.clearTimeout(timer);
      control.abort();
    };
    // `fill` changes with every keystroke; what is asked depends only on what is typed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, module, entity, recordId, key]);

  return { values };
}
