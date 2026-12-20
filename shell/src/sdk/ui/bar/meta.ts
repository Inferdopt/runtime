import { defineComponent } from "../contract";
import { BarChart } from "./BarChart";

export const bar = defineComponent({
  id: "bar",
  name: "BarChart",
  title: "Balken",
  aliases: ["ColumnChart"],
  fits: "eine Zahl je Monat, Woche oder Gruppe verglichen wird und der aktuelle Wert zählt",
  notFor: "Anteile eines Ganzen: dafür Donut",
  needs: [
    "Umsatz je Monat vergleichen",
    "Wie viele Rechnungen in jedem Monat fällig werden",
    "Kosten je Lieferant als Balken",
    "Anzahl je Woche, die laufende zählt",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "module-platform shell, screens/DashboardParts.tsx `Columns`",
  component: BarChart,
  // useAggregate("auftrag", { metrics: [{ op: "sum", field: "betrag" }], group_by: "datum", period: "month" })
  example: {
    title: "Umsatz je Monat",
    x: "group",
    y: "sum_betrag",
    format: "money",
    info: "Summe der Rechnungsbeträge je Monat, netto. Der Dezember läuft noch.",
    rows: [
      { group: "2026-06-01", sum_betrag: 38400 },
      { group: "2026-07-01", sum_betrag: 41900 },
      { group: "2026-08-01", sum_betrag: 36200 },
      { group: "2026-09-01", sum_betrag: 44800 },
      { group: "2026-10-01", sum_betrag: 47300 },
      { group: "2026-11-01", sum_betrag: 43100 },
      { group: "2026-12-01", sum_betrag: 29600 },
    ],
  },
});
