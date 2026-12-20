import { defineComponent } from "../contract";
import type { Row } from "../style";
import { Heatmap, type HeatmapChartProps } from "./Heatmap";

// How many orders came in per weekday (Mo–So) and hour (7 to 17 o'clock) over twelve weeks; drawn as one order each.
const COUNTS = [
  [0, 3, 6, 3, 6, 6, 6, 6, 0, 3, 2],
  [2, 3, 7, 3, 7, 16, 7, 6, 3, 3, 0],
  [0, 3, 4, 3, 7, 7, 6, 4, 7, 3, 3],
  [2, 3, 7, 3, 6, 16, 4, 3, 3, 6, 2],
  [3, 3, 16, 21, 21, 27, 21, 21, 7, 16, 3],
  [2, 3, 0, 2, 2, 0, 0, 3, 2, 0, 0],
  [2, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0],
];
// a day of the twelve weeks from Monday 14 Sep 2026 on
const dayOf = (week: number, weekday: number) => new Date(Date.UTC(2026, 8, 14 + week * 7 + weekday)).toISOString().slice(0, 10);
const two = (number: number) => String(number).padStart(2, "0");
const orders: Row[] = COUNTS.flatMap((hours, weekday) =>
  hours.flatMap((count, at) => Array.from({ length: count }, (_, one) => ({ nummer: `A-2026-${weekday}${two(at)}${two(one)}`, eingegangen_am: `${dayOf(one % 12, weekday)}T${two(7 + at)}:${two((one * 7) % 60)}:00` }))),
);

export const heatmap = defineComponent<HeatmapChartProps>({
  id: "heatmap",
  name: "Heatmap",
  title: "Heatmap",
  fits: "gefragt ist, wann etwas los ist, je Wochentag und Stunde oder je Zeile und Spalte",
  needs: [
    "Wann am meisten los ist, je Wochentag und Stunde",
    "Zu welchen Uhrzeiten Anrufe kommen",
    "Muster nach Stunde und Tag",
  ],
  group: "Diagramme",
  height: 6,
  stage: "live",
  source: "the platform's frontend, features/overview-charts.tsx `PunchCardView` + `punchCardOf`",
  component: Heatmap,
  // useList("auftrag", { where: { eingegangen_am: { since: "-12w" } } }).data?.items
  example: {
    title: "Wann Aufträge reinkommen",
    date: "eingegangen_am",
    info: "Aufträge der letzten zwölf Wochen nach Wochentag und Stunde ihres Eingangs. Je dunkler, desto mehr; am dunkelsten die Stunde mit den meisten.",
    rows: orders,
  },
});
