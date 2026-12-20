import { Check, ChevronDown, ChevronUp, Eye, EyeOff, LockKeyhole, Minus, Pencil, type LucideIcon } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { useNarrow } from "../../../ui/width";
import { EmptyState } from "../empty-state/EmptyState";
import { Segmented } from "../segmented/Segmented";
import { Tabs } from "../tabs/Tabs";
import { FOCUS, GHOST_BOX, STATEMENT } from "../table/look";
import { InfoTip } from "../table/Popover";
import { isSensitive } from "../table/roles";
import type { Access, Role, TableColumn, TableRights } from "../table/types";
import { typeOf } from "../table/values";
import { accessOf, focusOf, restOf, RULE_KEYS, type RuleKey } from "./focus";

// Who may do what (decided 10.12.), as a calm table after inferdopt-role-prototype „Wer sieht was“: a row per role,
// hairlines only, marks without boxes, the chosen role lit. Each right is one of three marks: a pencil changes, an eye
// reads, a struck eye does not see; a click steps to the next. Only the decisions that matter stand open (focus.ts):
// fields the roles differ on or that are sensitive, rules for whole entries the roles differ on. All the rest is one
// quiet line under the table that opens everything; when nothing differs, that line is all there is. What the system
// proposed (`TableRights.suggested`) lies on a pale blue patch until a person touches it: the model proposes, the
// person decides. On a phone it shows one role at a time instead of scrolling sideways: the roles on top, then the
// role's differing rules as a sentence and its fields, each with the three marks side by side.

