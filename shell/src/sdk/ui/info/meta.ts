import { defineComponent } from "../contract";
import { Info } from "./Info";

export const info = defineComponent({
  id: "info",
  name: "Info",
  title: "Erklärung",
  fits: "etwas erklärt werden muss, das nicht offen auf dem Bildschirm stehen soll",
  notFor: "Text, der offen auf der Seite steht",
  needs: [
    "Eine Erklärung, woher eine Zahl kommt, hinter dem (i)",
    "Hilfe zu einem Teil, die nicht offen dasteht",
    "Ein Hinweis erklärt, wie gerechnet wird",
  ],
  group: "Anzeige",
  stage: "live",
  source: "Card.tsx `Info`, designlinie.md Abschnitt 2",
  component: Info,
  example: { text: "Summe aller gesendeten Angebote ohne Antwort, netto." },
});
