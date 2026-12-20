import { defineComponent } from "../contract";
import { Card } from "../Card";
import { Value } from "../value/Value";
import { Grid } from "./Grid";

export const grid = defineComponent({
  id: "grid",
  name: "Grid",
  title: "Raster",
  fits: "mehrere Karten oder Felder in gleich breiten Spalten nebeneinander stehen",
  group: "Layout",
  stage: "draft",
  wide: true,
  source: "neu, Kartenabstand und Höhenraster aus designlinie.md Abschnitte 8 und 9",
  component: Grid,
  example: {
    columns: 3,
    children: (
      <>
        <Card title="Offene Angebote">
          <Value value={38370} format="money" size="large" />
        </Card>
        <Card title="Umsatz Dezember">
          <Value value={21480} format="money" size="large" />
        </Card>
        <Card title="Einsätze heute">
          <Value value={6} format="count" size="large" />
        </Card>
      </>
    ),
  },
});
