import { namesIn } from "../../../lib/formula";
import type { Access, Role, TableColumn, TableRights } from "./types";
import { numberKind, typeOf } from "./values";

// What the role matrix knows about fields and roles before a person decides: which fields are money and calculation
// („Alles im Controlling ist doch bissle sensitiver“, 10.12.), which few fields it shows first, and a first
// proposal of who may do what. The model proposes, the person decides: the proposal is marked as such
// (`TableRights.suggested`) until someone changes it.

const MONEY_WORDS = /marge|rabatt|kosten|einkauf|\bek\b|(stunden|tages|verrechnungs|kalkulations)satz|gehalt|lohn|umsatz|deckungsbeitrag|kalkulation|gewinn|provision|skonto/i;
const CONTACT_WORDS = /kontakt|ansprech|e-?mail|telefon|handy|mobil|adresse|anschrift/i;
const LEAD_WORDS = /inhaber|geschäftsführ|leitung|leiter|chef|admin|controlling|buchhaltung/i;
const FIELD_WORDS = /monteur|fahrer|techniker|außendienst|lager|produktion|aushilfe|helfer|azubi|werkstatt/i;
// how many fields the matrix shows before „weitere Felder“
const MAIN_FIELDS = 6;

// Money and calculation: said by the column, else by its name, a rate (`per`), or a formula reading such a field
// (its result would give the hidden value back).
export function isSensitive(column: TableColumn, columns: TableColumn[] = [], seen = new Set<string>()): boolean {
  if (column.sensitive !== undefined) return column.sensitive;
  if (MONEY_WORDS.test(column.label) || MONEY_WORDS.test(column.key) || Boolean(column.per)) return true;
  if (typeOf(column) !== "formula" || !column.formula || seen.has(column.key)) return false;
  const next = new Set(seen).add(column.key);
  return namesIn(column.formula).some((name) => {
    const read = columns.find((other) => other.key === name);
    return read !== undefined && isSensitive(read, columns, next);
  });
}

export const isContact = (column: TableColumn) => ["email", "phone"].includes(typeOf(column)) || CONTACT_WORDS.test(column.label);

// The fields the matrix shows first: those a column marks `main`, the one naming the entry, every sensitive one, then
// a status, a person, a date and an amount while there is room for about six.
export function mainColumns(columns: TableColumn[]): Set<string> {
  const free = columns.filter((column) => column.importance !== "more");
  const picked = [...free.filter((column, index) => column.importance === "main" || index === 0 || isSensitive(column, columns)).map((column) => column.key)];
  const kinds: ((column: TableColumn) => boolean)[] = [(column) => typeOf(column) === "status", (column) => typeOf(column) === "person" && column.key !== "created_by", (column) => typeOf(column) === "date", (column) => numberKind(column) === "money"];
  for (const kind of kinds) {
    const found = free.find((column) => kind(column) && !picked.includes(column.key));
    if (found && picked.length < MAIN_FIELDS) picked.push(found.key);
  }
  return new Set(picked);
}

export function kindOf(role: Role, index: number): NonNullable<Role["kind"]> {
  if (role.kind) return role.kind;
  if (LEAD_WORDS.test(role.name)) return "lead";
  if (FIELD_WORDS.test(role.name)) return "field";
  return index === 0 ? "lead" : "office";
}

// A first proposal per role: money and calculation changes only the leading role, the office reads it, the field does
// not see it; contacts all read, the office (or, without one, the lead) changes them; who made an entry all read;
// everything else all change who work with it. The lead adds and deletes, the office adds, the field does neither.
export function suggestRights(columns: TableColumn[], roles: Role[]): Record<string, TableRights> {
  const kinds = roles.map(kindOf);
  const keeper = kinds.includes("office") ? "office" : "lead";
  return Object.fromEntries(
    roles.map((role, index) => {
      const kind = kinds[index] as NonNullable<Role["kind"]>;
      const proposal = (column: TableColumn): Access => {
        if (column.key === "created_by") return "read";
        if (isSensitive(column, columns)) return kind === "lead" ? "edit" : kind === "office" ? "read" : "hidden";
        if (isContact(column)) return kind === keeper ? "edit" : "read";
        return "edit";
      };
      // nobody types a formula
      const access = (column: TableColumn): Access => (typeOf(column) === "formula" && proposal(column) === "edit" ? "read" : proposal(column));
      const rights: TableRights = {
        columns: Object.fromEntries(columns.map((column) => [column.key, access(column)])),
        rows: "all",
        create: kind !== "field",
        delete: kind === "lead",
        suggested: [...columns.map((column) => column.key), "rows", "create", "delete"],
      };
      return [role.id, rights];
    }),
  );
}
