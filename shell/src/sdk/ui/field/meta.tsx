import { defineComponent } from "../contract";
import { Value } from "../value/Value";
import { Field } from "./Field";

export const field = defineComponent({
  id: "field",
  name: "Field",
  title: "Feld",
  fits: "ein Wert mit seiner Bezeichnung steht oder ein eigenes Eingabeteil Bezeichnung und Fehler braucht",
  withheld: "sein Beispiel hält `Value`, das „@inferdopt/ui“ auch als Datentyp von api.ts exportiert: eine Seite zeichnet es nicht wie geschrieben",
  group: "Eingabe",
  stage: "draft",
  source: "sdk/parts.tsx `Labeled`, Look aus designlinie.md Abschnitt 12",
  component: Field,
  // useRecord("auftrag", id).data?.betrag
  example: { label: "Auftragswert", info: "Netto, ohne Anfahrt.", children: <Value value={11800} format="money" /> },
});
