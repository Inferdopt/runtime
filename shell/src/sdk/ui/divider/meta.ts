import { defineComponent } from "../contract";
import { Divider } from "./Divider";

export const divider = defineComponent({
  id: "divider",
  name: "Divider",
  title: "Trennlinie",
  fits: "zwei Teile einer Karte oder Seite ruhig voneinander getrennt werden",
  group: "Anzeige",
  stage: "draft",
  source: "Haarlinie aus designlinie.md Abschnitt 1",
  component: Divider,
  example: {},
});
