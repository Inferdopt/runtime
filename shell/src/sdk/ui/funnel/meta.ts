import { defineComponent } from "../contract";
import { Funnel, type FunnelChartProps } from "./Funnel";

export const funnel = defineComponent<FunnelChartProps>({
  id: "funnel",
  name: "Funnel",
  title: "Trichter",
  fits: "Stufen in fester Reihenfolge durchlaufen werden und zählt, wie viele bis wohin kommen",
  notFor: "Schritte ohne feste Reihenfolge: dafür Board",
  needs: [
    "Wie viele Anfragen zu Aufträgen werden",
    "Stufen vom Angebot bis zum Abschluss",
    "Die Abschlussquote über feste Stufen",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "module-platform feat/app-ui-kit, screens/DashboardParts.tsx `Funnel`",
  component: Funnel,
  // useAggregate("anfrage", { metrics: [{ op: "count" }], group_by: "status" }), in the order of the status's options
  example: {
    title: "Von der Anfrage zum Auftrag",
    label: "group",
    value: "count",
    reached: true,
    info: "Anfragen dieses Jahres nach ihrem Stand. Ein Auftrag zählt auch als Angebot und als Anfrage.",
    rows: [
      { group: "anfrage", title: "Anfrage", count: 31 },
      { group: "angebot", title: "Angebot", count: 22 },
      { group: "auftrag", title: "Auftrag", count: 9 },
      { group: "erledigt", title: "Erledigt", count: 14 },
    ],
  },
});
