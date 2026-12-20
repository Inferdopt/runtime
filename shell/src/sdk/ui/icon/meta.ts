import { defineComponent } from "../contract";
import { Icon } from "./Icon";

export const icon = defineComponent({
  id: "icon",
  name: "Icon",
  title: "Symbol",
  fits: "ein Wort oder eine Zeile ein Symbol aus lucide als Hilfe zum Erkennen bekommt",
  group: "Anzeige",
  stage: "draft",
  source: "shell ui/NamedIcon.tsx, Strichstärke aus dem Skill inferdopt-design („Craft details“ 5)",
  component: Icon,
  example: { name: "truck" },
});
