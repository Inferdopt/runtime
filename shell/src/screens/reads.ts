import type { AggregateRow, Api, BoardScreen as BoardSpec, CalendarScreen as CalendarSpec, DashboardScreen as DashboardSpec, DataRecord, Entity, GridPeriod, ListScreen as ListSpec, MapScreen as MapSpec, Meta, Module, Page, RecordScreen as RecordSpec, Screen, TableScreen as TableSpec, TreeScreen as TreeSpec, Value, Where } from "../api";
import { copy } from "../copy";
import type { Load } from "../lib/cache";
import { daysFrom, localDay, mondayOf, monthDays, planDays, timelineDays, weekWindows, within, yearDays } from "../lib/calendar";
import { listWhereOf } from "../lib/charts";
import { NUMERIC } from "../lib/format";
import { groupedPages, groupWhere, listGroups, type ListGroup } from "../lib/groups";
import { recordLayout } from "../lib/screens";
import { withAncestors } from "../lib/tree";
import type { Read } from "../lib/useLoad";
import { listQuery, mergeWhere, readListState, type ListState } from "../lib/where";
import { entityOf } from "../org";
import { chartRows, tileMetric, tileReads } from "./DashboardParts";

// What each standard screen reads, by key: one place for the screen and for its prefetch (frame/prefetch.ts), so a
// screen opened after a prefetch finds every read under the key it asks for.
const read = <T>(key: string, load: Load<T>): Read<T> => [key, load];

const LINES_AT_MOST = 200;
const CARDS_AT_MOST = 200;
const CALENDAR_AT_MOST = 200;
export const LEVEL_AT_MOST = 200;
// the most records the runtime gives at once, and the most a map shows
const MAP_PAGE = 200;
const MAP_AT_MOST = 1000;
// a page of a list: so many rows, the list scrolls under its headings when they are more than its panel holds
export const PAGE_ROWS = 50;
export const ROW_PX = 44;
// a row where a list stands as a part of a page, as the catalog's table has it
export const PART_ROW_PX = 40;
// a row of a narrow list: what the record is called over what else the list shows
export const LINES_PX = 60;
// the heading of a group of rows (`group_by`)
export const GROUP_PX = 40;
// the record a list opens beside itself (`side`), by its id
export const OPENED = "open";

export function recordReads(api: Api, module: string, screen: RecordSpec, id: string) {
  const entity = `${module}.${screen.entity}`;
  const { tabs: sections } = recordLayout(screen);
  return {
    record: read(`record:${entity}:${id}`, (signal) => api.get(module, screen.entity, id, signal)),
    // two screens of one record may lay its lines out in other tabs
    lines: read(`lines:${entity}:${id}:${sections.map((section) => section.children ?? "").join(",")}`, async (signal) => {
      const pages = await Promise.all(sections.map((section) => (section.children ? api.list(module, section.children, { where: { [screen.entity]: id }, sort: "created_at", limit: LINES_AT_MOST }, signal) : null)));
      return pages.map((page) => page?.items ?? null);
    }),
    related: read(`related:${entity}:${id}`, (signal) => api.related(module, screen.entity, id, signal)),
    files: read(`files:${entity}:${id}`, (signal) => api.documents({ entity, id }, signal)),
    timeline: read(`timeline:${entity}:${id}`, (signal) => api.timeline(module, screen.entity, id, signal)),
  };
}

// The records of one group under its heading (`group_by`).
export type Grouped = { group: ListGroup; items: DataRecord[] };
export type Shown = Page & { groups: Grouped[] | null };
// `size`: the rows of a page, null while a gallery measures how many cards fit; `lines`: a row per record in two lines
type ListAt = { module: string; name: string; screen: ListSpec; entity: Entity; state: ListState; size: number | null; lines: boolean };

