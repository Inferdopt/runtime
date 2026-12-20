import { Avatar } from "../avatar/Avatar";
import { Badge } from "../badge/Badge";
import { Card } from "../Card";
import { defineComponent } from "../contract";
import { Field } from "../field/Field";
import { Grid } from "../grid/Grid";
import { Row } from "../row/Row";
import { Text } from "../text/Text";
import { Value } from "../value/Value";

export const card = defineComponent({
  id: "card",
  name: "Card",
  title: "Karte",
  fits: "etwas Eigenes aus Grundteilen gebaut wird, das keine Komponente schon zeigt",
  withheld: "sein Beispiel hält `Value`, das „@inferdopt/ui“ auch als Datentyp von api.ts exportiert: eine Seite zeichnet es nicht wie geschrieben",
  group: "Hülle",
  stage: "live",
  source: "feat/app-ui-kit `blocks/ChartCard.tsx`, designlinie.md Abschnitte 1 und 2",
  component: Card,
  // useRecord("auftrag", id).data
  example: {
    title: "Montage Fenster",
    statement: (
      <>
        <Text strong>Verhandlung</Text> · <Value value={11800} format="money" />
      </>
    ),
    info: "Ein Auftrag mit allem, was dazugehört.",
    action: <Badge text="Passt" tone="good" />,
    children: (
      <Grid columns={2} gap="md">
        <Field label="Kunde">
          <Text>Muster-Bäckerei</Text>
        </Field>
        <Field label="Abschluss geplant">
          <Value value="2027-01-21" format="date" />
        </Field>
        <Field label="Verantwortlich">
          <Row>
            <Avatar name="Jana Wolf" />
            <Text>Jana Wolf</Text>
          </Row>
        </Field>
        <Field label="Stunden">
          <Value value={14} format="count" />
        </Field>
      </Grid>
    ),
  },
});
