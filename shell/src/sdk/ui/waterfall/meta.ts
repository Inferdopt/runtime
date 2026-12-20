import { defineComponent } from "../contract";
import { WaterfallChart } from "./WaterfallChart";

export const waterfall = defineComponent({
  id: "waterfall",
  name: "WaterfallChart",
  title: "Wasserfall",
  fits: "sich eine Summe Schritt für Schritt aus Plus und Minus ergibt, etwa vom Umsatz zum Ergebnis",
  needs: [
    "Vom Umsatz zum Ergebnis in Schritten",
    "Was den Gewinn erhöht und was ihn senkt",
    "Eine Brücke aus Plus und Minus bis zur Summe",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "the platform's frontend, src/features/overview-charts.tsx `WaterfallView` + `waterfallOf`",
  component: WaterfallChart,
  // useAggregate("buchung", { metrics: [{ op: "sum", field: "betrag" }], group_by: "konto", where: { monat: "2026-11-01" } })
  example: {
    title: "Vom Umsatz zum Ergebnis",
    y: "sum_betrag",
    format: "money",
    info: "Buchungen im November 2026 nach Konto, netto: Umsatz als Plus, Kosten als Minus. Ergebnis ist, was übrig bleibt.",
    rows: [
      { group: "umsatz", title: "Umsatz", sum_betrag: 43100 },
      { group: "material", title: "Material", sum_betrag: -14800 },
      { group: "personal", title: "Personal", sum_betrag: -16200 },
      { group: "miete", title: "Miete", sum_betrag: -2400 },
      { group: "fahrzeuge", title: "Fahrzeuge", sum_betrag: -1900 },
      { group: "buero", title: "Büro", sum_betrag: -1300 },
    ],
  },
});
