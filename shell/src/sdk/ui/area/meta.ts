import { defineComponent } from "../contract";
import { AreaChart } from "./AreaChart";

const MONTHS = ["2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"];
const SERVICES: [string, number[]][] = [
  ["Wartung", [14200, 15100, 14800, 16300, 17000, 9800]],
  ["Montage", [11800, 12400, 13900, 12100, 14600, 7200]],
  ["Beratung", [5600, 6100, 5400, 7200, 6800, 4100]],
  ["Schulung", [1900, 2300, 1800, 2600, 2100, 900]],
  ["Ersatzteile", [1400, 1200, 1700, 1500, 1600, 800]],
];

export const area = defineComponent({
  id: "area",
  name: "AreaChart",
  title: "Fläche",
  fits: "der Verlauf einer Summe und ihre größten Anteile zugleich zählen, etwa Umsatz je Monat nach Leistung",
  needs: [
    "Umsatz je Monat nach seinen größten Anteilen",
    "Der Verlauf einer Summe und woraus sie besteht",
    "Eine Fläche über die Zeit, aufgeteilt nach Bereich",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "module-platform feat/app-ui-kit, shell/src/screens/StartCharts.tsx `SplitColumns` (areas)",
  component: AreaChart,
  // useList("rechnung", { where: { datum: { gte: "2026-07-01" } }, limit: 500 }).data?.items, one row per invoice
  example: {
    title: "Umsatz nach Leistung",
    x: "datum",
    split: "leistung",
    y: "betrag",
    format: "money",
    period: "month",
    info: "Rechnungsbeträge netto je Monat, nach Leistung. Die drei größten Leistungen einzeln, der Rest als Sonstige. Der Dezember läuft noch.",
    rows: SERVICES.flatMap(([leistung, amounts]) => amounts.map((betrag, index) => ({ datum: MONTHS[index]!.replace("-01", "-15"), leistung, betrag }))),
  },
});
