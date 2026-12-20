import type { Field, TableScreen as TableSpec } from "../api";
import { copy } from "../copy";
import { tableChartOf, type Drawn } from "../lib/charts";
import { formatValue, NUMERIC } from "../lib/format";
import { useLoad } from "../lib/useLoad";
import { useNavigate } from "react-router";
import { openPath } from "../lib/opens";
import { useOrg } from "../org";
import { LoadProblem, Notice, SkeletonRows } from "../ui/layout";
import { SimpleTable } from "../ui/SimpleTable";
import { Chart } from "./Chart";
import { Ranking, RANKING_BARS } from "./DashboardParts";
import { ModuleBar } from "./ModuleBar";
import type { ScreenProps } from "./ModuleScreen";
import { tableRead } from "./reads";

const CHART_HEIGHT = "16rem";
// a lying bar of a ranking, with the room between bars
const RANKED_PX = 36;

// Rows the module works out itself (a forecast, a load per machine), drawn as a table and, when the module says
// so, as bars or a line above it. The rows come from the module's own route; the person's rights apply there.
export function TableScreen({ module, name, screen }: ScreenProps<TableSpec>) {
  const org = useOrg();
  const { api } = org;
  const navigate = useNavigate();
  const rows = useLoad(...tableRead(api, module, name, screen));
  const items = rows.data?.rows ?? [];
  const first = screen.chart?.y[0];
  const unit: Field = { type: screen.columns.find((column) => column.key === first)?.type ?? "decimal" };
  return (
    <>
      <ModuleBar module={module} screen={name} />
      {rows.error ? (
        <LoadProblem error={rows.error} onRetry={rows.reload} />
      ) : !rows.data ? (
        <SkeletonRows rows={6} className="px-6" />
      ) : items.length === 0 ? (
        <Notice title={copy.chart.empty} />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          {screen.chart?.kind === "ranking" && <TableRanking drawn={tableChartOf(screen.chart, screen.columns, items)} format={(value) => formatValue(unit, value)} />}
          {screen.chart && screen.chart.kind !== "ranking" && (
            <div className="border-b border-hairline px-6 pt-4 pb-3 narrow:px-4" style={{ height: CHART_HEIGHT }}>
              <Chart className="h-full" drawn={tableChartOf(screen.chart, screen.columns, items)} kind={screen.chart.kind} format={(value) => formatValue(unit, value)} />
            </div>
          )}
          <SimpleTable
            columns={screen.columns.map((column) => ({ label: column.label, className: NUMERIC.has(column.type) ? "text-right" : undefined }))}
            rows={items.map((row, index) => {
              const to = openPath(org, module, row._open);
              return { key: String(index), cells: screen.columns.map((column) => formatValue({ type: column.type }, row[column.key])), onOpen: to ? () => void navigate(to) : undefined };
            })}
          />
        </div>
      )}
    </>
  );
}

// The rows as lying bars from the largest down, the largest ten, each with its figure; as wide as reads well.
function TableRanking({ drawn, format }: { drawn: Drawn; format: (value: number) => string }) {
  const values = drawn.series[0]?.values ?? [];
  const ranked = drawn.labels
    .map((label, at) => ({ key: String(at), label, value: values[at] ?? 0, group: undefined }))
    .filter((one) => one.value !== 0)
    .sort((left, right) => Math.abs(right.value) - Math.abs(left.value))
    .slice(0, RANKING_BARS);
  if (ranked.length === 0) return null;
  return (
    <div className="border-b border-hairline px-6 py-4 narrow:px-4">
      <div className="flex max-w-3xl flex-col" style={{ height: ranked.length * RANKED_PX }}>
        <Ranking groups={ranked} format={format} />
      </div>
    </div>
  );
}
