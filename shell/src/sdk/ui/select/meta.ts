import { defineComponent } from "../contract";
import { Select, type SelectProps } from "./Select";

export const select = defineComponent<SelectProps>({
  id: "select",
  name: "Select",
  title: "Auswahl",
  aliases: ["FilterSelect"],
  fits: "eins aus wenigen festen Möglichkeiten gewählt wird, etwa ein Status oder ein Filter",
  needs: [
    "Eine von wenigen festen Möglichkeiten wird gewählt",
    "Ein Auswahlfeld für den Status in einem eigenen Formular",
    "Die Person wählt aus einem Dropdown",
  ],
  group: "Eingabe",
  stage: "live",
  source: "sdk/parts.tsx `Select`, Look aus designlinie.md Abschnitt 12",
  component: Select,
  // useEntity("angebot").fields.status.options
  example: {
    label: "Status",
    value: "sent",
    onChange: () => {},
    options: [
      { value: "draft", label: "Entwurf" },
      { value: "sent", label: "Gesendet" },
      { value: "accepted", label: "Angenommen" },
      { value: "declined", label: "Abgelehnt" },
    ],
  },
});
