import { defineComponent } from "../contract";
import { Label } from "./Label";

export const label = defineComponent({
  id: "label",
  name: "Label",
  title: "Bezeichnung",
  fits: "über einem Wert oder einer Kennzahl stehen soll, was er ist",
  group: "Text",
  stage: "draft",
  source: "ui/Figures.tsx `FIGURE_LABEL`, designlinie.md Abschnitt 3",
  component: Label,
  example: { children: "Abschluss geplant" },
});
