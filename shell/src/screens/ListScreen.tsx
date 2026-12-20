import { ArrowDown, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import type { DataRecord, Entity, Field, FieldType, ListScreen as ListScreenSpec } from "../api";
import { copy } from "../copy";
import { alignOf, ChoiceBadge, FieldValue, PersonValue } from "../fields/FieldValue";
import { fitColumns } from "../lib/fit";
import type { ListGroup } from "../lib/groups";
import { formatValue, isBlank, NUMERIC } from "../lib/format";
import { signClass } from "../lib/sign";
import { fieldPathOf, useLiveEntity } from "../lib/livePaths";
import { columnWeights, pageCount } from "../lib/screens";
import { useLoad } from "../lib/useLoad";
import { listQuery, nextSort, readListState, sortOf, writeListState, type ListState } from "../lib/where";
import { entityOf, openedAt, recordPath, useModule, useOrg } from "../org";
import { CreateDialog } from "../record/CreateDialog";
import { useStartCreate } from "../record/CreatePage";
import { JobLines } from "../record/JobLines";
import { Button, TEXT_LINK } from "../ui/Button";
import { Mark, RecordMark } from "../ui/StatusMark";
import { cn } from "../ui/cn";
import { LoadProblem, Notice, SkeletonRows } from "../ui/layout";
import { Foot } from "../ui/Sheet";
import { FieldIcon } from "../sdk/ui/table/icons";
import { FOOT, FOOT_LINE } from "../sdk/ui/style";
import { useNarrow, useWide } from "../ui/width";
import { measured, Probe, SHARING, useRoom } from "./Fitted";
import { ListExchange } from "./ListExchange";
import { ListFilters, pillsOf } from "./ListFilters";
import { Gallery, useCardsThatFit } from "./Gallery";
import { useInPage } from "../sdk/host";
import { ModuleBar } from "./ModuleBar";
import type { ScreenProps } from "./ModuleScreen";
import { GROUP_PX, LINES_PX, listReads, listSums, OPENED, PAGE_ROWS, PART_ROW_PX, ROW_PX, segmentReads, type Grouped } from "./reads";
import { RecordScreen } from "./RecordScreen";
import { useOnPage } from "../sdk/creating";

const HEAD_PX = 36;
// the arrow beside a heading one can sort by (size-3 and gap-1)
const SORT_ARROW_PX = 16;
// on a page the heading's icon stands 6 px from its label, where the arrow stands 4 px from it
const ICON_GAP_PX = 2;

// The titles of picked filter values, so "Kunde: Müller GmbH" can be shown from an address that only holds the id.
const pickedTitles = new Map<string, string>();

// A group's heading: its option with the option's colour, its person with their initials, else its name; its count.
function GroupHead({ group, field }: { group: ListGroup; field: Field | undefined }) {
  const name =
    field?.type === "person" && group.value !== null ? (
      <PersonValue id={String(group.value)} name={group.label} />
    ) : group.tone ? (
      <Mark tone={group.tone}>{group.label}</Mark>
    ) : (
      <span className="truncate">{group.label}</span>
    );
  return (
    <span className="flex min-w-0 items-center gap-2 text-small font-semibold text-ink">
      {name}
      <span className="shrink-0 font-normal text-ink-muted tabular-nums">{group.count}</span>
    </span>
  );
}

// The rows of a list, each group's under its heading.
function inGroups(items: DataRecord[], groups: Grouped[] | undefined, draw: (record: DataRecord) => ReactNode, head: (group: ListGroup) => ReactNode): ReactNode {
  if (!groups) return items.map(draw);
  return groups.map(({ group, items: shown }) => (
    <Fragment key={group.key}>
      {head(group)}
      {shown.map(draw)}
    </Fragment>
  ));
}

// The open record's row (`side`): a pale ground and the one blue at its edge.
const CHOSEN = "bg-note shadow-[inset_3px_0_0_var(--color-brand-strong)]";

// A narrow list has no room for columns side by side, so each record is two lines: what it is called (the fields its
// title is made of) with its first amount beside it, and under that the list's other columns, one after the other.
function RecordLines({ entity, columns, items, onOpen, groups, groupField, chosen }: { entity: Entity; columns: string[]; items: DataRecord[]; onOpen: (record: DataRecord) => string | null; groups?: Grouped[]; groupField?: Field; chosen?: string | null }) {
  const titled = new Set(entity.titled_by?.length ? entity.titled_by : columns.slice(0, 1));
  // an amount of money first: a rate or a count beside the name says less
  const figures = columns.filter((name) => !titled.has(name) && NUMERIC.has(entity.fields[name]?.type as FieldType));
  const amount = figures.find((name) => entity.fields[name]?.type === "money") ?? figures[0];
  // a status reads first: it is what a person scans the rows for
  const others = columns.filter((name) => !titled.has(name) && name !== amount);
  const ordered = [...others.filter((name) => entity.fields[name]?.type === "choice"), ...others.filter((name) => entity.fields[name]?.type !== "choice")];
  // on a page the status stands as the table's badge beside the name
  const inPage = useInPage();
  const badge = inPage ? ordered.find((name) => entity.fields[name]?.type === "choice") : undefined;
  const rest = ordered.filter((name) => name !== badge);
  return (
    <ul className="flex flex-col">
      {inGroups(items, groups, (record) => {
        const to = onOpen(record);
        // a yes-or-no reads as its label when it holds and is left out when not: "Ja" alone says nothing
        const shown = rest.filter((name) => !isBlank(record[name]) && (entity.fields[name]?.type !== "bool" || record[name] === true));
        const content = (
          <>
            <span className="flex min-w-0 items-baseline gap-3">
              <span className="min-w-[min(100%,8rem)] flex-1 truncate font-medium text-ink">{record._title}</span>
              <RecordMark record={record} />
              {badge && !isBlank(record[badge]) && <ChoiceBadge field={entity.fields[badge] as Field} value={String(record[badge])} />}
              {amount && !isBlank(record[amount]) && (
                <span className="shrink-0 text-ink">
                  <FieldValue field={entity.fields[amount] as Field} name={amount} record={record} />
                </span>
              )}
            </span>
            {shown.length > 0 && (
              <span className="truncate text-small text-ink-muted">
                {shown.map((name, index) => (
                  <span key={name}>
                    {index > 0 && <span aria-hidden> · </span>}
                    {entity.fields[name]?.type === "bool" ? entity.fields[name]?.label || name : <FieldValue field={entity.fields[name] as Field} name={name} record={record} rich={inPage && entity.fields[name]?.type === "person"} />}
                  </span>
                ))}
              </span>
            )}
          </>
        );
        const row = cn("flex flex-col justify-center gap-0.5 border-b border-hairline px-(--edge) narrow:px-4", record.id === chosen && CHOSEN);
        return (
          <li key={record.id} style={{ height: LINES_PX }} aria-current={record.id === chosen || undefined} className="flex flex-col">
            {to ? (
              <Link to={to} className={cn(row, "h-full outline-offset-[-2px] transition-colors duration-100 active:bg-surface-sunken")}>
                {content}
              </Link>
            ) : (
              <span className={cn(row, "h-full")}>{content}</span>
            )}
          </li>
        );
      }, (group) => (
        <li key={`group:${group.key}`} style={{ height: GROUP_PX }} className="flex items-center border-b border-hairline bg-surface-sunken px-(--edge) narrow:px-4">
          <h3 className="min-w-0">
            <GroupHead group={group} field={groupField} />
          </h3>
        </li>
      ))}
    </ul>
  );
}

// Columns take the room their content needs; free text and references share what is left and shorten with an
// ellipsis, so a number, a date or the record's name is never cut. With `widths` (a list that was fitted to its
// place, see lib/fit) every column has exactly its width and nothing is drawn outside it.
// `groups`: the rows under a heading per group (`group_by`); `chosen`: the record open beside the list (`side`);
// `lines`: two lines per record also where the frame is wide (a list beside its open record).
export function RecordTable({ entity, columns, items, sort, onSort, onOpen, widths, groups, groupField, chosen, lines }: { entity: Entity; columns: string[]; items: DataRecord[]; sort?: string; onSort?: (column: string) => void; onOpen: (record: DataRecord) => string | null; widths?: number[]; groups?: Grouped[]; groupField?: Field; chosen?: string | null; lines?: boolean }) {
  // on a page the list draws as the catalog's table: an icon per type in the headings, steps as badges, references as chips
  const rich = useInPage();
  const rowPx = rich ? PART_ROW_PX : ROW_PX;
  const navigate = useNavigate();
  const narrow = useNarrow();
  const liveEntity = useLiveEntity();
  if (narrow || lines) return <RecordLines entity={entity} columns={columns} items={items} onOpen={onOpen} groups={groups} groupField={groupField} chosen={chosen} />;
  const sorted = sort ? sortOf(sort) : null;
  const sharing = widths ? columns : columns.filter((name, index) => index > 0 && SHARING.has(entity.fields[name]?.type as FieldType));
  // What is left after the columns that take their own width is shared by how much there is to read in each.
  const weights = columnWeights(entity.fields, sharing, items);
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const share = (name: string) => (!widths && sharing.includes(name) ? { width: `${((weights[sharing.indexOf(name)] ?? 0) / weightSum) * 100}%` } : undefined);
  return (
    <table className={cn("w-full border-collapse text-body whitespace-nowrap", widths && "table-fixed")}>
      {widths && (
        <colgroup>
          {widths.map((width, index) => (
            <col key={columns[index]} style={{ width }} />
          ))}
        </colgroup>
      )}
      <thead>
        <tr className="border-b border-hairline" style={{ height: HEAD_PX }}>
          {columns.map((name) => {
            const field = entity.fields[name] as Field;
            const label = field.label || name;
            const Arrow = sorted?.descending ? ArrowDown : ArrowUp;
            return (
              <th key={name} scope="col" data-live-path={fieldPathOf(liveEntity, name)} style={share(name)} aria-sort={sorted?.field === name ? (sorted.descending ? "descending" : "ascending") : undefined} className={cn("sticky top-0 z-[1] bg-surface text-meta font-medium text-ink-muted shadow-[inset_0_-1px_0_var(--color-hairline)] first:pl-(--edge) last:pr-(--edge)", widths ? "truncate px-2.5" : "px-4", alignOf(field))}>
                {onSort ? (
                  <button type="button" title={copy.list.sortBy(label)} onClick={() => onSort(name)} className={cn("group inline-flex items-center gap-1 rounded-sm transition-colors duration-100 hover:text-ink", rich && "gap-1.5", sorted?.field === name && "text-ink")}>
                    {rich && <FieldIcon type={field.type} />}
                    {label}
                    <Arrow className={cn("size-3", sorted?.field === name ? "opacity-100" : "opacity-0 group-hover:opacity-40")} aria-hidden />
                  </button>
                ) : rich ? (
                  <span className="inline-flex items-center gap-1.5">
                    <FieldIcon type={field.type} />
                    {label}
                  </span>
                ) : (
                  label
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {inGroups(items, groups, (record) => {
          const to = onOpen(record);
          return (
            <tr key={record.id} data-browse aria-current={record.id === chosen || undefined} onClick={() => to && navigate(to)} className={cn("border-b border-hairline transition-colors duration-100", to && "cursor-pointer hover:bg-surface", record.id === chosen && CHOSEN)} style={{ height: rowPx }}>
              {columns.map((name, index) => {
                const field = entity.fields[name] as Field;
                const value = <FieldValue field={field} name={name} record={record} rich={rich && (index > 0 || field.type === "person")} />;
                return (
                  <td key={name} data-live-path={fieldPathOf(liveEntity, name)} className={cn("first:pl-(--edge) last:pr-(--edge)", widths ? "px-2.5" : "px-4", alignOf(field), index === 0 ? "font-medium text-ink" : "text-ink-body", sharing.includes(name) && "max-w-0 truncate")}>
                    {index === 0 ? (
                      <span className="flex max-w-[36vw] items-center gap-2">
                        <span className="min-w-[min(100%,8rem)] truncate">
                          {to ? (
                            <Link to={to} onClick={(event) => event.stopPropagation()} className="rounded-sm">
                              {value}
                            </Link>
                          ) : (
                            value
                          )}
                        </span>
                        <RecordMark record={record} />
                      </span>
                    ) : (
                      value
                    )}
                  </td>
                );
              })}
            </tr>
          );
        }, (group) => (
          <tr key={`group:${group.key}`} className="border-b border-hairline bg-surface-sunken" style={{ height: GROUP_PX }}>
            <th colSpan={columns.length} scope="colgroup" className="px-(--edge) text-left font-normal">
              <GroupHead group={group} field={groupField} />
            </th>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// The sums of the list's number fields over every record its filters and fixed filter hold, not only this page. A
// search narrows by words the sums cannot follow, so while one is typed the line says so instead.
function Totals({ module, name, screen, entity, state }: { module: string; name: string; screen: ListScreenSpec; entity: Entity; state: ListState }) {
  const { api } = useOrg();
  const { totals, read } = listSums(api, module, name, screen, entity, state);
  const sums = useLoad(...read);
  const row = sums.data?.rows[0];
  return (
    <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-6 gap-y-1 border-t border-hairline px-(--edge) py-2 text-small narrow:px-4" aria-live="polite">
      <span className="font-medium text-ink">{copy.list.totals}</span>
      {state.q ? (
        <span className="text-ink-muted">{copy.list.totalsWhileSearching}</span>
      ) : (
        totals.map((field) => (
          <span key={field} className="flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-ink-muted">{entity.fields[field]?.label ?? field}</span>
            <span className={cn("font-medium text-ink", signClass(entity.fields[field], row?.[`sum_${field}`]), !row && "opacity-0")}>{formatValue(entity.fields[field] as Field, row?.[`sum_${field}`] ?? 0)}</span>
          </span>
        ))
      )}
    </div>
  );
}

// Where a list stands on a page, the sums go under their columns as the catalog's table has them: what is money,
// and decimals that are amounts (not a year or a number that names something), unless the page names its own.
const NOT_SUMMED = /jahr|nummer|\bnr\b|plz|kennz|satz|preis je|preis pro|einzelpreis|year|number/i;
export function summedOf(entity: Entity, columns: string[]): string[] {
  return columns.filter((name, index) => {
    const field = entity.fields[name];
    return index > 0 && field && (field.type === "money" || field.type === "decimal") && !NOT_SUMMED.test(`${name} ${field.label ?? ""}`);
  });
}

// A list's foot on a page, as the catalog's table's: how many there are under the first column, the sums under theirs
// (over every record the filters hold), laid out by the same columns as the table above it.
function PartFoot({ module, name, screen, entity, state, columns, widths, total }: { module: string; name: string; screen: ListScreenSpec; entity: Entity; state: ListState; columns: string[]; widths?: number[]; total: number }) {
  const { api } = useOrg();
  const { totals, read } = listSums(api, module, name, screen, entity, state);
  const sums = useLoad(...read);
  const row = sums.data?.rows[0];
  const count = (
    <span className="text-small text-ink-muted">
      <strong className="font-semibold text-ink tabular-nums">{total}</strong> {total === 1 ? entity.label.one : entity.label.many}
    </span>
  );
  const sum = (field: string) =>
    !state.q && totals.includes(field) && <span className={cn("text-body font-semibold text-ink tabular-nums", signClass(entity.fields[field], row?.[`sum_${field}`]), !row && "opacity-0")}>{formatValue(entity.fields[field] as Field, row?.[`sum_${field}`] ?? 0)}</span>;
  if (!widths)
    return (
      <div className={cn(FOOT, "gap-6")} aria-live="polite">
        {count}
        {totals.map((field) => (
          <span key={field} className="flex items-baseline gap-1.5 text-small whitespace-nowrap">
            <span className="text-ink-muted">{entity.fields[field]?.label ?? field}</span>
            {sum(field)}
          </span>
        ))}
      </div>
    );
  return (
    <table className={cn("w-full shrink-0 table-fixed border-collapse whitespace-nowrap", FOOT_LINE)} aria-live="polite">
      <colgroup>
        {widths.map((width, index) => (
          <col key={columns[index]} style={{ width }} />
        ))}
      </colgroup>
      <tbody>
        <tr className="h-10">
          {columns.map((column, index) => (
            <td key={column} className={cn("px-2.5 first:pl-(--edge) last:pr-(--edge)", alignOf(entity.fields[column]), index === 0 && "overflow-visible")}>
              {index === 0 ? count : sum(column)}
            </td>
          ))}
        </tr>
      </tbody>
    </table>
  );
}

// Which records a page shows: the `from`-th to the `to`-th of `total`, on one of `pages`.
type Span = { page: number; pages: number; from: number; to: number; total: number };

// Narrow, the pages sit in the strip at the bottom, the arrows first, so the thumb turns them.
function Pager({ span: { page, pages, from, to, total }, onPage }: { span: Span; onPage: (page: number) => void }) {
  const narrow = useNarrow();
  const range = <p className="text-small whitespace-nowrap text-ink-muted">{total > 0 && copy.list.range(from, to, total)}</p>;
  if (narrow && total === 0) return null;
  if (narrow)
    return (
      <Foot>
        <div className="flex min-w-0 items-center">
          {pages > 1 && (
            <Button variant="ghost" size="icon" data-browse aria-label={copy.list.previous} disabled={page <= 1} onClick={() => onPage(page - 1)} className="-ml-2">
              <ChevronLeft className="size-4" aria-hidden />
            </Button>
          )}
          {range}
          {pages > 1 && (
            <Button variant="ghost" size="icon" data-browse aria-label={copy.list.next} disabled={page >= pages} onClick={() => onPage(page + 1)}>
              <ChevronRight className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      </Foot>
    );
  return (
    <div className="flex h-12 shrink-0 items-center justify-between px-(--edge)">
      {range}
      {pages > 1 && (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" data-browse aria-label={copy.list.previous} disabled={page <= 1} onClick={() => onPage(page - 1)}>
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" data-browse aria-label={copy.list.next} disabled={page >= pages} onClick={() => onPage(page + 1)}>
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>
      )}
    </div>
  );
}

// The address with `changes` made to its parameters (null: left out).
function withParams(search: URLSearchParams, changes: Record<string, string | null>): string {
  const next = new URLSearchParams(search);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) next.delete(key);
    else next.set(key, value);
  }
  return next.size ? `?${next}` : "";
}

// A list shows a page of `PAGE_ROWS` records; its rows scroll under the headings while the bar, filters and pages stay
// (a gallery fills the panel with as many cards as fit). What it shows (search, filters, sort, page) is in the address. With `group_by` the rows stand under a heading per value, in
// the field's order, each page asking for the part of each group it shows (a search shows them without headings: what
// it finds cannot be counted per group). With `side`, on a wide screen a record opens beside the list, which keeps
// its place and marks it; the address holds it (`open`), so going back closes it.
export function ListScreen({ module, name, screen }: ScreenProps<ListScreenSpec>) {
  const org = useOrg();
  const { api, report } = org;
  const found = useModule(module);
  const entity = entityOf(found, screen.entity);
  const [search, setSearch] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const narrow = useNarrow();
  const wide = useWide();
  const recordScreen = entity.record_screen ? found.screens[entity.record_screen] : undefined;
  const beside = Boolean(screen.side) && wide && recordScreen?.kind === "record";
  const opened = beside ? search.get(OPENED) : null;
  const lines = narrow || Boolean(opened);
  const area = useRef<HTMLDivElement>(null);
  const [creating, setCreating] = useState(false);
  const startCreate = useStartCreate();
  const create = () => startCreate(module, screen.entity) || setCreating(true);
  const [work, setWork] = useState(0);
  const state = readListState(search, screen.sort);
  const columns = screen.columns.filter((column) => entity.fields[column]);
  const about = `${module}.${screen.entity}`;
  // on a page a list sums its amounts by itself and counts the records of each step its switch offers
  const inPage = useInPage();
  const stepped = useOnPage("steps", `${module}.${screen.entity}`);
  const summing = screen.totals ?? (inPage ? summedOf(entity, columns) : []);

  // a gallery takes as many cards as fill the area, a list as many rows
  const card = screen.card && entity.fields[screen.card.title] ? screen.card : null;
  const cards = useCardsThatFit(area, Boolean(card?.image), card !== null);
  const size = card ? cards : PAGE_ROWS;
  const reads = listReads(api, { module, name: inPage ? "" : name, screen, entity, state, size, lines });
  const { groupField } = reads;
  const counts = useLoad(...reads.counts);
  const { pages, read } = reads.page(counts.data?.rows);
  const page = useLoad(...read);
  const switched = inPage ? pillsOf(entity, screen, state, stepped) : null;
  const segments = useLoad(...segmentReads(api, module, inPage ? "" : name, screen, entity, state, switched));
  const reload = () => {
    page.reload();
    counts.reload();
    segments.reload();
  };
  const { items = [], total = 0 } = page.data ?? {};
  // Every column the list shows gets the room its content needs where there is room; what does not fit whole is
  // left out rather than squeezed to a few letters (lib/fit).
  const { area: fitArea, probe, room: fitRoom } = useRoom(items.length > 0);
  const fitted = fitRoom && fitColumns(measured(entity, columns, fitRoom.natural[0], SORT_ARROW_PX + (inPage ? ICON_GAP_PX : 0)), fitRoom.width);
  const shownBefore = pages ? pages.slice(0, state.page - 1).flat().reduce((sum, slice) => sum + slice.limit, 0) : (state.page - 1) * (size ?? 1);
  const span: Span = { page: state.page, pages: pages ? Math.max(1, pages.length) : pageCount(total, size ?? 1), from: total === 0 ? 0 : shownBefore + 1, to: Math.min(total, shownBefore + items.length), total };

  // what the address says beside the list's state (the open record and its tab) stays when the list changes
  const kept = (address: string) => withParams(new URLSearchParams(address), { [OPENED]: search.get(OPENED), tab: search.get("tab") }).slice(1);
  const show = (change: Partial<ListState>) => setSearch(kept(writeListState({ ...state, page: 1, ...change }, screen.sort)), { replace: true });
  const pastEnd = size !== null && !page.loading && page.data !== null && items.length === 0 && total > 0 && state.page > span.pages;
  useEffect(() => {
    if (pastEnd) setSearch(kept(writeListState({ ...state, page: span.pages }, screen.sort)), { replace: true });
  });
  const openAt = (record: DataRecord) => (beside ? `${pathname}${withParams(search, { [OPENED]: record.id, tab: null })}` : openedAt(org, module, screen.entity, record));
  const filter = (field: string, value: string, title?: string) => {
    if (title) pickedTitles.set(`${about}.${field}:${value}`, title);
    show({ filters: { ...state.filters, [field]: value } });
    report({ type: "list.filtered", module, screen: name, attrs: { change: "filter", field, value } });
  };
  const sortBy = (column: string) => {
    const sort = nextSort(state.sort, column);
    show({ sort });
    report({ type: "list.filtered", module, screen: name, attrs: { change: "sort", sort } });
  };
  const titles = Object.fromEntries(Object.entries(state.filters).map(([field, value]) => [field, items.find((record) => record[field] === value)?._refs?.[field]?.title ?? pickedTitles.get(`${about}.${field}:${value}`)]));
  const narrowed = state.q !== "" || Object.keys(state.filters).length > 0 || state.fixed !== null;

  const exchange = <ListExchange module={module} entityName={screen.entity} entity={entity} query={listQuery(name, state, entity.fields, 1)} onImported={() => {
    setWork((count) => count + 1);
    reload();
  }} />;

  const list = (
    <>
      <ListFilters
        module={module}
        entity={entity}
        screen={screen}
        state={state}
        stepped={stepped}
        counts={segments.data ?? undefined}
        titles={titles}
        columns={columns}
        onFilter={filter}
        onDrop={() => show({ fixed: null })}
        onSearch={(q) => {
          show({ q });
          report({ type: "list.filtered", module, screen: name, attrs: { change: "search", q } });
        }}
        onSort={sortBy}
      />
      <div ref={area} className={cn("relative flex min-h-0 flex-1 flex-col", card ? "overflow-hidden" : "overflow-y-auto")}>
        {page.error || counts.error ? (
          <LoadProblem error={page.error ?? counts.error} onRetry={reload} />
        ) : !page.data ? (
          <SkeletonRows rows={8} className="px-(--edge) narrow:px-4" />
        ) : total === 0 ? (
          narrowed ? (
            <Notice
              title={copy.list.nothingFound}
              action={
                <Button size="sm" onClick={() => show({ q: "", filters: {}, fixed: null })}>
                  {copy.list.resetFilters}
                </Button>
              }
            />
          ) : (
            <Notice
              title={screen.empty ?? copy.list.empty(entity.label.many)}
              action={
                entity.can.create && (
                  <button type="button" data-create={screen.entity} className={TEXT_LINK} onClick={create}>
                    {copy.record.create(entity.label.one)}
                    <ArrowRight className="size-3.5" aria-hidden />
                  </button>
                )
              }
            />
          )
        ) : (
          <div ref={fitArea} className={cn("transition-opacity duration-150", page.loading && "opacity-60")}>
            {card && <Gallery entity={entity} card={card} items={items} onOpen={(record) => openedAt(org, module, screen.entity, record)} />}
            {!card && (fitted || lines) && (
              <RecordTable
                entity={entity}
                columns={fitted && !lines ? fitted.map((column) => column.name) : columns}
                widths={fitted && !lines ? fitted.map((column) => column.width) : undefined}
                items={items}
                sort={state.sort}
                onOpen={openAt}
                onSort={sortBy}
                groups={page.data.groups ?? undefined}
                groupField={groupField}
                chosen={opened}
                lines={lines}
              />
            )}
          </div>
        )}
        <Probe probe={probe} tables={[{ key: about, entity, columns, items }]} />
      </div>
      {inPage && !card && page.data && total > 0 && <PartFoot module={module} name={name} screen={{ ...screen, totals: summing }} entity={entity} state={state} columns={fitted && !lines ? fitted.map((column) => column.name) : columns} widths={fitted && !lines ? fitted.map((column) => column.width) : undefined} total={total} />}
      {!inPage && summing.length > 0 && <Totals module={module} name={name} screen={screen} entity={entity} state={state} />}
      {/* Always there, so the room for rows does not change when the count arrives; on a page the foot says how many */}
      {(!inPage || span.pages > 1) && <Pager
        span={span}
        onPage={(next) => {
          show({ page: next });
          report({ type: "list.filtered", module, screen: name, attrs: { change: "page", page: next } });
        }}
      />}
    </>
  );

  return (
    <>
      <ModuleBar
        module={module}
        screen={name}
        onChanged={() => {
          reload();
          // a long action of the module shows its line under the bar
          setWork((count) => count + 1);
        }}
        // narrow, the bottom strip holds the pages and „anlegen“; import and export move up beside the module's menu
        tools={narrow && exchange}
        action={
          <>
            {!narrow && exchange}
            {entity.can.create && (
              <Button variant="primary" data-create={screen.entity} onClick={create}>
                <Plus className="size-4" aria-hidden />
                {copy.record.create(entity.label.one)}
              </Button>
            )}
          </>
        }
      />
      <div className="px-(--edge) empty:hidden narrow:px-4">
        <JobLines module={module} version={work} onFinished={reload} />
      </div>
      {/* The list stays where it is when a record opens beside it: moved, it would be drawn anew and measure nothing. */}
      <div className={cn("flex min-h-0 flex-1", opened && "border-t border-hairline")}>
        <div className={cn("flex min-h-0 flex-col", opened ? "w-[42%] max-w-[34rem] shrink-0" : "min-w-0 flex-1")}>{list}</div>
        {opened && recordScreen?.kind === "record" && (
          <section aria-label={entity.label.one} className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-hairline">
            <RecordScreen key={opened} module={module} name={entity.record_screen as string} screen={recordScreen} id={opened} beside={{ close: `${pathname}${withParams(search, { [OPENED]: null, tab: null })}`, onChanged: reload }} />
          </section>
        )}
      </div>
      {creating && (
        <CreateDialog
          module={module}
          entityName={screen.entity}
          onClose={() => setCreating(false)}
          onCreated={(record) => {
            setCreating(false);
            const to = beside ? `${pathname}${withParams(search, { [OPENED]: record.id, tab: null })}` : recordPath(org, module, screen.entity, record.id);
            reload();
            if (to) navigate(to);
          }}
        />
      )}
    </>
  );
}
