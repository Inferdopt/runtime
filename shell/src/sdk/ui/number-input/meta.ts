import { defineComponent } from "../contract";
import { NumberInput } from "./NumberInput";

export const numberInput = defineComponent({
  id: "number-input",
  name: "NumberInput",
  title: "Zahleneingabe",
  aliases: ["MoneyInput", "DecimalInput"],
  fits: "eine Menge, ein Betrag oder ein Anteil eingetippt wird",
  needs: [
    "Eine Menge oder ein Betrag wird eingetippt",
    "Ein Zahlenfeld in einem eigenen Formular",
    "Die Person gibt eine Anzahl Stunden ein",
  ],
  group: "Eingabe",
  stage: "live",
  source: "lib/format.ts `parseNumber`, `editText`, `typedText`",
  component: NumberInput,
  // const [amount, setAmount] = useState(record?.betrag ?? null)
  example: { label: "Auftragswert", value: 11800, format: "money", onChange: () => {} },
});
