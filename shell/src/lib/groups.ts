import type { AggregateRow, Field, Value, Where } from "../api";
import { formatValue } from "./format";
import { toneOf, type Tone } from "./screens";

// A group of a list (`group_by`): the records whose field holds `value` (null: none), its name and how many it holds.
export type ListGroup = { key: string; value: Value; label: string; tone: Tone | null; count: number };

// The groups in the field's own order: a choice's options as declared, yes before no, records and people by name;
// those without a value last. A group without records is left out.
export function listGroups(field: Field, rows: AggregateRow[], without: string): ListGroup[] {
  const counted = rows.flatMap((row) => (Number(row.count) > 0 ? [{ value: (row.group ?? null) as Value, title: row.title, count: Number(row.count) }] : []));
  const rank = (value: Value) => {
    if (value === null) return Number.POSITIVE_INFINITY;
    if (field.type === "choice") return field.options?.findIndex((option) => option.value === value) ?? 0;
    if (field.type === "bool") return value ? 0 : 1;
    return 0;
  };
  const named = counted.map(({ value, title, count }) => ({
    key: value === null ? "" : String(value),
    value,
    label: value === null ? without : field.type === "ref" || field.type === "person" ? String(title ?? "") || without : formatValue(field, value),
    tone: field.type === "choice" && value !== null ? toneOf(field, String(value)) : null,
    count,
  }));
  return named.sort((one, other) => rank(one.value) - rank(other.value) || one.label.localeCompare(other.label, "de"));
}

// What finds a group's records.
export function groupWhere(field: string, group: ListGroup): Where {
  return { [field]: group.value === null ? { null: true } : group.value };
}

// Which records of which group a page shows: `offset` and `limit` within the group.
export type Slice = { group: number; offset: number; limit: number };

// The pages of a grouped list, each `room` px high: a group's heading (`headPx`) above its rows (`rowPx`), also on the
// next page where a group goes on; a heading never stands alone at the foot of a page.
export function groupedPages(counts: number[], room: number, rowPx: number, headPx: number): Slice[][] {
  const pages: Slice[][] = [];
  let page: Slice[] = [];
  let left = room;
  counts.forEach((count, group) => {
    for (let offset = 0; offset < count; ) {
      if (page.length && left < headPx + rowPx) {
        pages.push(page);
        page = [];
        left = room;
      }
      const limit = Math.min(count - offset, Math.max(1, Math.floor((left - headPx) / rowPx)));
      page.push({ group, offset, limit });
      offset += limit;
      left -= headPx + limit * rowPx;
    }
  });
  if (page.length) pages.push(page);
  return pages;
}
