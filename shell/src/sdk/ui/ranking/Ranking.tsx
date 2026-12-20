import { useState } from "react";
import { textWidth } from "../../../lib/measure";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { RankingOfParts, type RankingParts } from "../legacy";
import { EmptyPicture, PICTURE, valueOf } from "../plot/plot";
import { nameOf } from "../ranked";
import { colour, formatFigure, STRONG, VALUE, type Format, type Row } from "../style";

export type RankingChartProps = {
  // one to four words („Größte Kunden“)
  title: string;
  // the rows in any order, one bar each; while they are not there yet (`undefined`) the list is a ghost
  rows: Row[] | undefined;
  // the key that names each bar. Default: `group`
  label?: string;
  // the key of each bar's figure; a row without it counts once. Default: `count`
  value?: string;
  // how many of the largest are shown. Default: 6
  limit?: number;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // what the (i) explains: what is counted, over which time
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

// The new shape (`rows`), or the SDK's older one (`items`, sdk/parts.tsx before the library)
export type RankingProps = RankingChartProps | RankingParts;

// a ghost's bars, as shares of the largest
const GHOST = [1, 0.86, 0.72, 0.58, 0.46, 0.36];

// The largest groups from the top down as lying bars, each with its figure at its end (ported from feat/app-ui-kit,
// screens/DashboardParts.tsx `Ranking`): the first bar strong, the others pale; a bar at the pointer a step stronger.
// Each bar a row of 28 px from the top, as a list's rows stand (STYLE.md): a card made taller by its row keeps its
// rows where they are and the room under them.
export function Ranking(props: RankingProps) {
  return "items" in props ? <RankingOfParts {...props} /> : <RankingChart {...props} />;
}

function RankingChart({ title, rows, label: labelKey, value: valueKey, limit = 6, format: asFormat, info, ghost: asked = false }: RankingChartProps) {
  // without names the keys an aggregate gives (`group`, `count`), else rows that say `label` and `value` themselves
  const first = rows?.[0] ?? {};
  const label = labelKey ?? (!("group" in first) && "label" in first ? "label" : "group");
  const value = valueKey ?? (!("count" in first) && "value" in first ? "value" : "count");
  const format = asFormat ?? (value === "count" ? "count" : "number");
  const ghost = asked || !rows;
  const [pointed, setPointed] = useState<number | null>(null);
  const bars = (ghost ? [] : (rows ?? []))
    .map((row) => ({ label: nameOf(row, label), value: valueOf(row, value) }))
    .sort((left, right) => Math.abs(right.value) - Math.abs(left.value))
    .slice(0, limit);
  if (!ghost && !bars.length)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const largest = Math.max(1, ...bars.map((bar) => Math.abs(bar.value)));
  // the bars leave room for the longest figure at their end
  const room = Math.ceil(Math.max(0, ...bars.map((bar) => textWidth(formatFigure(format, bar.value), 13, 500)))) + 8;
  const named = bars[pointed ?? 0];
  const statement = named && (
    <>
      {`${named.label}: `}
      <span className={STRONG}>{formatFigure(format, named.value)}</span>
    </>
  );
  const shown = ghost ? GHOST.map((share) => ({ label: "", share })) : bars.map((bar) => ({ label: bar.label, share: Math.abs(bar.value) / largest, value: bar.value }));
  return (
    <Card title={title} statement={statement ?? ""} info={info} ghost={ghost}>
      <ol className={PICTURE} onPointerLeave={() => setPointed(null)}>
        {shown.map((bar, at) => (
          <li
            key={at}
            aria-label={ghost ? undefined : `${bar.label}: ${formatFigure(format, bars[at]?.value)}`}
            onPointerEnter={() => !ghost && setPointed(at)}
            onPointerDown={() => !ghost && setPointed(at)}
            className="grid h-7 shrink-0 grid-cols-[minmax(0,min(12rem,38%))_minmax(0,1fr)] items-center gap-3 text-small"
          >
            <span className={cn("truncate transition-colors duration-200", pointed === at ? "text-(--ui-ink)" : "text-(--ui-text)")}>{ghost ? <span className="ui-ghost-text inline-block w-4/5">&nbsp;</span> : bar.label}</span>
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={cn("h-2.5 min-w-0.5 shrink-0 rounded-full transition-colors duration-200", ghost && "ui-ghost")}
                style={{ width: ghost ? `${bar.share * 80}%` : `calc(${bar.share} * (100% - ${room}px))`, background: ghost ? undefined : at === 0 ? colour.now : at === pointed ? colour.pointed : colour.past }}
              />
              {ghost ? <span className="ui-ghost-text inline-block w-12">&nbsp;</span> : <span className={VALUE}>{formatFigure(format, bars[at]?.value)}</span>}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
