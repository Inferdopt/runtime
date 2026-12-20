import { defineComponent } from "../contract";
import { Badge, type BadgeProps } from "./Badge";

export const badge = defineComponent<BadgeProps>({
  id: "badge",
  name: "Badge",
  title: "Marke",
  fits: "neben einem Titel ein Zustand, eine Veränderung oder eine Bewertung in einem Wort stehen soll",
  needs: [
    "Neben dem Titel steht in einem Wort, ob etwas gut oder schlecht läuft",
    "Ein kleines Etikett zeigt den Zustand",
    "Die Veränderung zum Vormonat steht als Marke neben der Zahl",
  ],
  group: "Anzeige",
  stage: "live",
  source: "designlinie.md Abschnitt 13 „Marke/Badge“; ältere Form ui/StatusMark.tsx `Mark`",
  component: Badge,
  example: { text: "Knapp", tone: "warn" },
});
