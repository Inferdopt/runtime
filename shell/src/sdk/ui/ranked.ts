import { colour, labelOf, textOf, type Row } from "./style";

// What the pictures of parts share (donut, funnel, ranking, treemap, sankey, radar): a part's name and its step of the
// one blue ramp by rank.

// A row's name: a group of `useAggregate` by its title („Wartung“), a reference by its title, any other value as it is.
export const nameOf = (row: Row, key: string) => (key === "group" ? labelOf(row.group, undefined, row.title) : textOf(row, key)) || "–";

// The largest part strong, the others in paler steps down by their rank; only one is ever strong.
const STEPS = [colour.pointed, colour.past, colour.faint];
export function rankedTone(rank: number, count: number): string {
  if (rank === 0) return colour.now;
  return STEPS[count <= 2 ? 0 : Math.min(STEPS.length - 1, Math.floor(((rank - 1) * STEPS.length) / (count - 1)))] ?? colour.faint;
}

// „38 %“ of a whole
export const shareOf = (part: number, whole: number) => `${Math.round(whole ? (part / whole) * 100 : 0)} %`;
