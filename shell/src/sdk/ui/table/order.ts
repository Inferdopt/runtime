import { useState } from "react";
import { compare, isEmpty, listOf, numericOf, textOf, typeOf, valueOf } from "./values";
import type { Row, TableColumn } from "./types";

// Sorting and filtering per column, and the order rows stand in. The order is worked out when the sort or a filter
// changes, not on every typed value, so a row does not jump away under the cursor while it is changed (as in Excel).
// Rows added since stay at the end until the next sort.

export type Sort = { key: string; direction: "asc" | "desc" } | null;

export type Filter =
  // text, e-mail, phone, links: contains these letters
  | { kind: "text"; text: string }
  // numbers, amounts, percents, formulas: from … to
  | { kind: "range"; min: number | null; max: number | null }
  // days: from … to (ISO)
  | { kind: "days"; from: string | null; to: string | null }
  // status, labels, people, a check ("true" / "false"): one of these
  | { kind: "pick"; values: string[] };

export type Filters = Record<string, Filter>;

export function filterActive(filter: Filter | undefined): boolean {
  if (!filter) return false;
  if (filter.kind === "text") return filter.text.trim() !== "";
  if (filter.kind === "range") return filter.min !== null || filter.max !== null;
  if (filter.kind === "days") return filter.from !== null || filter.to !== null;
  return filter.values.length > 0;
}

function passes(value: unknown, column: TableColumn, filter: Filter): boolean {
  if (filter.kind === "text") return textOf(value, column).toLowerCase().includes(filter.text.trim().toLowerCase());
  if (filter.kind === "range") {
    const number = numericOf(value);
    if (number === null) return false;
    // a percent's bounds are typed as percents
    const scale = column.type === "percent" || column.format === "percent" ? 100 : 1;
    return (filter.min === null || number * scale >= filter.min) && (filter.max === null || number * scale <= filter.max);
  }
  if (filter.kind === "days") {
    if (isEmpty(value)) return false;
    const day = String(value);
    return (filter.from === null || day >= filter.from) && (filter.to === null || day <= filter.to);
  }
  if (typeOf(column) === "check") return filter.values.includes(String(Boolean(value)));
  const values = listOf(value);
  if (!values.length) return filter.values.includes("");
  return values.some((item) => filter.values.includes(item));
}

// Whether a row stands under the filters, but for the one of `skip` (the status switch counts beside its own filter).
export function rowPasses(row: Row, filters: Filters, columns: Map<string, TableColumn>, skip?: string): boolean {
  return Object.entries(filters).every(([key, filter]) => {
    const column = columns.get(key);
    if (key === skip || !column || !filterActive(filter)) return true;
    return passes(valueOf(row, column, columns), column, filter);
  });
}

function computeOrder(rows: Row[], rowKey: string, columns: Map<string, TableColumn>, sort: Sort, filters: Filters): string[] {
  const active = Object.entries(filters).filter(([key, filter]) => columns.has(key) && filterActive(filter));
  let list = rows;
  if (active.length) {
    list = rows.filter((row) =>
      active.every(([key, filter]) => {
        const column = columns.get(key) as TableColumn;
        return passes(valueOf(row, column, columns), column, filter);
      }),
    );
  }
  const column = sort ? columns.get(sort.key) : undefined;
  if (sort && column) {
    const sign = sort.direction === "asc" ? 1 : -1;
    const keyed = list.map((row) => ({ row, value: valueOf(row, column, columns) }));
    keyed.sort((a, b) => {
      const emptyA = isEmpty(a.value);
      const emptyB = isEmpty(b.value);
      if (emptyA || emptyB) return Number(emptyA) - Number(emptyB);
      return sign * compare(a.value, b.value, column);
    });
    list = keyed.map((entry) => entry.row);
  }
  return list.map((row) => String(row[rowKey]));
}

type Kept = { rows: Row[]; rowKey: string; columns: Map<string, TableColumn>; sort: Sort; filters: Filters; ids: string[]; known: Set<string> };

export function useOrder(rows: Row[], rowKey: string, columns: Map<string, TableColumn>, sort: Sort, filters: Filters): string[] {
  const [kept, setKept] = useState<Kept | null>(null);
  if (kept && kept.rows === rows && kept.rowKey === rowKey && kept.columns === columns && kept.sort === sort && kept.filters === filters) return kept.ids;
  const ids = rows.map((row) => String(row[rowKey]));
  const known = new Set(ids);
  const fresh = kept ? ids.filter((id) => !kept.known.has(id)) : ids;
  const resorted = !kept || kept.sort !== sort || kept.filters !== filters || fresh.length > ids.length / 2;
  const order = resorted ? computeOrder(rows, rowKey, columns, sort, filters) : [...kept.ids.filter((id) => known.has(id)), ...fresh];
  setKept({ rows, rowKey, columns, sort, filters, ids: order, known });
  return order;
}