// A list asks how many records each group holds (`group_by`), and then the part of each group its page shows.
export function listReads(api: Api, { module, name, screen, entity, state, size, lines }: ListAt) {
  const about = `${module}.${screen.entity}`;
  const card = Boolean(screen.card && entity.fields[screen.card.title]);
  // a list drawn on a page written as code (`name` empty) is no screen of the manifest: its filter goes with the query
  const asked = size === null ? null : listQuery(name, state, entity.fields, size);
  const query = asked && !name ? { ...asked, where: mergeWhere(screen.where, asked.where) } : asked;
  const groupField = screen.group_by && !card && !state.q ? entity.fields[screen.group_by] : undefined;
  const grouping = groupField ? (screen.group_by ?? null) : null;
  const counted = mergeWhere(screen.where, query?.where);
  const rowPx = lines ? LINES_PX : ROW_PX;
  const counts = read(JSON.stringify(["groups", about, grouping, counted]), (signal) =>
    grouping ? api.aggregate(module, screen.entity, { metrics: [{ op: "count" }], group_by: grouping, where: counted }, signal) : Promise.resolve(null),
  );
  const page = (rows: AggregateRow[] | undefined) => {
    const groups = groupField && rows ? listGroups(groupField, rows, copy.calendar.without) : null;
    const pages = groups ? groupedPages(groups.map((group) => group.count), PAGE_ROWS * rowPx, rowPx, GROUP_PX) : null;
    const slices = pages?.[state.page - 1] ?? [];
    const shown = read<Shown | null>(JSON.stringify([about, query, grouping && slices, groups]), async (signal) => {
      if (query === null) return null;
      if (!grouping) return { ...(await api.list(module, screen.entity, query, signal)), groups: null };
      if (!groups) return null;
      const parts = await Promise.all(slices.map(({ group, offset, limit }) => api.list(module, screen.entity, { ...query, where: mergeWhere(query.where, groupWhere(grouping, groups[group] as ListGroup)), offset, limit }, signal)));
      return { items: parts.flatMap((part) => part.items), total: groups.reduce((sum, group) => sum + group.count, 0), groups: slices.map(({ group }, index) => ({ group: groups[group] as ListGroup, items: parts[index]?.items ?? [] })) };
    });
    return { groups, pages, read: shown };
  };
  return { query, groupField, rowPx, counts, page };
}

// The sums of a list's number fields over every record its filters hold; none while a search is typed.
export function listSums(api: Api, module: string, name: string, screen: ListSpec, entity: Entity, state: ListState) {
  const totals = (screen.totals ?? []).filter((field) => entity.fields[field]);
  const where = mergeWhere(screen.where, listQuery(name, state, entity.fields, 1).where);
  return {
    totals,
    read: read(JSON.stringify(["totals", module, screen.entity, where, state.q]), (signal) =>
      state.q ? Promise.resolve(null) : api.aggregate(module, screen.entity, { metrics: totals.map((field) => ({ op: "sum" as const, field })), where }, signal),
    ),
  };
}

// How many records each step of a choice holds (and what a number field sums there), and all of them: what a list's
// step switch and an overview's step row both count.
export type Segments = { all: number; by: Record<string, number>; sums: Record<string, number> };
export function stepReads(api: Api, module: string, entity: string, field: string | null, where: Where | undefined, summed: string | null = null) {
  return read<Segments | null>(JSON.stringify(["segments", module, entity, field, where ?? null, summed]), async (signal) => {
    if (!field) return null;
    const { rows } = await api.aggregate(module, entity, { metrics: [{ op: "count" }, ...(summed ? [{ op: "sum" as const, field: summed }] : [])], group_by: field, ...(where ? { where } : {}) }, signal);
    const by = Object.fromEntries(rows.map((row) => [String(row.group ?? ""), Number(row.count ?? 0)]));
    const sums = summed ? Object.fromEntries(rows.map((row) => [String(row.group ?? ""), Number(row[`sum_${summed}`] ?? 0)])) : {};
    return { all: Object.values(by).reduce((sum, count) => sum + count, 0), by, sums };
  });
}

// The steps of a list's switch under its other filters (not the switch's own, not a search, which an aggregate cannot
// follow): `field` the switch's choice, none without one.
export function segmentReads(api: Api, module: string, name: string, screen: ListSpec, entity: Entity, state: ListState, field: string | null) {
  const others = Object.fromEntries(Object.entries(state.filters).filter(([key]) => key !== field));
  return stepReads(api, module, screen.entity, field, mergeWhere(screen.where, listQuery(name, { ...state, filters: others }, entity.fields, 1).where));
}

export function boardReads(api: Api, module: string, name: string, screen: BoardSpec, entity: Entity) {
  const { value } = screen.card;
  const summed = value && NUMERIC.has(entity.fields[value]?.type ?? "") ? value : null;
  return {
    summed,
    cards: read(`cards:${module}.${name}`, (signal) => api.list(module, screen.entity, { sort: "-updated_at", limit: CARDS_AT_MOST }, signal)),
    totals: read(`totals:${module}.${name}`, (signal) => api.aggregate(module, screen.entity, { metrics: [{ op: "count" }, ...(summed ? [{ op: "sum" as const, field: summed }] : [])], group_by: screen.group_by }, signal)),
  };
}

