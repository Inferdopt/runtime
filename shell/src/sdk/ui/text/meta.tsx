import { defineComponent } from "../contract";
import { Value } from "../value/Value";
import { Text } from "./Text";

export const text = defineComponent({
  id: "text",
  name: "Text",
  title: "Text",
  fits: "ein Satz, eine Zeile in einer Liste oder die leise Zeile unter einem Titel gezeigt wird",
  withheld: "sein Beispiel hält `Value`, das „@inferdopt/ui“ auch als Datentyp von api.ts exportiert: eine Seite zeichnet es nicht wie geschrieben",
  group: "Text",
  stage: "draft",
  source: "style.ts `TEXT`, `STRONG`, designlinie.md Abschnitt 3",
  component: Text,
  example: {
    tone: "quiet",
    children: (
      <>
        Dez 2026: <Value value={29600} format="money" />
      </>
    ),
  },
});
