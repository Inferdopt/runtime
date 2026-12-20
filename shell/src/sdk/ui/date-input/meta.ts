import { defineComponent } from "../contract";
import { DateInput } from "./DateInput";

export const dateInput = defineComponent({
  id: "date-input",
  name: "DateInput",
  title: "Datumseingabe",
  aliases: ["DatePicker"],
  fits: "ein Tag eingetippt oder aus dem Monat gewählt wird",
  needs: [
    "Ein Datum wird eingetippt oder im Monat gewählt",
    "Ein Datumsfeld in einem eigenen Formular",
    "Die Person wählt einen Tag aus",
  ],
  group: "Eingabe",
  stage: "live",
  source: "shell fields/DayInput.tsx `DateInput`",
  component: DateInput,
  // const [start, setStart] = useState(record?.beginn ?? null)
  example: { label: "Beginn", value: "2026-12-10", onChange: () => {} },
});
