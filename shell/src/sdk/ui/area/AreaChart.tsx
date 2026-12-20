import type { Period } from "../../../api";
import { SplitChart } from "../plot/split";
import type { Format, Row } from "../style";

export type AreaChartProps = {
  // one to four words („Umsatz nach Leistung“)
  title: string;
  // the rows: records (`useList`) or one row per period and group; while they are not there yet (`undefined`) the chart is a ghost
  rows: Row[] | undefined;
  // the key of the group a row belongs to; the three largest groups are areas of their own, the others „Sonstige“
  split: string;
  // the key of the period or day a row falls in. Default: `group`
  x?: string;
  // the key of each row's figure, summed per period and group; rows without it count one each. Default: `count`
  y?: string;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // the period ISO days in `x` are summed into (`week`, `month`); guessed when left out (first days of months are months)
  period?: Period;
  // what the (i) explains: where the figures come from, what is counted
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

// all periods there are, as far as twelve months reach
const MOST_PERIODS = 12;

// What a figure over time is made of, as stacked areas: the whole's course and its largest parts at once.
export function AreaChart({ title, rows, split, x = "group", y = "count", format = y === "count" ? "count" : "number", period, info, ghost = false }: AreaChartProps) {
  return <SplitChart title={title} rows={rows} x={x} split={split} y={y} format={format} period={period} info={info} ghost={ghost} areas most={MOST_PERIODS} share={false} />;
}
