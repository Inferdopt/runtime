import { defineComponent } from "../contract";
import { Checkbox } from "./Checkbox";

export const checkbox = defineComponent({
  id: "checkbox",
  name: "Checkbox",
  title: "Häkchen",
  fits: "eine Ja-oder-Nein-Frage in einem Formular beantwortet wird",
  group: "Eingabe",
  stage: "draft",
  source: "neu, Tinte für Gewähltes nach dem Skill inferdopt-design („Who gets which colour“)",
  component: Checkbox,
  example: { label: "Kunde per Mail informieren", checked: true, onChange: () => {} },
});
