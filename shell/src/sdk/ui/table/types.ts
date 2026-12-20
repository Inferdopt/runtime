import type { ReactNode } from "react";
import type { Row } from "../style";

// What a column holds. Each type has its own header icon, its own way of being shown and its own editor (Cell.tsx,
// Editor.tsx); copying writes it as text, pasting reads text the way people type it (values.ts).
export type ColumnType =
  | "text"
  | "number"
  // euros, two places, right aligned in tabular figures
  | "money"
  // stored as a fraction (0.05), shown as „5 %“
  | "percent"
  // an ISO day („2026-12-14“)
  | "date"
  // one of `options`, as a soft pill in its tone
  | "status"
  // several of `options`, as grey pills
  | "labels"
  // one person id, or several with `multiple`, from `people`
  | "person"
  | "check"
  | "email"
  | "phone"
  | "url"
  // the id of an entry elsewhere, one of `targets`
  | "link"
  // worked out from other columns of the row (`formula`), never typed
  | "formula";

// A step of a status as the shell's pills show it (ui/tones.ts): grey for every step on the way, blue for one that
// needs someone, green and red for won and lost. Without a tone a step is grey, and red where its word says it went
// wrong („abgelehnt“, „überfällig“).
export type Tone = "gray" | "blue" | "green" | "red";
export type Option = { value: string; label?: string; tone?: Tone };

export type Person = { id: string; name: string };

// What an entry elsewhere is called (a customer of an order).
export type Target = { id: string; title: string };

// What a role may do with a column: see and change it, only see it, or not know it is there.
export type Access = "edit" | "read" | "hidden";

// What the footer works out for a column. Default by type: amounts and numbers sum, rates (`per`, „Satz“, „Preis
// je …“) and percents average, checks count the ticked ones, the first column counts the rows.
export type Total = "sum" | "avg" | "count" | "none";

export type TableColumn = {
  // the field's name in the row
  key: string;
  // the header, one or two words
  label: string;
  // default "text"
  type?: ColumnType;
  // status and labels: the steps, in order
  options?: Option[];
  // person: who can be chosen
  people?: Person[];
  // person: several at once, shown as a stack
  multiple?: boolean;
  // link: the entries that can be linked
  targets?: Target[];
  // formula: same-row arithmetic over number columns as the shell's fields have it (lib/formula.ts), e.g.
  // "menge * preis * (1 - rabatt)"; + - * / ( ), round(x, n), coalesce(a, b); lower-case names
  formula?: string;
  // formula: how the result is written; default "number"
  format?: "number" | "money" | "percent";
  // number: places after the comma; default up to 2
  decimals?: number;
  // number: a unit written after the value („Std.“)
  unit?: string;
  // money: a price for one of this unit („Std.“), a rate; the footer then averages instead of adding up
  per?: string;
  // what is worth knowing about the column, behind the (i) in its header
  info?: string;
  // money and calculation (margin, discount, cost, rates, wages, turnover): a marker in the role matrix, and
  // suggestRights keeps it with the leading role. Default from the name and type (roles.ts `isSensitive`)
  sensitive?: boolean;
  // whether the role matrix shows it among the few main fields or folds it under „weitere Felder“. Default: the
  // field naming the entry, a status, a person, a date, an amount and every sensitive field, about six (roles.ts)
  importance?: "main" | "more";
  // its width in px; default as wide as its content needs
  width?: number;
  // what the footer works out; default by type (Total)
  total?: Total;
};

export type { Row };

// A role of an app, as the role matrix and RoleView name it. `kind` says how suggestRights treats it: the leading
// role (owner, management) decides about money, the office keeps contacts, the field does the work. Default from
// the name, the first role leading.
export type Role = { id: string; name: string; kind?: "lead" | "office" | "field" };

// Who may do what. Without rights everything is editable that has a callback to write it.
export type TableRights = {
  // per column; a column not named here is "edit" (formulas are always "read")
  columns?: Record<string, Access>;
  // which rows may be changed: all, or only those the person made themselves
  rows?: "all" | "own";
  // the person looking, compared with `ownerField` when rows are "own"
  me?: string;
  // default "created_by"
  ownerField?: string;
  // may add rows (the empty last row); default: when onCreate is given
  create?: boolean;
  // may delete rows; default: when onDelete is given
  delete?: boolean;
  // what the system proposed and no person has touched yet (column keys, "rows", "create", "delete"): the role matrix
  // draws it in blue until someone changes it (suggestRights fills it, RoleMatrix takes a key out when it is changed)
  suggested?: string[];
};

// A step a row offers, named by its verb („Genehmigen“); `busy` while it runs.
export type RowAction = { key: string; label: string; busy?: boolean; run: () => void };

export type DataTableProps = {
  // one to four words („Aufträge“)
  title: string;
  // the footer's first words; default how many rows („**32** Aufträge“, after a filter „**9** von 32“)
  statement?: ReactNode;
  // what the table shows and where the rows come from, behind the (i)
  info?: string;
  // the rows as useList gives them; each needs an id (`rowKey`). While they are not there yet (`undefined`) the
  // table is a ghost
  rows: Row[] | undefined;
  // the columns in their order; the first names the row, stays put when the table scrolls sideways and opens the entry
  columns: TableColumn[];
  // default "id"
  rowKey?: string;
  // what one row is called, singular and plural; default ["Eintrag", "Einträge"]
  noun?: [string, string];
  // what the person looking may change; default: everything that has a callback to write it
  rights?: TableRights;
  // before the data: the table's shape at its real size, grey and breathing
  ghost?: boolean;
  // the whole height in px (title, status switch and card); default 704
  height?: number;
  // a cell changed (typed, picked, pasted, cleared)
  onChange?: (rowId: string, field: string, value: unknown) => void;
  // a row was added from the empty last row or by pasting past the end; the parent gives it its id
  onCreate?: (values: Row) => void;
  // rows picked at their numbers were deleted
  onDelete?: (rowIds: string[]) => void;
  // the first column's name was clicked: open the entry
  onOpen?: (rowId: string) => void;
  // what a cell says by its colour, from its row and the column's key: red where it is late or went wrong, green
  // where it went well, blue where it needs someone. Default none
  tone?: (row: Row, key: string) => Tone | undefined;
  // what each row offers now, as quiet buttons at its end; a row that offers nothing shows none
  actions?: (row: Row) => RowAction[];
};
