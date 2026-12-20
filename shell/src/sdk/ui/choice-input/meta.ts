import { defineComponent } from "../contract";
import { ChoiceInput, type ChoiceInputProps } from "./ChoiceInput";

export const choiceInput = defineComponent<ChoiceInputProps<string>>({
  id: "choice-input",
  name: "ChoiceInput",
  title: "Auswahl",
  fits: "in einem Formular eine von zwei bis vier Möglichkeiten gewählt wird und alle auf einen Blick stehen sollen",
  group: "Eingabe",
  stage: "draft",
  source: "designlinie formparts, Auftragsmaske „Leistung“",
  component: ChoiceInput,
  // const { data } = useRecord("auftrag", id); data?.leistung
  example: {
    label: "Leistung",
    value: "montage",
    onChange: () => {},
    options: [
      { value: "montage", label: "Montage" },
      { value: "wartung", label: "Wartung" },
      { value: "beratung", label: "Beratung" },
      { value: "lieferung", label: "Lieferung" },
    ],
  },
});
