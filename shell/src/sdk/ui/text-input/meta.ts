import { defineComponent } from "../contract";
import { TextInput } from "./TextInput";

export const textInput = defineComponent({
  id: "text-input",
  name: "TextInput",
  title: "Texteingabe",
  fits: "ein Name, eine Notiz oder ein anderer Text eingetippt wird",
  needs: [
    "Ein Feld, in das ein Name oder eine Notiz getippt wird",
    "Freitext in einem eigenen Formular eingeben",
    "Ein Textfeld für eine Bemerkung",
  ],
  group: "Eingabe",
  stage: "live",
  source: "shell ui/controls.tsx `Input`, `Textarea`",
  component: TextInput,
  // const [name, setName] = useState(record?.name)
  example: { label: "Kunde", value: "Muster-Bäckerei", onChange: () => {}, placeholder: "Muster GmbH" },
});
