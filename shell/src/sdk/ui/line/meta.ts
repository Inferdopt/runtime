import { defineComponent } from "../contract";
import { LineChart } from "./LineChart";

export const line = defineComponent({
  id: "line",
  name: "LineChart",
  title: "Linie",
  aliases: ["Trend", "TrendChart"],
  fits: "sich eine Zahl über viele Wochen oder Monate entwickelt und der Verlauf mehr zählt als der einzelne Wert",
  notFor: "wenige Gruppen ohne Zeit: dafür BarChart",
  needs: [
    "Wie sich die Zahl der Anfragen über die Monate entwickelt",
    "Ein Trend über viele Wochen",
    "Der Verlauf eines Werts über das Jahr",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "module-platform feat/app-ui-kit, shell/src/screens/StartCharts.tsx `AreaLine`",
  component: LineChart,
  // useAggregate("anfrage", { metrics: [{ op: "count" }], group_by: "eingang", period: "week" })
  example: {
    title: "Anfragen je Woche",
    period: "week",
    info: "Neue Anfragen je Kalenderwoche, gezählt am Eingangstag. Die laufende Woche ist noch nicht vorbei.",
    rows: [
      { group: "2026-10-19", count: 14 },
      { group: "2026-10-26", count: 17 },
      { group: "2026-11-02", count: 15 },
      { group: "2026-11-09", count: 21 },
      { group: "2026-11-16", count: 19 },
      { group: "2026-11-23", count: 24 },
      { group: "2026-11-30", count: 22 },
      { group: "2026-12-07", count: 18 },
    ],
  },
});
