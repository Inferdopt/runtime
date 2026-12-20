import { defineComponent } from "../contract";
import { Confirm } from "./Confirm";

export const confirm = defineComponent({
  id: "confirm",
  name: "Confirm",
  title: "Bestätigung",
  fits: "vor etwas gefragt werden muss, das sich nicht zurückholen lässt, etwa eine Mail an Kunden",
  group: "Rückmeldung",
  stage: "draft",
  source: "shell ui/Dialog.tsx `Dialog`, Look aus designlinie.md Abschnitt 13 „Bestätigung“",
  component: Confirm,
  // const write = useWrite("rundschreiben"); onConfirm={() => write.run(id, "senden")}
  example: {
    trigger: "Senden",
    icon: "send",
    title: "Mail an 12 Kunden senden?",
    text: "Die Mail geht sofort raus und lässt sich nicht zurückholen.",
    onConfirm: () => {},
  },
});
