import { defineComponent } from "../contract";
import { ScatterPlot } from "./ScatterPlot";

// the Musterfirma's finished orders: amount, days from order to invoice, service
const ORDERS: [number, number, string][] = [
  [820, 4, "Wartung"], [1150, 6, "Wartung"], [960, 5, "Wartung"], [1380, 7, "Wartung"], [740, 3, "Wartung"], [1240, 9, "Wartung"],
  [3200, 12, "Montage"], [4100, 15, "Montage"], [2850, 10, "Montage"], [5200, 18, "Montage"], [3650, 14, "Montage"], [8900, 21, "Montage"],
  [1800, 8, "Beratung"], [2200, 11, "Beratung"], [1500, 6, "Beratung"], [2600, 34, "Beratung"],
  [600, 2, "Schulung"], [900, 3, "Schulung"], [450, 5, "Ersatzteile"], [380, 2, "Ersatzteile"],
];

export const scatter = defineComponent({
  id: "scatter",
  name: "ScatterPlot",
  title: "Streuung",
  fits: "zwei Zahlen je Eintrag zusammenhängen könnten und Ausreißer auffallen sollen, etwa Auftragswert und Dauer",
  group: "Diagramme",
  height: 5,
  stage: "draft",
  source: "module-platform feat/app-ui-kit, shell/components/core/scatter/Scatter.tsx",
  component: ScatterPlot,
  // useList("auftrag", { where: { status: "abgerechnet" }, limit: 500 }).data?.items
  example: {
    title: "Wert und Dauer",
    x: "dauer",
    y: "betrag",
    xLabel: "Tage",
    yLabel: "Betrag",
    xFormat: "count",
    yFormat: "money",
    group: "leistung",
    label: "nummer",
    info: "Jeder Punkt ein abgerechneter Auftrag: nach rechts die Tage vom Auftrag bis zur Rechnung, nach oben der Betrag netto. Die Farbe ist die Leistung.",
    rows: ORDERS.map(([betrag, dauer, leistung], index) => ({ nummer: `A-2026-${101 + index}`, betrag, dauer, leistung })),
  },
});
