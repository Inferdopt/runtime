import { typeOf } from "./values";
import type { Access, Row, TableColumn, TableRights } from "./types";

// What the person looking may do, worked out once per column and per row from `rights` and the callbacks given:
// what nobody can write (no onChange, a formula) is read only, whatever the rights say.

export function columnAccess(column: TableColumn, rights: TableRights | undefined, canWrite: boolean): Access {
  const access = rights?.columns?.[column.key] ?? "edit";
  if (access === "hidden") return "hidden";
  if (access === "read" || !canWrite || typeOf(column) === "formula") return "read";
  return "edit";
}

export const ownerFieldOf = (rights: TableRights | undefined) => rights?.ownerField ?? "created_by";

// Whether the person may change this row at all: every row, or only those they made.
export function rowEditable(row: Row, rights: TableRights | undefined): boolean {
  if (rights?.rows !== "own") return true;
  return rights.me !== undefined && row[ownerFieldOf(rights)] === rights.me;
}

// The (i) in a column's header: what the column is, then why it cannot be changed here, in plain words.
export function headerInfo(column: TableColumn, access: Access, rights: TableRights | undefined, canWrite: boolean, formulaWords?: string): string | undefined {
  const parts: string[] = [];
  if (column.info) parts.push(column.info);
  if (typeOf(column) === "formula") parts.push(`Wird berechnet${formulaWords ? `: ${formulaWords}` : ""}. Darum nur lesbar.`);
  else if (access === "read" && canWrite) parts.push("Deine Rolle kann diese Spalte lesen, aber nicht ändern.");
  if (access === "edit" && rights?.rows === "own") parts.push("Ändern kannst du sie nur in Zeilen, die du selbst angelegt hast.");
  return parts.length ? parts.join(" ") : undefined;
}
