import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import type { Card, Entity, Field, Where } from "../api";
import { ChoiceBadge } from "../fields/FieldValue";
import { useLoad } from "../lib/useLoad";
import { filterKey } from "../lib/where";
import { BoardScreen, stepSum } from "../screens/BoardScreen";
import { DashboardScreen } from "../screens/DashboardScreen";
import { ListScreen } from "../screens/ListScreen";
import { stepReads } from "../screens/reads";
import { cn } from "../ui/cn";
import { useCreating, useOnPage, useSayOnPage, type PageSay } from "./creating";
import { placeOf, useHost } from "./host";
import { CARD, COUNT, FIGURE, LINE, TITLE } from "./ui/style";

const PART = "rise flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-card border border-(--ui-line) bg-(--ui-card)";

// The shell's own screens as parts of a page written as code, drawn as the app's standard modules have them (an
// offer's work lists, its list, its board): their reads, filters, rights and look, without the module's bar (the page
// has one). A record opens over the page (sdk/RecordView.tsx). Each fills the part it stands in, on the catalog's card
// (index.css `[data-screen-part]`: its edge, white, links in ink). In place of a page's large `CreateBanner` (none
// yet) a list of the same records is not drawn.

type Part = {
  // the part's name on the page, a-z, 0-9, - and _
  id: string;
  // the module's entity, or another's as `module.entity`
  entity: string;
};

export type WorkListProps = Part & {
  // two to four words: what is waiting („Warten auf Antwort“, „Entwürfe“)
  title: string;
  // which records, in the data API's form (`{ status: "gesendet" }`)
  where?: Where;
  // a field, `-` before it for the newest first; Default `-updated_at`
  sort?: string;
  // Default 5
  limit?: number;
  // the fields shown, the first names the record
  columns: string[];
  // what it says while none is waiting
  empty?: string;
};

export type BoardProps = Part & {
  // the choice whose steps are the columns (`status`)
  groupBy: string;
  // what a card shows: its name, a line under it, a figure (fields)
  card: Card;
};

export type ListProps = Part & {
  // the fields shown, the first names the record
  columns: string[];
  // the fields its search looks in; Default the first column
  search?: string[];
  // the fields offered as filters above it (a choice, a person, a reference)
  filters?: string[];
  // Default `-updated_at`
  sort?: string;
  // which records at all
  where?: Where;
  // the number fields summed under it
  totals?: string[];
};

export type OverviewProps = Part & {
  // the choice whose steps stand in the row (`status`); Default the one `waiting` filters by, else the first choice
  steps?: string;
  // a number field each step sums beside its count (`tage`: „Tage: 17“)
  sum?: string;
  // what waits for someone, under the row, as `WorkList` takes it: `{ title: "Warten auf dich", where: { status:
  // "beantragt" }, columns: ["grund", "mitarbeiter", "von"] }`
  waiting?: Omit<WorkListProps, "id" | "entity">;
};

// a step of the row: pressed, the one picked marked by an ink line under it
const STEP_CELL = "relative flex min-w-0 flex-col items-start gap-2 px-5 py-4 text-left outline-offset-[-2px] transition-colors duration-100 hover:bg-(--ui-tint)/50 focus-visible:outline-2 focus-visible:outline-(--ui-ramp-4) narrow:px-3 narrow:py-3";
const STEP_PICKED = "after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-(--ui-ink)";

// The choice the steps are: the one named, else the one `where` filters by, else the entity's first choice.
function stepsOf(entity: Entity | undefined, named: string | undefined, where: Where | undefined): [string, Field] | null {
  const choices = Object.entries(entity?.fields ?? {}).filter(([name, field]) => field.type === "choice" && (!named || name === named));
  return choices.find(([name]) => where && name in where) ?? choices[0] ?? null;
}

