import { defineComponent } from "../contract";
import { SankeyChart } from "./SankeyChart";

export const sankey = defineComponent({
  id: "sankey",
  name: "SankeyChart",
  title: "Sankey",
  fits: "gefragt ist, wie sich Einträge oder Beträge von einem Feld auf ein zweites und drittes verteilen",
  notFor: "die Anteile eines einzigen Felds: dafür Donut",
  needs: [
    "Wie Anfragen von ihrer Herkunft zu ihrem Ergebnis fließen",
    "Woher die Beträge kommen und wohin sie gehen",
    "Der Fluss von einem Feld über ein zweites zum dritten",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "module-platform feat/app-ui-kit, components/core/sankey/Sankey.tsx",
  component: SankeyChart,
  // useList("anfrage", { where: { jahr: 2026 } }).data?.items: each request with its source, its service, how it ended and its amount
  example: {
    title: "Woher Aufträge kommen",
    from: "quelle",
    to: "leistung",
    then: "stand",
    value: "betrag",
    format: "money",
    info: "Anfragen dieses Jahres mit ihrem Angebotswert, netto: woher sie kamen, welche Leistung, was daraus wurde.",
    rows: [
      { quelle: "Empfehlung", leistung: "Montage", stand: "Auftrag", betrag: 18400 },
      { quelle: "Empfehlung", leistung: "Montage", stand: "Auftrag", betrag: 9600 },
      { quelle: "Empfehlung", leistung: "Wartung", stand: "Auftrag", betrag: 4200 },
      { quelle: "Empfehlung", leistung: "Beratung", stand: "Offen", betrag: 2100 },
      { quelle: "Messe", leistung: "Montage", stand: "Verloren", betrag: 7800 },
      { quelle: "Messe", leistung: "Montage", stand: "Auftrag", betrag: 6300 },
      { quelle: "Messe", leistung: "Beratung", stand: "Auftrag", betrag: 1900 },
      { quelle: "Website", leistung: "Wartung", stand: "Auftrag", betrag: 5400 },
      { quelle: "Website", leistung: "Wartung", stand: "Offen", betrag: 3100 },
      { quelle: "Website", leistung: "Montage", stand: "Verloren", betrag: 8700 },
      { quelle: "Website", leistung: "Beratung", stand: "Verloren", betrag: 1600 },
      { quelle: "Website", leistung: "Montage", stand: "Offen", betrag: 4800 },
      { quelle: "Telefon", leistung: "Wartung", stand: "Auftrag", betrag: 2600 },
      { quelle: "Telefon", leistung: "Beratung", stand: "Auftrag", betrag: 1500 },
    ],
  },
});
