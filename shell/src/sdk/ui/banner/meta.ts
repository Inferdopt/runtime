import { defineComponent } from "../contract";
import { Banner } from "./Banner";

export const banner = defineComponent({
  id: "banner",
  name: "Banner",
  title: "Hinweis",
  fits: "ein Satz sagen soll, dass etwas geklappt hat, Aufmerksamkeit braucht oder wie es weitergeht",
  group: "Rückmeldung",
  height: 2,
  stage: "draft",
  source: "designlinie.md Abschnitt 13 „Hinweis/Banner“",
  component: Banner,
  example: { tone: "warning", lead: "Zwei Einsätze überschneiden sich", text: "am Do 10.12." },
});