// An app's start: the steps of its main records in one row, each with how many stand there (and what they sum), and
// under it what waits for someone. A step shows its records: in the list under the row, or, where a `List` of the same
// records stands on the page, in that list (the row is then its step filter, and the list leaves its own out). Beside
// a `Board` of the same records the row is left out: the board's columns count the steps.
export function Overview({ id, entity, steps, sum, waiting }: OverviewProps) {
  const host = useHost();
  const [module, name] = placeOf(host.module, entity);
  const about = `${module}.${name}`;
  const found = host.meta.modules[module]?.entities[name];
  const [field = null, choice] = stepsOf(found, steps, waiting?.where) ?? [];
  const summed = sum && found?.fields[sum] ? sum : null;
  useSayOnPage("steps", about, field);
  const listed = useOnPage("list", about) !== null;
  const boarded = useOnPage("board", about) !== null;
  const counts = useLoad(...stepReads(host.api, module, name, field, undefined, summed));
  const [search, setSearch] = useSearchParams();
  const waits = field && typeof waiting?.where?.[field] === "string" ? (waiting.where[field] as string) : null;
  const [own, setOwn] = useState(waits);
  const picked = listed && field ? search.get(filterKey(field)) : own;
  const pick = (value: string) => {
    if (!listed) return setOwn(value === own ? waits : value);
    const next = new URLSearchParams(search);
    next.delete("page");
    if (value === picked) next.delete(filterKey(field!));
    else next.set(filterKey(field!), value);
    setSearch(next, { replace: true });
  };
  if (!found) return null;
  const option = choice?.options?.find((one) => one.value === picked);
  // the records of a step picked other than the waiting one, newest first: a list sorted up by a date shows only what
  // is still to come (lib/charts.ts listWhereOf), and a step's list holds every record its count counts
  const sort = waiting?.sort ? (waiting.sort.startsWith("-") ? waiting.sort : `-${waiting.sort}`) : undefined;
  const stepList = !listed && option && picked !== waits && { title: option.label, where: { [field!]: option.value }, columns: waiting?.columns ?? Object.keys(found.fields).slice(0, 3), ...(sort ? { sort } : {}), ...(waiting?.limit ? { limit: waiting.limit } : {}) };
  const below = stepList ? { key: `${id}-${option.value.replace(/[^a-z0-9_-]/gi, "")}`, list: stepList } : waiting ? { key: `${id}-warten`, list: waiting } : null;
  return (
    <div data-screen-part={id} className="flex h-full min-h-0 flex-col gap-3">
      {field && choice && !boarded && (
        <section aria-label={found.label.many} className={cn(CARD, "h-auto flex-none overflow-hidden px-0 pb-0 narrow:px-0 narrow:pb-0")}>
          <header className="flex items-baseline gap-2 px-5 narrow:px-4">
            <h3 className={TITLE}>{found.label.many}</h3>
            {counts.data && <span className={COUNT}>{counts.data.all.toLocaleString("de-DE")}</span>}
          </header>
          <div className="mt-3 overflow-x-auto border-t border-(--ui-line-soft) narrow:mt-2">
            <div className="grid" style={{ gridTemplateColumns: `repeat(${choice.options?.length ?? 1}, minmax(7.5rem, 1fr))` }}>
              {(choice.options ?? []).map((one, index) => (
                <button key={one.value} type="button" aria-pressed={picked === one.value} onClick={() => pick(one.value)} className={cn(STEP_CELL, index > 0 && "border-l border-(--ui-line)", picked === one.value && STEP_PICKED)}>
                  <ChoiceBadge field={choice} value={one.value} />
                  <span className={cn("flex min-w-0 items-baseline gap-2", !counts.data && "opacity-0")}>
                    <span className={cn(FIGURE, "text-[32px] leading-none whitespace-nowrap")}>{(counts.data?.by[one.value] ?? 0).toLocaleString("de-DE")}</span>
                    {summed && <span className={cn(LINE, "truncate")}>{stepSum(found, summed, counts.data?.sums[one.value] ?? 0)}</span>}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>
      )}
      {below && (
        <div className="flex min-h-0 flex-1 flex-col">
          <WorkList key={below.key} id={below.key} entity={entity} {...below.list} />
        </div>
      )}
    </div>
  );
}

// A short list of what waits for someone, with how many and „Alle ansehen“; an overview draws one under its steps.
export function WorkList({ id, entity, title, where, sort = "-updated_at", limit = 5, columns, empty }: WorkListProps) {
  return (
    <Drawn id={id} entity={entity}>
      {(module, name, screen) => <DashboardScreen module={module} name={screen} screen={{ kind: "dashboard", title, tiles: [], lists: [{ title, entity: name, sort, limit, columns, ...(where ? { where } : {}), ...(empty ? { empty } : {}) }] }} />}
    </Drawn>
  );
}

// The records as cards in a column per step of a choice; a card is dragged to the next step.
export function Board({ id, entity, groupBy, card }: BoardProps) {
  return <Drawn id={id} entity={entity} says="board">{(module, name, screen) => <BoardScreen module={module} name={screen} screen={{ kind: "board", entity: name, title: "", group_by: groupBy, card }} />}</Drawn>;
}

// The records with a search, filters to tap, sortable columns and pages, as an app's list.
export function List({ id, entity, columns, search, filters = [], sort = "-updated_at", where, totals }: ListProps) {
  return (
    <Drawn id={id} entity={entity} says="list">
      {(module, name, screen) => <ListScreen module={module} name={screen} screen={{ kind: "list", entity: name, title: "", columns, search: search ?? columns.slice(0, 1), filters, sort, ...(where ? { where } : {}), ...(totals ? { totals } : {}) }} />}
    </Drawn>
  );
}

// each part reads under a name of its own: the page's and its id; a list or a board says it stands on the page
function Drawn({ id, entity, says, children }: Part & { says?: PageSay; children: (module: string, entity: string, screen: string) => ReactNode }) {
  const host = useHost();
  const [module, name] = placeOf(host.module, entity);
  const creating = useCreating(`${module}.${name}`);
  const drawn = Boolean(host.meta.modules[module]?.entities[name]) && creating !== "hero";
  useSayOnPage(says ?? null, `${module}.${name}`, drawn ? (says ?? null) : null);
  if (!drawn) return null;
  return (
    <div data-screen-part={id} className={PART}>
      {children(module, name, `${host.screen}.${id}`)}
    </div>
  );
}
