import { defineComponent } from "../contract";
import { BigNumber } from "./BigNumber";

export const figure = defineComponent({
  id: "figure",
  name: "BigNumber",
  title: "Kennzahl",
  aliases: ["Kpi", "KpiCard", "KpiTile", "KpiGroup", "Metric", "Metrics", "Stat", "Stats", "FigureCard", "FigureTile"],
  fits: "eine einzige Zahl die Frage beantwortet, wie viel oder wie viele es gerade sind",
  notFor: "einen Verlauf oder Vergleich: dafür ein Diagramm",
  needs: [
    "Wie viele Anträge in den nächsten 30 Tagen fällig sind",
    "Die Summe der offenen Rechnungen als eine Zahl",
    "Wie viele Mitglieder es gerade gibt",
    "Eine Kennzahl oben auf der Seite",
  ],
  group: "Kennzahlen",
  height: 2,
  stage: "live",
  source: "the platform's frontend, src/features/overview-tiles.tsx `BigNumberView`",
  component: BigNumber,
  // useAggregate("auftrag", { metrics: [{ op: "sum", field: "betrag" }], where: { status: "offen" } })[0].sum_betrag
  example: {
    title: "Offener Auftragswert",
    value: 128450,
    format: "money",
    previous: 112300,
    info: "Alle Aufträge, die noch nicht abgerechnet sind: Summe der Beträge mit Status „offen“, netto, verglichen mit dem Stand am Ende des Vormonats.",
  },
});
