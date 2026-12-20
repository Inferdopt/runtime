import type { Field } from "../api";

const SIGNED_TYPES: ReadonlySet<Field["type"]> = new Set(["money", "decimal", "percent"]);

// A figure with a sign reads by it (decided 2026-12-02: positive green, negative red): a negative amount always red, a
// positive one green where its field runs both ways (`signed`) or where it is a change against before. Counts and
// amounts that only ever run one way stay ink.
export function signClass(field: Pick<Field, "type" | "signed"> | undefined, value: unknown, change = false): string | undefined {
  if (!field || !SIGNED_TYPES.has(field.type) || value === null || value === undefined || value === "") return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return undefined;
  if (number < 0) return "text-danger";
  return field.signed || change ? "text-success" : undefined;
}
