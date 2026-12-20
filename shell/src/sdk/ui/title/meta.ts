import { defineComponent } from "../contract";
import { Title } from "./Title";

export const title = defineComponent({
  id: "title",
  name: "Title",
  title: "Titel",
  fits: "eine Karte oder ein eigener Teil eine Überschrift aus wenigen Wörtern braucht",
  group: "Text",
  stage: "draft",
  source: "style.ts `TITLE`, designlinie.md Abschnitt 3",
  component: Title,
  example: { children: "Offene Angebote" },
});
