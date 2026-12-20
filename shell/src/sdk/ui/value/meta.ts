import { defineComponent } from "../contract";
import { Value } from "./Value";

export const value = defineComponent({
  id: "value",
  name: "Value",
  title: "Wert",
  fits: "eine Zahl, ein Betrag oder ein Datum aus den Daten deutsch geschrieben gezeigt wird",
  withheld: "sein Beispiel hält `Value`, das „@inferdopt/ui“ auch als Datentyp von api.ts exportiert: eine Seite zeichnet es nicht wie geschrieben",
  group: "Text",
  stage: "draft",
  source: "style.ts `formatFigure`, lib/format.ts `formatDate`",
  component: Value,
  // useRecord("auftrag", id).data?.betrag
  example: { value: 11800, format: "money" },
});
