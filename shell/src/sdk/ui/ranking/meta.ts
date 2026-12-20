import { defineComponent } from "../contract";
import { Ranking, type RankingChartProps } from "./Ranking";

export const ranking = defineComponent<RankingChartProps>({
  id: "ranking",
  name: "Ranking",
  title: "Rangliste",
  fits: "die größten Gruppen gesucht sind, etwa die besten Kunden oder die meistverkauften Leistungen",
  notFor: "einen Verlauf über die Zeit: dafür BarChart oder LineChart",
  needs: [
    "Die größten Kunden nach Umsatz",
    "Top Lieferanten nach Kosten",
    "Welche Leistungen am meisten verkauft werden",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "module-platform main, sdk/parts.tsx `Ranking`; Look von feat/app-ui-kit, screens/DashboardParts.tsx `Ranking`",
  component: Ranking,
  // useAggregate("rechnung", { metrics: [{ op: "sum", field: "betrag" }], group_by: "kunde" })
  example: {
    title: "Größte Kunden",
    label: "group",
    value: "sum_betrag",
    format: "money",
    info: "Rechnungsbeträge dieses Jahres je Kunde, netto.",
    rows: [
      { group: "k-104", title: "Musterkunde Nord", sum_betrag: 20720 },
      { group: "k-211", title: "Musterkunde Süd", sum_betrag: 18420 },
      { group: "k-087", title: "Musterkunde West", sum_betrag: 13770 },
      { group: "k-156", title: "Musterkunde Ost", sum_betrag: 10580 },
      { group: "k-032", title: "Musterkunde Mitte", sum_betrag: 9920 },
      { group: "k-199", title: "Musterkunde Hafen", sum_betrag: 6340 },
      { group: "k-061", title: "Musterkunde Tal", sum_betrag: 4110 },
    ],
  },
});
