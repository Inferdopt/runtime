import { defineComponent } from "../contract";
import { Donut, type DonutChartProps } from "./Donut";

export const donut = defineComponent<DonutChartProps>({
  id: "donut",
  name: "Donut",
  title: "Ring",
  aliases: ["DonutChart", "PieChart", "Pie"],
  fits: "die Teile eines Ganzen verglichen werden und es höchstens fünf wichtige Teile gibt",
  notFor: "mehr als fünf Teile oder einen Verlauf über die Zeit",
  needs: [
    "Anteile der Aufträge nach Art",
    "Wie sich die Kosten auf wenige Kategorien verteilen",
    "Prozent je Status als Ring",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "module-platform feat/app-ui-kit, screens/DashboardParts.tsx `Donut`",
  component: Donut,
  // useAggregate("auftrag", { metrics: [{ op: "count" }], group_by: "leistung" })
  example: {
    title: "Aufträge nach Leistung",
    label: "group",
    value: "count",
    info: "Offene und erledigte Aufträge dieses Jahres, gezählt nach ihrer Leistung.",
    rows: [
      { group: "wartung", title: "Wartung", count: 38 },
      { group: "montage", title: "Montage", count: 21 },
      { group: "beratung", title: "Beratung", count: 17 },
      { group: "lieferung", title: "Lieferung", count: 9 },
      { group: "planung", title: "Planung", count: 4 },
      { group: "reparatur", title: "Reparatur", count: 3 },
    ],
  },
});
