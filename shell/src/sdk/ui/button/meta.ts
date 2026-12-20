import { defineComponent } from "../contract";
import { Button, type ButtonProps } from "./Button";

export const button = defineComponent<ButtonProps>({
  id: "button",
  name: "Button",
  title: "Button",
  fits: "eine Person etwas auslösen soll; höchstens einer je Ansicht ist primär",
  needs: [
    "Ein Knopf löst eine Aktion aus",
    "Ein eigener Knopf, etwa Erinnerung senden",
    "Die Person klickt, um etwas zu starten",
  ],
  group: "Aktion",
  stage: "live",
  source: "shell ui/Button.tsx, Look aus designlinie.md Abschnitt 13",
  component: Button,
  // const write = useWrite("auftrag"); onClick={() => write.create({ … })}
  example: { label: "Auftrag anlegen", icon: "plus", variant: "primary" },
});