export type RoleMatrixProps = {
  // one to four words; default „Wer darf was“
  title?: string;
  // what the (i) explains; default how to read and change it
  info?: string;
  // the roles, one row each, in their order
  roles: Role[];
  // the table's columns, as DataTable takes them
  columns: TableColumn[];
  // the rights of each role by its id, as DataTable takes them (suggestRights makes a first proposal); while they are
  // not there yet (`undefined`) it is a ghost
  rights: Record<string, TableRights> | undefined;
  // what the entries are called, plural („Aufträge“); default „Einträge“
  noun?: string;
  // the chosen role (lit in the table, shown on a phone, and whose view a RoleView shows below); default the first
  selected?: string;
  // a role was picked
  onSelect?: (roleId: string) => void;
  // a right changed, with the role's whole new rights; without it everything only shows
  onChange?: (roleId: string, rights: TableRights) => void;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

const MARKS: Record<Access, { icon: LucideIcon; word: string; label: string; tone: string }> = {
  edit: { icon: Pencil, word: "ändert", label: "Bearbeiten", tone: "text-(--ui-ink)" },
  read: { icon: Eye, word: "liest", label: "Lesen", tone: "text-(--ui-text)" },
  hidden: { icon: EyeOff, word: "sieht nicht", label: "Verborgen", tone: "text-(--ui-muted)" },
};
const STEPS: Access[] = ["edit", "read", "hidden"];

// a formula is worked out, nobody types it: it is read or not seen
const isFormula = (column: TableColumn) => typeOf(column) === "formula";
const next = (access: Access, column: TableColumn): Access => {
  const steps = isFormula(column) ? STEPS.slice(1) : STEPS;
  return steps[(steps.indexOf(access) + 1) % steps.length] as Access;
};

const proposed = (rights: TableRights | undefined, key: string) => Boolean(rights?.suggested?.includes(key));
// a pale blue patch behind what the system proposed; what a person decided stands on the card or the grey track
const PROPOSED = "bg-(--ui-info-soft)";
const SENSITIVE = "Geld und Kalkulation: ändert in der Regel nur die leitende Rolle.";
// a word of a sentence that switches: ink, a dotted line under it
const WORD = cn("cursor-pointer rounded-[4px] px-0.5 py-0.5 text-(--ui-ink) underline decoration-(--ui-line-strong) decoration-dotted underline-offset-4 enabled:hover:decoration-(--ui-ink) disabled:cursor-default disabled:no-underline", FOCUS);
const bar = (width: number) => <span className={GHOST_BOX} style={{ width }} />;

type Rule = { key: RuleKey; head: string; text: string; label: string; change: Partial<TableRights>; yes: boolean };

// what a role may do with whole entries: a column head, words for a sentence, and the change a press makes
function rulesOf(own: TableRights | undefined, noun: string): Record<RuleKey, Rule> {
  const rows = own?.rows === "own" ? "nur eigene" : "alle";
  const create = own?.create ?? true;
  const remove = own?.delete ?? true;
  return {
    rows: { key: "rows", head: noun, text: rows, label: `${noun}: ${rows}`, change: { rows: own?.rows === "own" ? "all" : "own" }, yes: own?.rows !== "own" },
    create: { key: "create", head: "Anlegen", text: create ? "legt neue an" : "legt keine an", label: `Anlegen: ${create ? "ja" : "nein"}`, change: { create: !create }, yes: create },
    delete: { key: "delete", head: "Löschen", text: remove ? "darf löschen" : "löscht keine", label: `Löschen: ${remove ? "ja" : "nein"}`, change: { delete: !remove }, yes: remove },
  };
}

export function RoleMatrix({ title = "Wer darf was", info, roles, columns, rights: given, noun = "Einträge", selected, onSelect, onChange, ghost: asked = false }: RoleMatrixProps) {
  const narrow = useNarrow();
  const ghost = asked || !given;
  const rights = given ?? {};
  // a ghost picks no role
  const chosen = ghost ? undefined : (roles.find((role) => role.id === selected) ?? roles[0]);
  const editable = Boolean(onChange) && !ghost;
  // no roles yet: nobody to decide for
  const none = !ghost && !roles.length;
  const [open, setOpen] = useState(false);
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set());
  const focus = focusOf(columns, roles, rights, touched);
  const fields = columns.filter((column) => open || focus.fields.includes(column.key));
  const ruleKeys = open ? RULE_KEYS : focus.rules;
  const folded = [...columns.filter((column) => !focus.fields.includes(column.key)).map((column) => column.key), ...RULE_KEYS.filter((key) => !focus.rules.includes(key))];
  // nothing differs and nothing is sensitive: one sentence says it all
  const plain = !focus.fields.length && !focus.rules.length;
  const rest = restOf(columns, roles, rights, focus, noun, plain);

  // a change takes its key out of the proposal (from now on a person decided it) and keeps its column open
  const set = (role: Role, key: string, change: Partial<TableRights>) => {
    const own = rights[role.id];
    setTouched((old) => new Set(old).add(key));
    onChange?.(role.id, { ...own, ...change, suggested: own?.suggested?.filter((entry) => entry !== key) });
  };
  const setAccess = (role: Role, column: TableColumn, access: Access) => set(role, column.key, { columns: { ...rights[role.id]?.columns, [column.key]: access } });

  const counts = { edit: 0, read: 0, hidden: 0 };
  if (chosen) for (const column of columns) counts[accessOf(rights[chosen.id], column)] += 1;
  const lock = (column: TableColumn) => isSensitive(column, columns) && <InfoTip text={SENSITIVE} size={12} icon={LockKeyhole} />;

  // the quiet line for all that is the same: a press opens everything, another folds it again
  const Fold = open ? ChevronUp : ChevronDown;
  const restLine = () => {
    if (!rest && !open) return null;
    const suggested = !ghost && !open && roles.some((role) => folded.some((key) => proposed(rights[role.id], key)));
    return (
      <div className={cn(!plain || open ? "border-t border-(--ui-line-soft)" : undefined)}>
        {ghost ? (
          <div className="flex h-10 items-center px-5 narrow:px-4">{bar(220)}</div>
        ) : (
          <button type="button" className={cn("flex min-h-10 w-full cursor-pointer items-center gap-3 px-5 py-2.5 text-left text-small text-(--ui-text) hover:text-(--ui-ink) narrow:px-4", FOCUS, "focus-visible:-outline-offset-2", suggested && PROPOSED)} aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="min-w-0 flex-1 wrap-break-word">{open ? "Weniger zeigen" : rest}</span>
            <Fold className="flex-none text-(--ui-muted)" size={16} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </div>
    );
  };

  // ---- on a phone: one role at a time ----

  // the three marks side by side on a grey track, the one that holds white; blue while the system proposed it
  const marks = (role: Role | undefined, column: TableColumn) => {
    if (ghost || !role) return <span className="ui-ghost h-8 w-[114px] flex-none rounded-control touch:h-10 touch:w-[138px]" />;
    const access = accessOf(rights[role.id], column);
    return (
      <div role="radiogroup" aria-label={`${role.name} · ${column.label}`} className={cn("inline-flex h-8 flex-none gap-0.5 rounded-control p-[3px] touch:h-10", proposed(rights[role.id], column.key) ? PROPOSED : "bg-(--ui-tint)")}>
        {STEPS.map((step) => {
          const on = step === access;
          const Icon = MARKS[step].icon;
          const impossible = step === "edit" && isFormula(column);
          return (
            <button
              key={step}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={MARKS[step].label}
              title={impossible ? "wird ausgerechnet" : MARKS[step].word}
              disabled={!editable || impossible}
              onClick={() => !on && setAccess(role, column, step)}
              className={cn("grid w-9 place-items-center rounded-[5px] transition-colors duration-100 touch:w-11", FOCUS, on ? "bg-(--ui-card) text-(--ui-ink) shadow-[0_0_0_1px_var(--ui-line)]" : "text-(--ui-muted) enabled:cursor-pointer enabled:hover:text-(--ui-ink)", impossible && "opacity-35")}
            >
              <Icon size={15} strokeWidth={1.75} aria-hidden />
            </button>
          );
        })}
      </div>
    );
  };

  // the role's differing rules as one sentence whose words switch („Legt keine an und löscht keine.“)
  const sentence = (role: Role) => {
    const words = rulesOf(rights[role.id], noun);
    const word = ({ key, text, label, change }: Rule, first: boolean) => (
      <button type="button" className={cn(WORD, proposed(rights[role.id], key) && PROPOSED)} disabled={!editable} aria-label={`${role.name} · ${label}`} onClick={() => set(role, key, change)}>
        {first ? text[0]?.toUpperCase() + text.slice(1) : text}
      </button>
    );
    const clauses = ruleKeys.map((key, index) =>
      key === "rows" ? (
        <>
          {index ? "ändert " : "Ändert "}
          {word(words.rows, false)}
          {` ${noun}`}
        </>
      ) : (
        word(words[key], index === 0)
      ),
    );
    return clauses.map((clause, index) => (
      <Fragment key={ruleKeys[index]}>
        {index === 0 ? "" : index === clauses.length - 1 ? " und " : ", "}
        {clause}
      </Fragment>
    ));
  };

  const list = () => {
    const role = chosen ?? roles[0];
    const options = roles.map((entry) => ({ value: entry.id, label: entry.name }));
    const pick = (id: string) => onSelect?.(id);
    return (
      <>
        {(!plain || open) && <div className="mb-3 min-w-0">{roles.length <= 4 ? <Segmented label="Rolle" options={options} value={chosen?.id} onChange={pick} ghost={ghost} /> : <Tabs label="Rolle" options={options} value={chosen?.id} onChange={pick} ghost={ghost} />}</div>}
        <div className="rise min-w-0 overflow-hidden rounded-card border border-(--ui-line) bg-(--ui-card)">
          {ruleKeys.length > 0 && <p className="m-0 border-b border-(--ui-line-soft) px-4 py-3.5 leading-6 text-(--ui-text)">{ghost || !role ? bar(220) : <>{sentence(role)}.</>}</p>}
          {fields.length > 0 && (
            <ul className="m-0 list-none px-4 py-0">
              {fields.map((column) => (
                <li key={column.key} className="flex h-10 min-w-0 items-center gap-3 border-t border-(--ui-line-soft) first:border-t-0 touch:h-12">
                  <span className="flex min-w-0 flex-1 items-center gap-1">
                    {ghost ? bar(Math.min(120, 24 + column.label.length * 6)) : <span className="min-w-0 truncate text-(--ui-ink)">{column.label}</span>}
                    {!ghost && lock(column)}
                  </span>
                  {marks(role, column)}
                </li>
              ))}
            </ul>
          )}
          {restLine()}
        </div>
      </>
    );
  };

  // ---- the table of all roles ----

  // a cell of the table is one button over its whole face, so a proposal's patches join into one calm field
  const cell = (key: string, role: Role, face: ReactNode, change: { label: string; title: string; tone: string; onClick: () => void }) => (
    <td key={key} className={CELL}>
      {ghost ? (
        bar(16)
      ) : (
        <button
          type="button"
          className={cn("grid h-10 w-full place-items-center", change.tone, FOCUS, "focus-visible:-outline-offset-2 enabled:cursor-pointer enabled:hover:shadow-[inset_0_0_0_1px_var(--ui-line-strong)]", proposed(rights[role.id], key) && PROPOSED)}
          disabled={!editable}
          title={change.title}
          aria-label={change.label}
          onClick={change.onClick}
        >
          {face}
        </button>
      )}
    </td>
  );
  const cellMark = (role: Role, column: TableColumn) => {
    const access = accessOf(rights[role.id], column);
    const { icon: Icon, label, word, tone } = MARKS[access];
    return cell(column.key, role, <Icon size={16} strokeWidth={1.75} aria-hidden />, { label: `${role.name} · ${column.label}: ${label}`, title: `${role.name} ${word}: ${column.label}`, tone, onClick: () => setAccess(role, column, next(access, column)) });
  };
  // whole entries in the prototype's marks: which ones in a word, adding and deleting as a tick or a dash
  const cellRule = (role: Role, { key, text, label, change, yes }: Rule) => {
    const Mark = yes ? Check : Minus;
    const face = key === "rows" ? text : <Mark size={16} strokeWidth={1.75} aria-hidden />;
    return cell(key, role, face, { label: `${role.name} · ${label}`, title: `${role.name}: ${text}`, tone: yes || key === "rows" ? "text-(--ui-ink)" : "text-(--ui-muted)", onClick: () => set(role, key, change) });
  };

  const head = "h-9 border-b border-(--ui-line) px-2 align-middle text-[12.5px] leading-4 font-medium text-(--ui-muted)";
  const heads = rulesOf(undefined, noun);
  const matrix = () => (
    <div className="rise min-w-0 overflow-hidden rounded-card border border-(--ui-line) bg-(--ui-card)">
      {(!plain || open) && (
        <div className="overflow-x-auto overscroll-x-contain">
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <th scope="col" className={cn(head, ROLE, "text-left")}>
                  {ghost ? bar(40) : "Rolle"}
                </th>
                {fields.map((column) => (
                  <th key={column.key} scope="col" className={cn(head, WIDTH)}>
                    {ghost ? (
                      bar(Math.min(64, 16 + column.label.length * 4))
                    ) : (
                      <span className="inline-flex max-w-full items-center justify-center gap-0.5">
                        <span className="line-clamp-2 min-w-0">{column.label}</span>
                        {lock(column)}
                      </span>
                    )}
                  </th>
                ))}
                {ruleKeys.map((key) => (
                  <th key={key} scope="col" className={cn(head, WIDTH)}>
                    {ghost ? bar(48) : heads[key].head}
                  </th>
                ))}
                <th aria-hidden className={cn(head, "w-full")} />
              </tr>
            </thead>
            <tbody>
              {roles.map((role) => {
                const on = role.id === chosen?.id;
                const rules = rulesOf(rights[role.id], noun);
                return (
                  <tr key={role.id} className="[&:last-child>*]:border-b-0">
                    <th scope="row" className={cn(CELL, ROLE, on && "bg-(--ui-ground) shadow-[inset_2px_0_0_var(--ui-ink)]")}>
                      {ghost ? (
                        bar(72)
                      ) : (
                        <button type="button" className={cn("h-8 max-w-full cursor-pointer truncate rounded-inner text-left", FOCUS, on ? "font-semibold text-(--ui-ink)" : "text-(--ui-text) hover:text-(--ui-ink)")} aria-pressed={on} onClick={() => onSelect?.(role.id)}>
                          {role.name}
                        </button>
                      )}
                    </th>
                    {fields.map((column) => cellMark(role, column))}
                    {ruleKeys.map((key) => cellRule(role, rules[key]))}
                    <td aria-hidden className={CELL} />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {restLine()}
    </div>
  );

  return (
    <section className="flex min-w-0 flex-col text-body leading-[22px] text-(--ui-text)" aria-label={title} aria-busy={ghost || undefined} data-ghost={ghost || undefined}>
      <header className="mb-3 flex min-w-0 flex-col gap-0.5">
        <div className="flex min-h-9 min-w-0 items-center gap-1.5">
          <h3 className="m-0 min-w-0 truncate text-[20px] leading-[26px] font-semibold tracking-[-0.01em] text-(--ui-ink)">
            <span className={ghost ? "ui-ghost-text" : undefined}>{title}</span>
          </h3>
          {!ghost && <InfoTip size={16} text={info ?? INFO(noun)} />}
        </div>
        {(!plain || open) && !none && (
          <p className={STATEMENT}>
            {ghost || !chosen ? (
              <span className="ui-ghost-text inline-block w-44">&nbsp;</span>
            ) : (
              <>
                <strong>{chosen.name}</strong>
                {` ändert ${counts.edit} · liest ${counts.read} · ${counts.hidden} verborgen`}
              </>
            )}
          </p>
        )}
      </header>
      {none ? (
        <div className="rounded-card border border-(--ui-line) bg-(--ui-card)">
          <EmptyState text="Noch keine Rollen." />
        </div>
      ) : narrow ? (
        list()
      ) : (
        matrix()
      )}
    </section>
  );
}

const CELL = "h-10 border-b border-(--ui-line-soft) p-0 text-center";
const WIDTH = "w-[88px] min-w-[88px]";
const ROLE = "sticky left-0 z-[1] w-[160px] min-w-[160px] bg-(--ui-card) pr-3 pl-6 text-left font-normal";
const INFO = (noun: string) =>
  `Hier steht nur, worin sich die Rollen unterscheiden, und was Geld oder Personen betrifft. Der Stift ändert, das Auge liest, das durchgestrichene Auge sieht das Feld nicht; ein Klick schaltet weiter. Hellblau hinterlegt ist ein Vorschlag, bis du ihn änderst. Was für alle gleich ist, steht in der Zeile darunter; ein Klick darauf zeigt alle Felder und ob eine Rolle alle ${noun} ändert, neue anlegt und löscht. Ein Klick auf eine Rolle zeigt, wie sie die Tabelle sieht.`;
