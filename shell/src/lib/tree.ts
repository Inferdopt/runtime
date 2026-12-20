import type { AggregateRow, DataRecord } from "../api";

// How far up a search follows the records a match hangs from; a tree deeper than this is not one people read.
export const TREE_DEPTH_AT_MOST = 32;

// A row of a tree: a record at its depth, how many hang from it, whether it is folded open, whether a search found it.
export type TreeRow = { record: DataRecord; depth: number; count: number; open: boolean; match: boolean };

// How many records hang from each record, by its id (a count grouped by `parent`).
export function childCounts(rows: AggregateRow[]): Map<string, number> {
  return new Map(rows.flatMap((row) => (row.group ? [[String(row.group), Number(row.count)] as const] : [])));
}

// The rows a tree shows: each record, and under one folded open the records that hang from it, one step further in.
// A record that would hang under itself (a loop of parents) is drawn once.
export function treeRows(top: DataRecord[], childrenOf: (id: string) => DataRecord[] | undefined, counts: Map<string, number>, isOpen: (id: string) => boolean, matches?: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (records: DataRecord[], depth: number, above: ReadonlySet<string>) => {
    for (const record of records.filter((one) => !above.has(one.id))) {
      const open = isOpen(record.id);
      rows.push({ record, depth, count: counts.get(record.id) ?? 0, open, match: matches?.has(record.id) ?? false });
      if (open) walk(childrenOf(record.id) ?? [], depth + 1, new Set([...above, record.id]));
    }
  };
  walk(top, 0, new Set());
  return rows;
}

// The records a search found and every record they hang from, fetched a level at a time by their ids.
export async function withAncestors(found: DataRecord[], parent: string, fetch: (ids: string[]) => Promise<DataRecord[]>): Promise<DataRecord[]> {
  const known = new Map(found.map((record) => [record.id, record]));
  const missing = () => [...new Set([...known.values()].map((record) => record[parent]).filter((id): id is string => typeof id === "string" && id !== "" && !known.has(id)))];
  for (let round = 0, wanted = missing(); wanted.length > 0 && round < TREE_DEPTH_AT_MOST; round += 1, wanted = missing()) {
    const fetched = await fetch(wanted);
    if (fetched.length === 0) break;
    for (const record of fetched) known.set(record.id, record);
  }
  return [...known.values()];
}

// The tree of what a search found: the records at the top whose parent is not among them, each record's children
// those that name it, and folded open every record on the way to a match.
export function foundTree(records: DataRecord[], parent: string, matches: ReadonlySet<string>): { top: DataRecord[]; children: Map<string, DataRecord[]>; path: Set<string> } {
  const ids = new Set(records.map((record) => record.id));
  const children = new Map<string, DataRecord[]>();
  for (const record of records) {
    const above = record[parent];
    if (typeof above === "string" && ids.has(above)) children.set(above, [...(children.get(above) ?? []), record]);
  }
  const byId = new Map(records.map((record) => [record.id, record]));
  const path = new Set<string>();
  for (const id of matches) {
    for (let above = byId.get(id)?.[parent], steps = 0; typeof above === "string" && byId.has(above) && !path.has(above) && steps < TREE_DEPTH_AT_MOST; above = byId.get(above)?.[parent], steps += 1) path.add(above);
  }
  const top = records.filter((record) => !(typeof record[parent] === "string" && ids.has(record[parent] as string)));
  return { top, children, path };
}
