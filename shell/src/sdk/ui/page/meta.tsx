import { Button } from "../button/Button";
import { defineComponent } from "../contract";
import { Card } from "../Card";
import { EmptyState } from "../empty-state/EmptyState";
import { Page } from "./Page";

export const page = defineComponent({
  id: "page",
  name: "Page",
  title: "Seite",
  fits: "eine App einen Bildschirm mit Titel und höchstens einem Hauptschritt braucht",
  group: "Layout",
  stage: "draft",
  wide: true,
  source: "neu, Kopf wie die Karten in designlinie.md Abschnitt 2",
  component: Page,
  example: {
    title: "Aufträge",
    info: "Alle Aufträge der Musterfirma, die noch nicht abgerechnet sind. Sie kommen jede Nacht aus der Buchhaltung.",
    action: <Button label="Auftrag anlegen" icon="plus" variant="primary" />,
    children: (
      <Card title="Offen">
        <EmptyState text="Noch keine Aufträge." />
      </Card>
    ),
  },
});
