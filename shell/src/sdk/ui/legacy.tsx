import type { Field } from "../../api";
import { treemapOf, type Ranked } from "../../lib/charts";
import { formatValue } from "../../lib/format";
import * as Dashboard from "../../screens/DashboardParts";
import { cn } from "../../ui/cn";
import { toneColour } from "../../ui/tones";
import type { Part } from "../parts";

// The pictures' older shapes, from before the library (sdk/parts.tsx `Donut`, `Funnel`, `Heatmap`, `Ranking`,
// `Treemap`): a screen written for them still draws them as the start page does. The library's components take these
// props as a second variant of their own; new screens use `rows`.

type Unit = Field["type"];
type Older = { unit?: Unit; className?: string };
export type DonutParts = Older & { parts: Part[] };
export type FunnelParts = Older & { stages: Part[] };
export type HeatmapDays = Older & { days: { day: string; value: number }[] };
export type RankingParts = Older & { items: Part[]; limit?: number };
export type TreemapParts = Older & { parts: Part[] };

const formatOf = (unit: Unit) => (value: number) => formatValue({ type: unit }, value);
const rankedOf = (parts: Part[]): Ranked[] => parts.map((one, at) => ({ key: String(at), label: one.label, value: one.value, group: undefined, colour: one.tone && toneColour(one.tone) }));
const bySize = (parts: Part[]) => rankedOf(parts).sort((left, right) => Math.abs(right.value) - Math.abs(left.value));
const PICTURE = "flex min-h-0 flex-col";

export function DonutOfParts({ parts, unit = "int", className }: DonutParts) {
  return <div className={cn(PICTURE, "h-40", className)}><Dashboard.Donut groups={rankedOf(parts)} format={formatOf(unit)} /></div>;
}

export function FunnelOfParts({ stages, unit = "int", className }: FunnelParts) {
  return <div className={cn(PICTURE, "h-56", className)}><Dashboard.Funnel stages={rankedOf(stages)} format={formatOf(unit)} /></div>;
}

export function HeatmapOfDays({ days, unit = "int", className }: HeatmapDays) {
  return <div className={cn(PICTURE, "h-56", className)}><Dashboard.Heatmap days={new Map(days.map((one) => [one.day.slice(0, 10), one.value]))} format={formatOf(unit)} /></div>;
}

export function RankingOfParts({ items, limit = Dashboard.RANKING_BARS, unit = "int", className }: RankingParts) {
  return <div className={cn(PICTURE, "h-64", className)}><Dashboard.Ranking groups={bySize(items).slice(0, limit)} format={formatOf(unit)} /></div>;
}

export function TreemapOfParts({ parts, unit = "int", className }: TreemapParts) {
  const whole = parts.reduce((sum, one) => sum + Math.max(0, one.value), 0);
  return <div className={cn(PICTURE, "h-64", className)}><Dashboard.Treemap parts={treemapOf(bySize(parts), whole)} format={formatOf(unit)} /></div>;
}
