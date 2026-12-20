import { defineComponent } from "../contract";
import { Histogram } from "./Histogram";

// the net amounts of the Musterfirma's orders this year
const AMOUNTS = [380, 450, 520, 610, 640, 720, 780, 830, 870, 910, 940, 980, 1020, 1060, 1090, 1120, 1150, 1180, 1240, 1270, 1310, 1350, 1380, 1420, 1460, 1510, 1580, 1640, 1720, 1790, 1860, 1940, 2080, 2210, 2390, 2560, 2840, 3150, 3620, 4280];

export const histogram = defineComponent({
  id: "histogram",
  name: "Histogram",
  title: "Histogramm",
  fits: "zählt, wie sich Werte verteilen: welche Auftragsgrößen oder Dauern häufig sind und welche selten",
  needs: [
    "Welche Auftragsgrößen häufig sind",
    "Wie sich die Dauern verteilen",
    "Verteilung der Beträge, häufige und seltene",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "the platform's frontend, src/features/overview-charts.tsx `HistogramView` + `histogramOf`",
  component: Histogram,
  // useList("auftrag", { where: { datum: { gte: "2026-01-01" } }, limit: 500 }).data?.items
  example: {
    title: "Auftragswerte",
    value: "betrag",
    format: "money",
    info: "Wie viele Aufträge dieses Jahres in welche Betragsspanne fallen, netto.",
    rows: AMOUNTS.map((betrag, index) => ({ id: `A-2026-${String(index + 101)}`, betrag })),
  },
});
