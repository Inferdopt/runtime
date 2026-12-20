import { AtSign, Calendar, CircleDot, Euro, Globe, Hash, Link2, Percent, Phone, SquareCheck, Tags, Type, UserRound, type LucideIcon } from "lucide-react";
import type { ColumnType, TableColumn } from "./types";
import { typeOf } from "./values";

// What kind of value a column holds, as a small faint icon before its heading (the shell's TableCells.tsx
// TYPE_ICONS, proto/workshop-overhaul); a formula has an italic fx, it cannot be typed in.
const ICONS: Record<Exclude<ColumnType, "formula">, LucideIcon> = {
  text: Type,
  number: Hash,
  money: Euro,
  percent: Percent,
  date: Calendar,
  status: CircleDot,
  labels: Tags,
  person: UserRound,
  check: SquareCheck,
  email: AtSign,
  phone: Phone,
  url: Globe,
  link: Link2,
};

export function TypeIcon({ column }: { column: TableColumn }) {
  const type = typeOf(column);
  if (type === "formula") {
    return (
      <span className="w-3.5 flex-none text-center font-serif text-small leading-none text-(--ui-muted) italic" aria-hidden>
        fx
      </span>
    );
  }
  const Icon = ICONS[type];
  return <Icon className="flex-none text-(--ui-faint)" size={14} strokeWidth={2} aria-hidden />;
}

// A manifest field's type as a table column's (the canvas's table and the shell's lists draw the same icons and
// values): a choice is a status, a reference a link, a person the team.
export const FIELD_COLUMNS: Record<string, Exclude<ColumnType, "formula">> = {
  int: "number", decimal: "number", money: "money", percent: "percent", date: "date", choice: "status",
  bool: "check", person: "person", email: "email", phone: "phone", url: "url", ref: "link",
}; // prettier-ignore

// the icon of a manifest field's type before its heading, as the table has it
export function FieldIcon({ type }: { type: string }) {
  const Icon = ICONS[FIELD_COLUMNS[type] ?? (type === "datetime" ? "date" : "text")];
  return <Icon className="flex-none text-(--ui-faint)" size={14} strokeWidth={2} aria-hidden />;
}
