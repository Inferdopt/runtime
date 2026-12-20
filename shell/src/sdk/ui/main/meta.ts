import { defineComponent } from "../contract";
import { MainChart } from "./MainChart";

export const main = defineComponent({
  id: "main",
  name: "MainChart",
  title: "Hauptdiagramm",
  fits: "eine Seite eine Zahl über die Zeit zuerst zeigen soll, mit Skala, über die ganze Breite",
  group: "Diagramme",
  height: 7,
  stage: "draft",
  wide: true,
  source: "module-platform feat/app-ui-kit, shell/src/screens/DashboardParts.tsx `MainChart`",
  component: MainChart,
  // useAggregate("rechnung", { metrics: [{ op: "sum", field: "betrag" }], group_by: "datum", period: "month" })
  example: {
    title: "Umsatz je Monat",
    y: "sum_betrag",
    format: "money",
    info: "Summe der Rechnungsbeträge je Monat, netto, aus den Rechnungen. Der Dezember läuft noch.",
    rows: [
      { group: "2026-01-01", sum_betrag: 31200 },
      { group: "2026-02-01", sum_betrag: 33800 },
      { group: "2026-03-01", sum_betrag: 39500 },
      { group: "2026-04-01", sum_betrag: 37100 },
      { group: "2026-05-01", sum_betrag: 42600 },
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
