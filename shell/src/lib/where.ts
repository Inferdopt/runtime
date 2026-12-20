import type { Field, ListQuery, Value, Where } from "../api";

// What a list shows lives in the address, so a tile, a related group or a colleague's link opens exactly that view:
// ?q=müller&sort=-total&page=2&f.status=sent&f.valid_until=2026-11-01..2026-11-30
// A condition the filter controls cannot show (a tile's `total >= 1000`) travels whole, as `w` with its name `wl`.
type Fixed = { where: Where; label: string };
export type ListState = { q: string; sort: string; page: number; filters: Record<string, string>; fixed: Fixed | null };
export type Behind = Pick<ListState, "filters" | "fixed">;

const FILTER_PREFIX = "f.";
// where the address holds a list's filter by `field` (an overview's step row sets it for the list under it)
export const filterKey = (field: string) => `${FILTER_PREFIX}${field}`;
const RANGE = "..";
const NO_VALUE = "null";

function readFixed(search: URLSearchParams): Fixed | null {
  try {
    const where = JSON.parse(search.get("w") ?? "") as unknown;
    return where && typeof where === "object" && !Array.isArray(where) ? { where: where as Where, label: search.get("wl") ?? "" } : null;
  } catch {
    return null;
  }
}

export function readListState(search: URLSearchParams, defaultSort: string): ListState {
  const page = Number(search.get("page"));
  return {
    q: search.get("q") ?? "",
    sort: search.get("sort") ?? defaultSort,
    page: Number.isInteger(page) && page > 1 ? page : 1,
    filters: Object.fromEntries([...search].filter(([key, value]) => key.startsWith(FILTER_PREFIX) && value !== "").map(([key, value]) => [key.slice(FILTER_PREFIX.length), value])),
    fixed: readFixed(search),
  };
}

export function writeListState(state: ListState, defaultSort: string): string {
  const search = new URLSearchParams();
  if (state.q) search.set("q", state.q);
  if (state.sort !== defaultSort) search.set("sort", state.sort);
  if (state.page > 1) search.set("page", String(state.page));
  for (const [field, value] of Object.entries(state.filters)) if (value !== "") search.set(`${FILTER_PREFIX}${field}`, value);
  if (state.fixed) {
    search.set("w", JSON.stringify(state.fixed.where));
    if (state.fixed.label) search.set("wl", state.fixed.label);
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function rangeOf(raw: string | undefined): { from: string; to: string } {
  const [from = "", to = ""] = (raw ?? "").split(RANGE);
  return { from, to };
}

export function rangeText(from: string, to: string): string {
  return from || to ? `${from}${RANGE}${to}` : "";
}

function condition(field: Field | undefined, raw: string): Where[string] {
  if (raw === NO_VALUE) return { null: true };
  if (field?.type === "bool") return raw === "true";
  if (field?.type === "date" || field?.type === "datetime") {
    if (!raw.includes(RANGE)) return raw;
    const { from, to } = rangeOf(raw);
    return { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
  }
  return raw;
}

export function buildWhere(filters: Record<string, string>, fields: Record<string, Field>): Where {
  return Object.fromEntries(Object.entries(filters).filter(([, raw]) => raw !== "").map(([name, raw]) => [name, condition(fields[name], raw)]));
}

type Ops = Exclude<Where[string], Value>;
const plain = (value: Where[string]): value is Value => value === null || typeof value !== "object";
const ops = (value: Where[string]): Ops => (plain(value) ? (value === null ? { null: true } : { eq: value }) : value);

// Several wheres that must all hold: the screen's own, the one a link brought, the person's filters. Two different
// values wanted for one field stay two conditions, so the list is rightly empty instead of quietly wider.
export function mergeWhere(...wheres: (Where | undefined | null)[]): Where {
  const merged: Where = {};
  for (const where of wheres)
    for (const [field, wanted] of Object.entries(where ?? {})) {
      const before = merged[field];
      if (before === undefined) merged[field] = wanted;
      else {
        const [left, right] = [ops(before), ops(wanted)];
        const clash = left.eq !== undefined && right.eq !== undefined && left.eq !== right.eq;
        merged[field] = { ...left, ...right, ...(clash ? { in: [left.eq as Value] } : {}) };
      }
    }
  return merged;
}

// The list behind a figure. Plain equalities become filters the person can see and change; anything else goes
// along whole, under the figure's name.
export function behindOf(where: Where | undefined, label: string): Behind {
  const conditions = Object.entries(where ?? {});
  if (conditions.every(([, wanted]) => plain(wanted))) return { filters: Object.fromEntries(conditions.map(([name, value]) => [name, value === null ? NO_VALUE : String(value)])), fixed: null };
  return { filters: {}, fixed: { where: where ?? {}, label } };
}

export function nextSort(current: string, column: string): string {
  return current === column ? `-${column}` : column;
}

// The first key of a sort decides the arrow; the others (`-fit,title`) only break ties.
export function sortOf(sort: string): { field: string; descending: boolean } {
  const first = sort.split(",")[0] ?? sort;
  return first.startsWith("-") ? { field: first.slice(1), descending: true } : { field: first, descending: false };
}

// What a list screen asks for one page: its own `where` is added by the server from `screen`. The list loads anew
// whenever this changes, so two lists of one entity never show each other's rows.
export function listQuery(screen: string, state: ListState, fields: Record<string, Field>, rows: number): ListQuery {
  return { q: state.q, screen, where: mergeWhere(state.fixed?.where, buildWhere(state.filters, fields)), sort: state.sort, limit: rows, offset: (state.page - 1) * rows };
}