// Parts in an order of their own (lists above charts, tiles between them) are drawn one section under the other.
export const sectioned = (screen: DashboardSpec): boolean => (screen.sections?.length ?? 0) > 1 || Boolean(screen.sections?.some((section) => section.title));

export function dashboardReads(api: Api, module: string, name: string, screen: DashboardSpec, found: Module) {
  const sections = sectioned(screen) ? (screen.sections ?? []) : null;
  const tiles = sections ? sections.flatMap((section) => section.tiles) : screen.tiles;
  const lists = sections ? sections.flatMap((section) => section.lists) : screen.lists;
  const charts = sections ? sections.flatMap((section) => section.charts) : (screen.charts ?? []);
  return {
    figures: read(`tiles:${module}.${name}`, (signal) => Promise.all(tiles.map((tile) => api.aggregate(module, tile.entity, { metrics: [tileMetric(tile)], where: tile.where }, signal)))),
    pages: read(`lists:${module}.${name}`, (signal) => Promise.all(lists.map((list) => api.list(module, list.entity, { where: listWhereOf(list, found.entities[list.entity]), sort: list.sort, limit: list.limit }, signal)))),
    bars: read(`charts:${module}.${name}`, (signal) => Promise.all(charts.map((chart) => chartRows(api, module, chart, signal)))),
    // each tile reads its trend and share itself (DashboardParts.tsx TileBody)
    tiles: tiles.flatMap((tile) => Object.values(tileReads(api, module, tile, found.entities[tile.entity]))),
  };
}

// The days a calendar shows around `anchor`: a week of hours, a year, a timeline, a plan of as many days as fit
// `width`, else a month of weeks.
export function calendarView(screen: CalendarSpec, anchor: string, width: number) {
  const week = screen.view === "week";
  const year = screen.view === "year";
  const timeline = Boolean(screen.timeline) && !week && !year;
  const plan = Boolean(screen.group_by) && !timeline && !week && !year;
  const days = week ? daysFrom(mondayOf(anchor), 7) : year ? yearDays(anchor) : timeline ? timelineDays(anchor) : plan ? planDays(anchor, width) : monthDays(anchor);
  return { week, year, timeline, plan, days, first: days[0] ?? anchor, last: days[days.length - 1] ?? anchor };
}

export function calendarRead(api: Api, module: string, name: string, screen: CalendarSpec, { week, days, first, last }: ReturnType<typeof calendarView>) {
  return read(`calendar:${module}.${name}:${first}:${last}`, async (signal) => {
    if (!week) return api.list(module, screen.entity, { where: within(screen.where, screen.start, screen.end, first, last), sort: screen.start, limit: CALENDAR_AT_MOST }, signal);
    const pages = await Promise.all(weekWindows(screen.where, screen.start, screen.end, days).map((where) => api.list(module, screen.entity, { where, sort: screen.start, limit: CALENDAR_AT_MOST }, signal)));
    return { items: pages.flatMap((page) => page.items), total: pages.reduce((sum, page) => sum + page.total, 0) };
  });
}

export const gridRead = (api: Api, module: string, name: string, period: GridPeriod, start: string | null) =>
  read(`grid:${module}.${name}:${period}:${start ?? ""}`, (signal) => api.grid(module, name, { period, ...(start ? { start } : {}) }, signal));

// A tree's records sorted by its first column; the top level, or with `q` what a search finds and every record on the
// way to it.
export function treeReads(api: Api, module: string, screen: TreeSpec, entity: Entity, q: string) {
  const about = `${module}.${screen.entity}`;
  const sort = screen.columns.find((column) => entity.fields[column]) ?? "created_at";
  return {
    sort,
    counts: read(JSON.stringify(["tree-counts", about, screen.where]), (signal) => api.aggregate(module, screen.entity, { metrics: [{ op: "count" }], group_by: screen.parent, where: screen.where }, signal)),
    top: read(JSON.stringify(["tree", about, screen.where, q]), async (signal) => {
      if (!q) return { ...(await api.list(module, screen.entity, { where: mergeWhere(screen.where, { [screen.parent]: { null: true } }), sort, limit: LEVEL_AT_MOST }, signal)), search: null };
      const page = await api.list(module, screen.entity, { q, where: screen.where, sort, limit: LEVEL_AT_MOST }, signal);
      const records = await withAncestors(page.items, screen.parent, async (ids) => (await api.list(module, screen.entity, { where: { id: { in: ids } }, limit: LEVEL_AT_MOST }, signal)).items);
      return { ...page, search: { records, matches: new Set(page.items.map((record) => record.id)) } };
    }),
  };
}

