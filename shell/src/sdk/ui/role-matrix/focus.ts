import { isContact, isSensitive } from "../table/roles";
import type { Access, Role, TableColumn, TableRights } from "../table/types";
import { typeOf } from "../table/values";

// Only the decisions that matter (asked for on 10.12.: „fokussiert auf die wichtigen Entscheidungen“). A field stands open
// when the roles differ on it or it is sensitive (money and calculation, personal data), at most five, those that differ
// first; a rule for whole entries (which ones, adding, deleting) only when the roles differ on it. Everything that is
// the same for all roles is said in one quiet line under the matrix.

// how many fields stand open before the rest is folded into the line
export const FOCUS_FIELDS = 5;

export type RuleKey = "rows" | "create" | "delete";
export const RULE_KEYS: RuleKey[] = ["rows", "create", "delete"];

export const accessOf = (rights: TableRights | undefined, column: TableColumn): Access => {
  const access = rights?.columns?.[column.key] ?? "edit";
  return typeOf(column) === "formula" && access === "edit" ? "read" : access;
};

// a rule's value for a role: rows "all" or "own", adding and deleting yes or no
export const ruleOf = (rights: TableRights | undefined, key: RuleKey): string | boolean => (key === "rows" ? (rights?.rows ?? "all") : (rights?.[key] ?? true));

const same = (values: unknown[]) => values.every((value) => value === values[0]);
export const fieldDiffers = (column: TableColumn, roles: Role[], rights: Record<string, TableRights>) => !same(roles.map((role) => accessOf(rights[role.id], column)));
export const ruleDiffers = (key: RuleKey, roles: Role[], rights: Record<string, TableRights>) => !same(roles.map((role) => ruleOf(rights[role.id], key)));

// The fields and rules that stand open, in the table's order; what a person already touched stays open, so a column
// never vanishes under the pointer when its change makes the roles agree.
export function focusOf(columns: TableColumn[], roles: Role[], rights: Record<string, TableRights>, touched: ReadonlySet<string> = new Set()) {
  const weight = (column: TableColumn) => (fieldDiffers(column, roles, rights) ? 2 : 0) + (isSensitive(column, columns) || isContact(column) ? 1 : 0);
  const picked = columns
    .filter((column) => weight(column) > 0)
    .sort((a, b) => weight(b) - weight(a))
    .slice(0, FOCUS_FIELDS)
    .map((column) => column.key);
  const fields = columns.filter((column) => picked.includes(column.key) || touched.has(column.key)).map((column) => column.key);
  const rules = RULE_KEYS.filter((key) => ruleDiffers(key, roles, rights) || touched.has(key));
  return { fields, rules };
}

const ALL: Record<Access, string> = { edit: "alle ändern", read: "alle lesen", hidden: "niemand sieht sie" };

// The one line for everything folded: the folded fields by what all roles may do with them, the most common first
// („Alle anderen Felder: alle ändern · Angelegt von: alle lesen“), fields the roles differ on but that did not fit as
// a count, then the limits all roles share (that all add and delete goes without saying). `everything` when nothing at all stands open; "" when nothing is folded.
export function restOf(columns: TableColumn[], roles: Role[], rights: Record<string, TableRights>, focus: { fields: string[]; rules: RuleKey[] }, noun: string, everything = false): string {
  const first = rights[roles[0]?.id ?? ""];
  const rest = columns.filter((column) => !focus.fields.includes(column.key));
  const shared = rest.filter((column) => !fieldDiffers(column, roles, rights));
  const groups = (["edit", "read", "hidden"] as Access[]).map((access) => shared.filter((column) => accessOf(first, column) === access)).filter((group) => group.length);
  groups.sort((a, b) => b.length - a.length);
  const [rows, create, remove] = RULE_KEYS.map((key) => (focus.rules.includes(key) ? undefined : ruleOf(first, key)));
  const word = (group: TableColumn[]) => ALL[accessOf(first, group[0] as TableColumn)];
  const free = rows !== "own" && create !== false && remove !== false;
  if (everything && groups.length === 1 && shared.length === columns.length && word(groups[0] as TableColumn[]) === ALL.edit && free) return "Alle sehen und ändern alles.";
  // the most common group says „all other fields“ only when no field the roles differ on is folded with it
  const differing = rest.length - shared.length;
  const named = (group: TableColumn[], index: number) => (index === 0 && !differing ? (everything ? "Alle Felder" : "Alle anderen Felder") : group.length > 2 ? `${group.length} Felder` : group.map((column) => column.label).join(", "));
  const parts = [...(differing ? [`${differing} ${differing === 1 ? "weiteres Feld" : "weitere Felder"} je nach Rolle`] : []), ...groups.map((group, index) => `${named(group, index)}: ${word(group)}`)];
  if (rows === "own") parts.push(`nur eigene ${noun}`);
  if (create === false) parts.push("niemand legt neue an");
  if (remove === false) parts.push("niemand löscht");
  return parts.join(" · ");
}
