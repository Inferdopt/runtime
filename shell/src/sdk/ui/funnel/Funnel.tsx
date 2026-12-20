import { useState } from "react";
import { cn } from "../../../ui/cn";
import { Card } from "../Card";
import { FunnelOfParts, type FunnelParts } from "../legacy";
import { EmptyPicture, PICTURE, valueOf } from "../plot/plot";
import { nameOf, rankedTone, shareOf } from "../ranked";
import { formatFigure, STRONG, VALUE, type Format, type Row } from "../style";

export type FunnelChartProps = {
  // one to four words („Von der Anfrage zum Auftrag“)
  title: string;
  // the stages in their order, one row each; while they are not there yet (`undefined`) the funnel is a ghost
  rows: Row[] | undefined;
  // the key that names each stage. Default: `group`
  label?: string;
  // the key of each stage's figure; a row without it counts once. Default: `count`
  value?: string;
  // the figures say how many stand at a stage now (a count per status), so a stage also counts everything after it.
  // Default: false, the figures already say how many reached each stage
  reached?: boolean;
  // how figures are written. Default: `count` for `count`, else `number`
  format?: Format;
  // what the (i) explains: what is counted, where it comes from
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

// The new shape (`rows`), or the SDK's older one (`stages`, sdk/parts.tsx before the library)
export type FunnelProps = FunnelChartProps | FunnelParts;

// a ghost's stages, as shares of the first
const GHOST = [1, 0.78, 0.5, 0.3];

type Stage = { key: string; label: string; value: number };

// Stages in their order and how many reached each, as centred bars narrowing down (ported from feat/app-ui-kit,
// screens/DashboardParts.tsx `Funnel`): the first stage strong, the later ones paler; the way from the first to the
// last in the statement, a stage's figure and its share of the one before at the pointer.
export function Funnel(props: FunnelProps) {
  return "stages" in props ? <FunnelOfParts {...props} /> : <FunnelChart {...props} />;
}

function FunnelChart({ title, rows, label = "group", value = "count", reached = false, format = value === "count" ? "count" : "number", info, ghost: asked = false }: FunnelChartProps) {
  const ghost = asked || !rows;
  const [pointed, setPointed] = useState<number | null>(null);
  const given: Stage[] = (ghost ? [] : (rows ?? [])).map((row, at) => ({ key: String(at), label: nameOf(row, label), value: Math.abs(valueOf(row, value)) }));
  const stages = reached ? given.map((stage, at) => ({ ...stage, value: given.slice(at).reduce((sum, one) => sum + one.value, 0) })) : given;
  const first = stages[0]?.value ?? 0;
  const last = stages.at(-1)?.value ?? 0;
  if (!ghost && first === 0)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const one = pointed === null ? null : stages[pointed];
  const before = pointed === null ? null : stages[pointed - 1];
  const statement = one ? (
    <>
      {`${one.label}: `}
      <span className={STRONG}>{formatFigure(format, one.value)}</span>
      {before ? ` · ${shareOf(one.value, before.value)} von davor` : ""}
    </>
  ) : (
    <>
      {`${formatFigure(format, first)} → `}
      <span className={STRONG}>{formatFigure(format, last)}</span>
      {` · ${shareOf(last, first)}`}
    </>
  );
  const bars = ghost ? GHOST.map((share, at) => ({ key: String(at), share, label: "", tone: "" })) : stages.map((stage, at) => ({ key: stage.key, share: stage.value / first, label: stage.label, tone: rankedTone(at, stages.length) }));
  return (
    <Card title={title} statement={statement} info={info} ghost={ghost}>
      <ol aria-label={stages.map((stage) => `${stage.label} ${formatFigure(format, stage.value)}`).join(", ")} className={cn(PICTURE, "grid auto-rows-min grid-cols-[minmax(0,min(9rem,30%))_1fr_auto] gap-x-4 gap-y-1.5 overflow-y-auto")} onPointerLeave={() => setPointed(null)}>
        {bars.map((bar, at) => (
          <li key={bar.key} onPointerEnter={() => !ghost && setPointed(at)} onPointerDown={() => !ghost && setPointed(at)} className="col-span-3 grid grid-cols-subgrid items-center">
            <span className={cn("truncate text-small transition-colors duration-200", pointed === at ? "text-(--ui-ink)" : "text-(--ui-text)")}>{ghost ? <span className="ui-ghost-text inline-block w-4/5">&nbsp;</span> : bar.label}</span>
            <span className="flex h-8 justify-center">
              <span className={cn("h-full rounded-[6px] transition-opacity duration-200", ghost && "ui-ghost", pointed !== null && pointed !== at && "opacity-60")} style={{ width: `${Math.max(2, bar.share * 100)}%`, background: ghost ? undefined : bar.tone }} />
            </span>
            <span className={cn(VALUE, "text-right")}>{ghost ? <span className="ui-ghost-text inline-block w-8">&nbsp;</span> : formatFigure(format, stages[at]?.value)}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
