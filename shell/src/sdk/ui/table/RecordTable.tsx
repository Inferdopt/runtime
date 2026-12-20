import type { Format, Row } from "../style";
import { DataTable } from "./DataTable";
import type { ColumnType } from "./types";

// The table's first placeholder (rows, columns with a type, onOpen with the row) kept for code written against it,
// above all the workshop's earlier runs: it draws the DataTable, read only.

export type RecordTableColumn = {
  // the field it shows; a reference is written by its title
  key: string;
  // its name over the column, one or two words
  label: string;
  // how its values are written. Default: `text`; figures stand right-aligned
  type?: "text" | "date" | Format;
};

export type RecordTableProps = {
  // one to four words („Offene Aufträge“)
  title: string;
  // the entries; while they are not there yet (`undefined`) the table is a ghost
  rows: Row[] | undefined;
  // the columns in their order; the first names the entry
  columns: RecordTableColumn[];
  // makes the first column's name pressable: called with its entry (to open it)
  onOpen?: (row: Row) => void;
  // what the (i) explains: which entries stand here
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

const TYPES: Record<NonNullable<RecordTableColumn["type"]>, ColumnType> = { text: "text", date: "date", number: "number", count: "number", money: "money", percent: "percent" };

/** @deprecated draw a `DataTable`: it takes the same `title`, `rows`, `info` and `ghost`, columns with more types */
export function RecordTable({ title, rows, columns, onOpen, info, ghost }: RecordTableProps) {
  const open = onOpen && rows ? (id: string) => {
    const row = rows.find((entry) => String(entry.id) === id);
    if (row) onOpen(row);
  } : undefined;
  // as high as its rows, up to the DataTable's own height
  const height = Math.min(704, 120 + Math.max(rows?.length ?? 5, 1) * 40);
  return <DataTable title={title} info={info} ghost={ghost} rows={rows} height={height} columns={columns.map((column) => ({ key: column.key, label: column.label, type: TYPES[column.type ?? "text"], decimals: column.type === "count" ? 0 : undefined }))} onOpen={open} />;
}