export const mapRead = (api: Api, module: string, screen: MapSpec) =>
  read(JSON.stringify(["map", module, screen.entity, screen.where]), async (signal) => {
    const first = await api.list(module, screen.entity, { where: screen.where, sort: screen.label ?? undefined, limit: MAP_PAGE }, signal);
    const offsets = Array.from({ length: Math.ceil(Math.min(first.total, MAP_AT_MOST) / MAP_PAGE) - 1 }, (_, index) => (index + 1) * MAP_PAGE);
    const rest = await Promise.all(offsets.map((offset) => api.list(module, screen.entity, { where: screen.where, sort: screen.label ?? undefined, limit: MAP_PAGE, offset }, signal)));
    return { items: [first, ...rest].flatMap((page) => page.items), total: first.total };
  });

export const tableRead = (api: Api, module: string, name: string, screen: TableSpec) =>
  read(`table:${module}.${name}`, (signal) => api.moduleGet<{ rows: Record<string, Value>[] }>(module, screen.route, signal));

// Where a prefetch stands: the screen at an address, with the state its address holds, as wide as the frame is now.
export type ScreenAt<S extends Screen = Screen> = { api: Api; meta: Meta; module: string; name: string; screen: S; id?: string; search: URLSearchParams; narrow: boolean; wide: boolean };
export type Fetch = (read: Read<unknown>) => Promise<unknown>;
type Predict<S extends Screen> = (at: ScreenAt<S>, fetch: Fetch) => Promise<unknown>;
const each = (fetch: Fetch, reads: Read<unknown>[]) => Promise.all(reads.map(fetch));
const found = ({ meta, module }: ScreenAt) => meta.modules[module] as Module;

// What a standard screen reads as it opens, from its first state (a calendar at today, a grid at its first period, a
// tree folded): fetched through `fetch`, a list's groups before its page. A gallery measures its cards before it reads.
const PREDICTED: { [K in Screen["kind"]]?: Predict<Extract<Screen, { kind: K }>> } = {
  record: (at, fetch) => each(fetch, at.id ? Object.values(recordReads(at.api, at.module, at.screen, at.id)) : []),
  list: async (at, fetch) => {
    const entity = entityOf(found(at), at.screen.entity);
    const state = readListState(at.search, at.screen.sort);
    const opened = at.search.get(OPENED);
    const recordScreen = entity.record_screen ? found(at).screens[entity.record_screen] : undefined;
    const beside = opened && at.screen.side && at.wide && recordScreen?.kind === "record" ? Object.values(recordReads(at.api, at.module, recordScreen, opened)) : [];
    const card = Boolean(at.screen.card && entity.fields[at.screen.card.title]);
    const reads = listReads(at.api, { module: at.module, name: at.name, screen: at.screen, entity, state, size: card ? null : PAGE_ROWS, lines: at.narrow || beside.length > 0 });
    const sums = at.screen.totals?.length ? [listSums(at.api, at.module, at.name, at.screen, entity, state).read] : [];
    const others = each(fetch, [...sums, ...beside]);
    const counts = (await fetch(reads.counts)) as { rows: AggregateRow[] } | null;
    return Promise.all([others, card ? null : fetch(reads.page(counts?.rows).read)]);
  },
  board: (at, fetch) => {
    const { cards, totals } = boardReads(at.api, at.module, at.name, at.screen, entityOf(found(at), at.screen.entity));
    return each(fetch, [cards, totals]);
  },
  dashboard: (at, fetch) => {
    const { figures, pages, bars, tiles } = dashboardReads(at.api, at.module, at.name, at.screen, found(at));
    return each(fetch, [figures, pages, bars, ...tiles]);
  },
  // a plan measures how many days fit; it reads first for as many as it is drawn with before that
  calendar: (at, fetch) => fetch(calendarRead(at.api, at.module, at.name, at.screen, calendarView(at.screen, localDay(new Date()), Number.POSITIVE_INFINITY))),
  grid: (at, fetch) => fetch(gridRead(at.api, at.module, at.name, at.screen.period, null)),
  tree: (at, fetch) => {
    const { counts, top } = treeReads(at.api, at.module, at.screen, entityOf(found(at), at.screen.entity), "");
    return each(fetch, [counts, top]);
  },
  map: (at, fetch) => fetch(mapRead(at.api, at.module, at.screen)),
};

export function predicted(at: ScreenAt, fetch: Fetch): Promise<unknown> {
  const predict = PREDICTED[at.screen.kind] as Predict<Screen> | undefined;
  return predict ? predict(at, fetch) : Promise.resolve();
}
