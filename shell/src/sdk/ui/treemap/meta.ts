import { defineComponent } from "../contract";
import { Treemap, type TreemapChartProps } from "./Treemap";

export const treemap = defineComponent<TreemapChartProps>({
  id: "treemap",
  name: "Treemap",
  title: "Kacheln",
  fits: "viele Teile eines Ganzen nach Größe verglichen werden, auch in Gruppen wie Bereich und Leistung",
  needs: [
    "Viele Kategorien nach ihrer Größe vergleichen",
    "Kosten nach Bereich und Kostenstelle als Kacheln",
    "Anteile vieler Teile eines Ganzen",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "the platform's frontend, features/overview-charts.tsx `TreemapView` + `squarify`",
  component: Treemap,
  // useList("auftrag", { where: { jahr: 2026 } }).data?.items: each order with its service, its trade and its amount
  example: {
    title: "Umsatz nach Leistung",
    label: "leistung",
    value: "betrag",
    parent: "bereich",
    format: "money",
    info: "Auftragswerte dieses Jahres, netto, nach Bereich und Leistung.",
    rows: [
      { leistung: "Wärmepumpe", bereich: "Heizung", betrag: 96400 },
      { leistung: "Heizungswartung", bereich: "Heizung", betrag: 41800 },
      { leistung: "Thermostate", bereich: "Heizung", betrag: 12300 },
      { leistung: "Badsanierung", bereich: "Sanitär", betrag: 74600 },
      { leistung: "Rohrbruch", bereich: "Sanitär", betrag: 18900 },
      { leistung: "Armaturen", bereich: "Sanitär", betrag: 9700 },
      { leistung: "Lüftungsanlage", bereich: "Lüftung", betrag: 43500 },
      { leistung: "Filterwechsel", bereich: "Lüftung", betrag: 8200 },
      { leistung: "Notdienst", bereich: "Service", betrag: 21400 },
      { leistung: "Beratung vor Ort", bereich: "Service", betrag: 11600 },
    ],
  },
});
