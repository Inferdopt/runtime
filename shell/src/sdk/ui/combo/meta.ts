import { defineComponent } from "../contract";
import { ComboChart } from "./ComboChart";

export const combo = defineComponent({
  id: "combo",
  name: "ComboChart",
  title: "Kombi",
  fits: "je Monat zählt, was hereinkam, was hinausging und was danach da ist (Kontostand, Lager), oder zwei Zahlen zusammen",
  notFor: "eine einzige Reihe: dafür BarChart",
  needs: [
    "Kontostand je Monat mit Einnahmen und Ausgaben",
    "Lagerbestand mit Zugängen und Abgängen je Monat",
    "Cashflow: was hereinkam, was hinausging, was übrig ist",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "module-platform feat/app-ui-kit, shell/src/screens/StartCharts.tsx `Combo`; Verlauf je Monat aus plans/2026-12-10-workshop-agent/skizze",
  component: ComboChart,
  // Stand je Monat: useAggregate("buchung", { metrics: [{ op: "sum", field: "betrag" }], group_by: "datum", period: "month", where: { betrag: { gt: 0 } } }),
  // the same with { lt: 0 }, and { metrics: [{ op: "sum", field: "betrag", running: true }] } for the line on the same scale
  // Two figures: useAggregate("auftrag", { metrics: [{ op: "sum", field: "betrag" }, { op: "count" }], group_by: "datum", period: "month" }), lineScale "own"
  example: {
    title: "Verlauf je Monat",
    y: "sum_betrag_plus",
    y2: "sum_betrag_minus",
    line: "running_sum_betrag",
    yLabel: "Einnahmen",
    y2Label: "Ausgaben",
    lineLabel: "Kontostand",
    lineScale: "shared",
    format: "money",
    tones: "sign",
    info: "Säulen: Einnahmen und Ausgaben je Monat aus den Buchungen. Linie: der Kontostand am Monatsende, alle Buchungen bis dahin zusammen.",
    rows: [
      { group: "2026-07-01", sum_betrag_plus: 38400, sum_betrag_minus: -35200, running_sum_betrag: 27200 },
      { group: "2026-08-01", sum_betrag_plus: 41900, sum_betrag_minus: -44300, running_sum_betrag: 24800 },
      { group: "2026-09-01", sum_betrag_plus: 36200, sum_betrag_minus: -33900, running_sum_betrag: 27100 },
      { group: "2026-10-01", sum_betrag_plus: 44800, sum_betrag_minus: -38600, running_sum_betrag: 33300 },
      { group: "2026-11-01", sum_betrag_plus: 43100, sum_betrag_minus: -40200, running_sum_betrag: 36200 },
      { group: "2026-12-01", sum_betrag_plus: 29600, sum_betrag_minus: -36900, running_sum_betrag: 28900 },
    ],
  },
});
