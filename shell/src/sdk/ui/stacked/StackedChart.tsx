import type { Period } from "../../../api";
import { SplitChart } from "../plot/split";
import type { Format, Row } from "../style";

export type StackedChartProps = {
  // one to four words („Aufträge nach Status“)
  title: string;
  // the rows: records (`useList`) or one row per period and group; while they are not there yet (`undefined`) the chart is a ghost
  rows: Row[] | undefined;
  // the key of the group a row belongs to; the three largest groups are parts of their own, the others „Sonstige“
  split: string;
  // the key of the period or day a row falls in. Default: `group`
  x?: string;
  // the key of each row's figure, summed per period and group; rows without it count one each. Default: `count`
  y?: string;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // the period ISO days in `x` are summed into (`week`, `month`); guessed when left out (first days of months are months)
  period?: Period;
  // each column's parts as shares of its whole, so columns of different size compare. Default: false
  share?: boolean;
  // what the (i) explains: where the figures come from, what is counted
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

// the latest eight periods (feat/app-ui-kit, components/core/stacked)
const MOST_PERIODS = 8;

// What a total per period is made of, as stacked columns: the latest eight periods, each of its largest parts.
export function StackedChart({ title, rows, split, x = "group", y = "count", format = y === "count" ? "count" : "number", period, share = false, info, ghost = false }: StackedChartProps) {
  return <SplitChart title={title} rows={rows} x={x} split={split} y={y} format={format} period={period} info={info} ghost={ghost} areas={false} most={MOST_PERIODS} share={share} />;
}
