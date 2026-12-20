import { Button } from "../button/Button";
import { defineComponent } from "../contract";
import { StatusMark } from "../status-mark/StatusMark";
import { Text } from "../text/Text";
import { Section } from "./Section";

export const section = defineComponent({
  id: "section",
  name: "Section",
  title: "Abschnitt",
  fits: "eine Seite in Teile mit eigener Überschrift gegliedert wird, ohne Kasten drumherum",
  group: "Layout",
  stage: "draft",
  source: "shell ui/layout.tsx `SectionHead`, Titel wie die Karte",
  component: Section,
  example: {
    title: "Nächste Einsätze",
    info: "Einsätze der nächsten sieben Tage, nach Beginn sortiert.",
    action: <Button label="Alle" variant="quiet" />,
    children: (
      <>
        <Text>Montage Fenster · Muster-Bäckerei · Do 10.12.</Text>
        <StatusMark tone="good" text="Bestätigt" />
      </>
    ),
  },
});
