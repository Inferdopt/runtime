import { ArrowRight, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type { Chart, DashboardScreen as DashboardSpec } from "../api";
import { copy } from "../copy";
import { fitColumns, listsPerRow } from "../lib/fit";
import { textWidth } from "../lib/measure";
import { useLoad } from "../lib/useLoad";
import { behindOf } from "../lib/where";
import { actionPathOf } from "../lib/livePaths";
import { listPath, openedAt, recordPath, useModule, useOrg } from "../org";
import { CreateDialog } from "../record/CreateDialog";
import { useStartCreate } from "../record/CreatePage";
import { useActionFlow } from "../record/actions";
import { Button, TEXT_LINK } from "../ui/Button";
import { cn } from "../ui/cn";
import { LoadProblem, Notice, SectionHead } from "../ui/layout";
import { useNarrow } from "../ui/width";
import { listPartOf } from "../lib/charts";
import { DashboardChart, RANKING_BARS, ShortList, TileBody } from "./DashboardParts";
import { measured, Probe, useRoom } from "./Fitted";
import { RecordTable } from "./ListScreen";
import { ModuleBar } from "./ModuleBar";
import type { ScreenProps } from "./ModuleScreen";
import { dashboardReads, PART_ROW_PX, ROW_PX, sectioned } from "./reads";
import { useInPage } from "../sdk/host";

const TILES_PER_ROW = 4;
// what a figure needs to be read whole (a sum in thousands of euros at the figure's size, with the tile's padding)
const TILE_PX = 180;
const CHARTS_PER_ROW = 2;
const CHART_HEIGHT = "15rem";
// a cashflow carries two pictures over one time axis, a split chart a row per group or a legend: each takes a taller row
// of its own
const TALL_HEIGHT = "19rem";
const own = (chart: Chart) => chart.kind === "cashflow" || Boolean(chart.split);
// a treemap, a combo's legend and two scales and a ranking of more bars than a short chart holds stand as tall
const SHORT_RANKING = 6;
const tall = (chart: Chart) => own(chart) || chart.kind === "treemap" || chart.kind === "combo" || (chart.kind === "ranking" && (chart.limit ?? RANKING_BARS) > SHORT_RANKING);

// Charts side by side, a cashflow or a split chart in a row of its own, and the last chart with the rest of its row: each one's span,
// whether it stands right of another or below a row, and its height, the tallest of its row's.
function chartPlaces(charts: Chart[], perRow: number) {
  let slot = 0;
  const places = charts.map((chart, index) => {
    if (own(chart) && slot % perRow > 0) slot += perRow - (slot % perRow);
    const rest = perRow - (slot % perRow);
    // the last chart, and one before a chart with a row of its own, have the rest of their row
    const next = charts[index + 1];
    const span = own(chart) || !next || own(next) ? rest : 1;
    const place = { span, left: slot % perRow > 0, top: slot >= perRow, row: Math.floor(slot / perRow) };
    slot += span;
    return place;
  });
  const tallRows = new Set(places.filter((_, index) => tall(charts[index]!)).map((place) => place.row));
  return places.map((place) => ({ ...place, height: tallRows.has(place.row) ? TALL_HEIGHT : CHART_HEIGHT }));
}

const LIST_HEAD_PX = 52;
// A list's head: the title (14 px, semibold), its count and the link (13 px) with its arrow, the gaps between them
// and the list's margins.
const HEAD_GAPS_PX = 3 * 12 + 4 + 14 + 2 * 24;
const TABLE_HEAD_PX = 36;

// Figures in a row, short lists under them. Every figure and every list leads to the rows behind it. Narrow, the
// figures stand two by two, charts and lists one under the other, and the screen scrolls.
export function DashboardScreen({ module, name, screen }: ScreenProps<DashboardSpec>) {
  if (sectioned(screen)) return <SectionedDashboard module={module} name={name} screen={screen} />;
  return <FittedDashboard module={module} name={name} screen={screen} />;
}

function FittedDashboard({ module, name, screen }: ScreenProps<DashboardSpec>) {
  const org = useOrg();
  const { api, report } = org;
  const found = useModule(module);
  const reads = dashboardReads(api, module, name, screen, found);
  const figures = useLoad(...reads.figures);
  const lists = useLoad(...reads.pages);
  const charts = screen.charts ?? [];
  const bars = useLoad(...reads.bars);
  const error = figures.error ?? lists.error ?? bars.error;
  const narrow = useNarrow();
  const inPage = useInPage();
  const rowPx = inPage ? PART_ROW_PX : ROW_PX;
  const chartsPerRow = narrow ? 1 : CHARTS_PER_ROW;
  const { area, probe, room } = useRoom(!error);
  const tilesPerRow = narrow ? 2 : Math.max(2, Math.min(TILES_PER_ROW, Math.floor((room?.width ?? Number.POSITIVE_INFINITY) / TILE_PX)));
  const shown = screen.lists.flatMap((list) => {
    const entity = found.entities[list.entity];
    if (!entity) return [];
    const known = list.columns.filter((column) => entity.fields[column]);
    return [{ list, entity, columns: measured(entity, known, room?.natural[screen.lists.indexOf(list)]) }];
  });
  const heads = shown.map(({ list }) => headWidth(list.title, lists.data?.[screen.lists.indexOf(list)]?.total));
  const side = narrow ? 1 : room ? listsPerRow(shown.map((one) => one.columns), room.width, heads) : Math.max(1, shown.length);
  // on a page its part is as tall as the list's own rows (its `limit`), so they all show
  const rows = narrow || inPage ? Number.POSITIVE_INFINITY : room ? Math.max(1, Math.floor((room.height / Math.ceil(shown.length / side) - LIST_HEAD_PX - TABLE_HEAD_PX) / rowPx)) : 0;

  const reload = () => {
    figures.reload();
    lists.reload();
    bars.reload();
  };

  return (
    <>
      <ModuleBar module={module} screen={name} action={<BarButtons module={module} screen={screen} onDone={reload} />} />
      {error ? (
        <LoadProblem error={error} onRetry={reload} />
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden narrow:overflow-y-auto">
          {screen.tiles.length > 0 && (
            <div className="grid shrink-0 border-b border-hairline" style={{ gridTemplateColumns: `repeat(${Math.min(screen.tiles.length, tilesPerRow)}, minmax(0, 1fr))` }}>
              {screen.tiles.map((tile, index) => {
                const to = listPath(org, module, tile.entity, behindOf(tile.where, tile.label));
                const content = (
                  <TileBody
                    module={module}
                    tile={tile}
                    entity={found.entities[tile.entity]}
                    row={figures.data?.[index]?.rows[0]}
                    ready={Boolean(figures.data)}
                    arrow={to && <ArrowRight className="size-3.5 text-brand-strong opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-focus-visible:opacity-100 touch:opacity-100" aria-hidden />}
                  />
                );
                const frame = cn("group block min-w-0 px-(--edge) py-5 outline-offset-[-2px] narrow:px-4 narrow:py-4", index % tilesPerRow > 0 && "border-l border-hairline", index >= tilesPerRow && "border-t border-hairline");
                return to ? (
                  <Link key={tile.label} to={to} data-live-path={tilePathOf(tile)} onClick={() => report({ type: "nav.clicked", module, screen: name, attrs: { target: "tile", tile: tile.label } })} className={cn(frame, "transition-colors duration-100 hover:bg-surface")}>
                    {content}
                  </Link>
                ) : (
                  <div key={tile.label} data-live-path={tilePathOf(tile)} className={frame}>
                    {content}
                  </div>
                );
              })}
            </div>
          )}
          {charts.length > 0 && (
            <div className="grid shrink-0 border-b border-hairline" style={{ gridTemplateColumns: `repeat(${chartsPerRow}, minmax(0, 1fr))` }}>
              {charts.map((chart, index) => {
                const loaded = bars.data?.[index];
                const place = chartPlaces(charts, chartsPerRow)[index]!;
                return (
                  <section key={chart.title} data-live-path={partPathOf(chart.entity, chart.field ?? chart.by)} style={{ gridColumn: `span ${place.span}`, height: place.height }} className={cn("flex min-w-0 flex-col px-(--edge) pt-3 pb-3 narrow:px-4", place.left && "border-l border-hairline", place.top && "border-t border-hairline")}>
                    <SectionHead className="mb-2 border-b-0" title={chart.title} />
                    {loaded && loaded.rows.length === 0 && <p className="text-small text-ink-muted">{copy.chart.empty}</p>}
                    {loaded && loaded.rows.length > 0 && <DashboardChart chart={chart} entity={found.entities[chart.entity]} {...loaded} />}
                  </section>
                );
              })}
            </div>
          )}
          <div ref={area} className="grid min-h-0 flex-1 narrow:flex-none" style={{ gridTemplateColumns: `repeat(${side}, minmax(0, 1fr))`, gridTemplateRows: narrow ? undefined : `repeat(${Math.ceil(shown.length / side)}, minmax(0, 1fr))` }}>
            {shown.map(({ list, entity, columns }, index) => {
              const page = lists.data?.[screen.lists.indexOf(list)];
              const to = listPath(org, module, list.entity, behindOf(list.where, list.title));
              // The last list has the rest of its row.
              const span = index === shown.length - 1 ? side - (index % side) : 1;
              const fitted = room && fitColumns(columns, (room.width / side) * span);
              // on a page a work list is the catalog's table with the columns it names, never a list of days or a ranking
              const part = inPage ? "table" : listPartOf(list, entity).part;
              return (
                <section key={list.title} data-live-path={list.entity} style={{ gridColumn: `span ${span}` }} className={cn("flex min-w-0 flex-col overflow-hidden pt-4", inPage && "pt-2", index % side > 0 && "border-l border-hairline", index >= side && "border-t border-hairline", (page?.items.length ?? 0) > rows && "[&_tbody_tr:last-child]:border-b-0")}>
                  <SectionHead
                    className="mx-(--edge) border-b-0 narrow:mx-4"
                    title={list.title}
                    meta={page?.total}
                    action={
                      to && (
                        <Link to={to} className={TEXT_LINK} onClick={() => report({ type: "nav.clicked", module, screen: name, attrs: { target: "list", list: list.title } })}>
                          {copy.record.seeAll}
                          <ArrowRight className="size-3.5" aria-hidden />
                        </Link>
                      )
                    }
                  />
                  {page && page.items.length === 0 && (inPage ? <p className="px-(--edge) pb-3 text-small text-ink-muted narrow:px-4">{list.empty ?? copy.list.none}</p> : <Notice className="border-t border-hairline" title={list.empty ?? copy.list.none} />)}
                  {page && page.items.length > 0 && part !== "table" && <ShortList list={list} entity={entity} items={page.items} space={rows * rowPx + TABLE_HEAD_PX} to={(record) => openedAt(org, module, list.entity, record)} />}
                  {page && page.items.length > 0 && part === "table" && (fitted || narrow) && (
                    <RecordTable entity={entity} columns={fitted && !narrow ? fitted.map((column) => column.name) : columns.map((column) => column.name)} widths={fitted && !narrow ? fitted.map((column) => column.width) : undefined} items={page.items.slice(0, rows)} onOpen={(record) => openedAt(org, module, list.entity, record)} />
                  )}
                </section>
              );
            })}
          </div>
          <Probe probe={probe} tables={shown.map(({ list, entity, columns }) => ({ key: list.title, entity, columns: columns.map((column) => column.name), items: lists.data?.[screen.lists.indexOf(list)]?.items ?? [] }))} />
        </div>
      )}
    </>
  );
}

// What a dashboard offers at the top right, each for whoever may: „… anlegen“ per entity it names (`create`), opening
// the same page as a list's, then the module-level actions it names (`actions`); the first is the view's primary action.
function BarButtons({ module, screen, onDone }: { module: string; screen: DashboardSpec; onDone: () => void }) {
  const org = useOrg();
  const { actions, entities } = useModule(module);
  const navigate = useNavigate();
  const startCreate = useStartCreate();
  const flow = useActionFlow(module, () => onDone());
  const [creating, setCreating] = useState<string | null>(null);
  const creatable = (screen.create ?? []).filter((name) => entities[name]?.can.create);
  const runnable = (screen.actions ?? []).filter((name) => actions[name]);
  const variant = (index: number) => (index === 0 ? "primary" : "secondary");
  return (
    <>
      {creatable.map((name, index) => (
        <Button key={name} variant={variant(index)} data-create={name} onClick={() => startCreate(module, name) || setCreating(name)}>
          <Plus className="size-4" aria-hidden />
          {copy.record.create(entities[name]!.label.one)}
        </Button>
      ))}
      {runnable.map((name, index) => (
        <Button key={name} variant={variant(creatable.length + index)} data-live-path={actionPathOf(name)} loading={flow.busy === name} onClick={() => flow.start(name, null)}>
          {actions[name]?.label}
        </Button>
      ))}
      {flow.dialog}
      {creating && (
        <CreateDialog
          module={module}
          entityName={creating}
          onClose={() => setCreating(null)}
          onCreated={(record) => {
            setCreating(null);
            onDone();
            const to = recordPath(org, module, creating, record.id);
            if (to) navigate(to);
          }}
        />
      )}
    </>
  );
}

// A part of the start page as the workshop points into it (lib/livePaths.ts): the field it shows, else its entity.
const COUNTED = "count";
const partPathOf = (entity: string, field: string | null | undefined) => (field ? `${entity}.${field}` : entity);
// a figure is named by what it sums, else by what it counts: two counts of the same records differ by their filter,
// and a count of all of them is `<entity>.count`, apart from a list of the same records
const tilePathOf = (tile: { entity: string; field?: string | null; where?: Record<string, unknown> }) => partPathOf(tile.entity, tile.field ?? Object.keys(tile.where ?? {})[0] ?? COUNTED);

function headWidth(title: string, total: number | undefined): number {
  return textWidth(title, 14, 600) + textWidth(String(total ?? ""), 13) + textWidth(copy.record.seeAll, 13, 500) + HEAD_GAPS_PX;
}

// A dashboard whose manifest orders its parts: each section in turn, its title, its tiles in a row, its charts and its
// short lists (each with as many rows as it asks for), and the screen scrolls.
function SectionedDashboard({ module, name, screen }: ScreenProps<DashboardSpec>) {
  const org = useOrg();
  const { api, report } = org;
  const found = useModule(module);
  const narrow = useNarrow();
  const sections = screen.sections ?? [];
  const tiles = sections.flatMap((section) => section.tiles);
  const charts = sections.flatMap((section) => section.charts);
  const lists = sections.flatMap((section) => section.lists);
  const reads = dashboardReads(api, module, name, screen, found);
  const figures = useLoad(...reads.figures);
  const pages = useLoad(...reads.pages);
  const bars = useLoad(...reads.bars);
  const error = figures.error ?? pages.error ?? bars.error;
  const perRow = narrow ? 2 : TILES_PER_ROW;
  const reload = () => {
    figures.reload();
    pages.reload();
    bars.reload();
  };
  return (
    <>
      <ModuleBar module={module} screen={name} action={<BarButtons module={module} screen={screen} onDone={reload} />} />
      {error ? (
        <LoadProblem error={error} onRetry={reload} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {sections.map((section, number) => (
            <section key={number} aria-label={section.title ?? undefined} className="border-b border-hairline last:border-b-0">
              {section.title && <h2 className="px-(--edge) pt-5 pb-1 text-prose font-semibold text-ink narrow:px-4">{section.title}</h2>}
              {section.tiles.length > 0 && (
                <div className="grid" style={{ gridTemplateColumns: `repeat(${Math.min(section.tiles.length, perRow)}, minmax(0, 1fr))` }}>
                  {section.tiles.map((tile, index) => {
                    const to = listPath(org, module, tile.entity, behindOf(tile.where, tile.label));
                    const frame = cn("group block min-w-0 px-(--edge) py-5 outline-offset-[-2px] narrow:px-4 narrow:py-4", index % perRow > 0 && "border-l border-hairline", index >= perRow && "border-t border-hairline");
                    const content = <TileBody module={module} tile={tile} entity={found.entities[tile.entity]} row={figures.data?.[tiles.indexOf(tile)]?.rows[0]} ready={Boolean(figures.data)} />;
                    return to ? (
                      <Link key={tile.label} to={to} data-live-path={tilePathOf(tile)} onClick={() => report({ type: "nav.clicked", module, screen: name, attrs: { target: "tile", tile: tile.label } })} className={cn(frame, "transition-colors duration-100 hover:bg-surface")}>
                        {content}
                      </Link>
                    ) : (
                      <div key={tile.label} data-live-path={tilePathOf(tile)} className={frame}>
                        {content}
                      </div>
                    );
                  })}
                </div>
              )}
              {section.charts.length > 0 && (
                <div className="grid border-t border-hairline first:border-t-0" style={{ gridTemplateColumns: `repeat(${narrow ? 1 : CHARTS_PER_ROW}, minmax(0, 1fr))` }}>
                  {section.charts.map((chart, index) => {
                    const loaded = bars.data?.[charts.indexOf(chart)];
                    const place = chartPlaces(section.charts, narrow ? 1 : CHARTS_PER_ROW)[index]!;
                    return (
                      <section key={chart.title} data-live-path={partPathOf(chart.entity, chart.field ?? chart.by)} style={{ gridColumn: `span ${place.span}`, height: place.height }} className={cn("flex min-w-0 flex-col px-(--edge) py-3 narrow:px-4", place.left && "border-l border-hairline", place.top && "border-t border-hairline")}>
                        <SectionHead className="mb-2 border-b-0" title={chart.title} />
                        {loaded && loaded.rows.length === 0 && <p className="text-small text-ink-muted">{copy.chart.empty}</p>}
                        {loaded && loaded.rows.length > 0 && <DashboardChart chart={chart} entity={found.entities[chart.entity]} {...loaded} />}
                      </section>
                    );
                  })}
                </div>
              )}
              {section.lists.map((list) => {
                const entity = found.entities[list.entity];
                if (!entity) return null;
                const page = pages.data?.[lists.indexOf(list)];
                const to = listPath(org, module, list.entity, behindOf(list.where, list.title));
                return (
                  <section key={list.title} data-live-path={list.entity} className="border-t border-hairline pt-4 first:border-t-0">
                    <SectionHead
                      className="mx-(--edge) border-b-0 narrow:mx-4"
                      title={list.title}
                      meta={page?.total}
                      action={
                        to && (
                          <Link to={to} className={TEXT_LINK} onClick={() => report({ type: "nav.clicked", module, screen: name, attrs: { target: "list", list: list.title } })}>
                            {copy.record.seeAll}
                            <ArrowRight className="size-3.5" aria-hidden />
                          </Link>
                        )
                      }
                    />
                    {page && page.items.length === 0 && <Notice className="border-t border-hairline" title={list.empty ?? copy.list.none} />}
                    {page && page.items.length > 0 && listPartOf(list, entity).part !== "table" && <ShortList list={list} entity={entity} items={page.items} space={Number.POSITIVE_INFINITY} to={(record) => openedAt(org, module, list.entity, record)} />}
                    {page && page.items.length > 0 && listPartOf(list, entity).part === "table" && <RecordTable entity={entity} columns={list.columns.filter((column) => entity.fields[column])} items={page.items} onOpen={(record) => openedAt(org, module, list.entity, record)} />}
                  </section>
                );
              })}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
