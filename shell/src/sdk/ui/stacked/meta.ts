import { defineComponent } from "../contract";
import { StackedChart } from "./StackedChart";

const WEEKS = ["2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"];
const CHANNELS: [string, number[]][] = [
  ["Telefon", [9, 11, 8, 12, 10, 13, 11, 7]],
  ["E-Mail", [7, 6, 9, 8, 10, 9, 12, 6]],
  ["Website", [4, 5, 5, 6, 4, 7, 6, 5]],
  ["Messe", [0, 0, 3, 1, 0, 0, 0, 0]],
  ["Empfehlung", [1, 2, 1, 1, 2, 1, 2, 1]],
];

export const stacked = defineComponent({
  id: "stacked",
  name: "StackedChart",
  title: "Gestapelt",
  fits: "eine Summe je Woche oder Monat aus wenigen Teilen besteht und zählt, woher sie kommt",
  group: "Diagramme",
  height: 5,
  stage: "draft",
  source: "module-platform feat/app-ui-kit, shell/components/core/stacked/Stacked.tsx (über StartCharts.tsx `SplitColumns`)",
  component: StackedChart,
  // useList("anfrage", { where: { eingang: { gte: "2026-10-19" } }, limit: 500 }).data?.items, one row per inquiry
  example: {
    title: "Anfragen nach Weg",
    x: "eingang",
    split: "kanal",
    period: "week",
    info: "Neue Anfragen je Kalenderwoche, nach dem Weg, auf dem sie kamen. Die drei häufigsten Wege einzeln, der Rest als Sonstige.",
    rows: CHANNELS.flatMap(([kanal, counts]) => counts.flatMap((count, index) => Array.from({ length: count }, () => ({ eingang: WEEKS[index]!, kanal })))),
  },
});
