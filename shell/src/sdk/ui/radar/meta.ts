import { defineComponent } from "../contract";
import { RadarChart } from "./RadarChart";

const CRITERIA = ["Pünktlichkeit", "Qualität", "Preis", "Sortiment", "Service", "Erreichbarkeit"];
const SCORES: Record<string, number[]> = {
  "Musterlieferant A": [92, 88, 64, 70, 81, 76],
  "Musterlieferant B": [71, 84, 86, 90, 62, 58],
};

export const radar = defineComponent({
  id: "radar",
  name: "RadarChart",
  title: "Radar",
  fits: "zwei Dinge über mehrere Merkmale verglichen werden, etwa Lieferanten nach Pünktlichkeit, Qualität und Preis",
  needs: [
    "Lieferanten nach Pünktlichkeit, Qualität und Preis vergleichen",
    "Eine Bewertung über mehrere Merkmale",
    "Zwei Angebote nach Kriterien nebeneinander",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "the platform's frontend, features/overview-charts.tsx `RadarView` + `radarOf`",
  component: RadarChart,
  // useList("bewertung", { where: { jahr: 2026 } }).data?.items: one score per supplier and criterion
  example: {
    title: "Lieferanten im Vergleich",
    axis: "kriterium",
    value: "punkte",
    group: "lieferant",
    info: "Punkte von 0 bis 100 aus den Bewertungen dieses Jahres. Kräftig der Lieferant mit den meisten Punkten, hell der zweite.",
    rows: Object.entries(SCORES).flatMap(([lieferant, scores]) => CRITERIA.map((kriterium, at) => ({ lieferant, kriterium, punkte: scores[at] ?? 0 }))),
  },
});
