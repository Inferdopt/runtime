import type { DataRecord, Field, Meta, Value } from "../api";
import { copy } from "../copy";
import { editText, isBlank, parseInput } from "../lib/format";
import { defaultValues } from "../lib/screens";

// A form holds what the person typed (text as typed, "1.250,00") next to the titles of what they picked; it
// becomes API values only when it is sent, so a half-typed number is never lost or silently changed.
export type Draft = { values: Record<string, Value>; titles: Record<string, string> };

const PICKED = new Set(["bool", "choice", "ref", "person", "file"]);

export function isTyped(field: Field): boolean {
  return !PICKED.has(field.type);
}

export function toDraft(fields: Record<string, Field>, names: string[], values: Record<string, unknown>, refs: DataRecord["_refs"] = {}): Draft {
  const draft: Draft = { values: {}, titles: {} };
  for (const name of names) {
    const field = fields[name];
    if (!field) continue;
    const value = values[name] ?? null;
    draft.values[name] = isTyped(field) ? editText(field, value) : field.type === "bool" ? Boolean(value) : (value as Value);
    const title = refs?.[name]?.title;
    if (title) draft.titles[name] = title;
  }
  return draft;
}

// A new record's form: its declared defaults, then what the place it was opened from already knows.
export function newDraft(fields: Record<string, Field>, names: string[], me: Meta["me"], initial: Record<string, Value> = {}, initialTitles: Record<string, string> = {}): Draft {
  const defaults = defaultValues(fields, names, me);
  const draft = toDraft(fields, names, { ...defaults.values, ...initial });
  return { ...draft, titles: { ...draft.titles, ...defaults.titles, ...initialTitles } };
}

export function readDraft(fields: Record<string, Field>, names: string[], draft: Draft): { values: Record<string, Value>; errors: Record<string, string> } {
  const values: Record<string, Value> = {};
  const errors: Record<string, string> = {};
  for (const name of names) {
    const field = fields[name];
    if (!field) continue;
    const raw = draft.values[name] ?? null;
    const parsed = isTyped(field) ? parseInput(field, String(raw ?? "")) : ({ ok: true, value: raw } as const);
    if (!parsed.ok) errors[name] = parsed.message;
    else if (field.required && isBlank(parsed.value)) errors[name] = copy.errors.required;
    else values[name] = parsed.value;
  }
  return { values, errors };
}
