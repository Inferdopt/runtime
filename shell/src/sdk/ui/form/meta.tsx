import { Banner } from "../banner/Banner";
import { ChoiceInput } from "../choice-input/ChoiceInput";
import { defineComponent } from "../contract";
import { DateInput } from "../date-input/DateInput";
import { Grid } from "../grid/Grid";
import { NumberInput } from "../number-input/NumberInput";
import { Select } from "../select/Select";
import { Text } from "../text/Text";
import { TextInput } from "../text-input/TextInput";
import { Toggle } from "../toggle/Toggle";
import { Form } from "./Form";

const nothing = () => {};

export const form = defineComponent({
  id: "form",
  name: "Form",
  title: "Formular",
  fits: "ein neuer Eintrag angelegt oder ein bestehender geändert wird",
  needs: [
    "Ein Formular mit mehreren Feldern wird ausgefüllt und abgeschickt",
    "Eine Eingabemaske mit Feldern und Absenden",
    "Felder eines Eintrags in einem eigenen Formular ändern",
  ],
  group: "Eingabe",
  height: 3,
  stage: "live",
  wide: true,
  source: "designlinie formparts, Auftragsmaske „Neuer Auftrag“ (Nachher)",
  component: Form,
  // const write = useWrite("auftrag"); onSubmit={() => write.create(draft)}
  example: {
    title: "Neuer Auftrag",
    info: "Pflicht sind Bezeichnung und Kunde. Alles andere geht auch später.",
    statement: (
      <>
        Landet in <Text strong>Aufträge</Text>, Phase Anfrage
      </>
    ),
    submitLabel: "Anlegen",
    onSubmit: nothing,
    onCancel: nothing,
    children: (
      <>
        <TextInput label="Bezeichnung" value="Montage Fenster" onChange={nothing} />
        <Select label="Kunde" value="baeckerei" onChange={nothing} options={[{ value: "baeckerei", label: "Muster-Bäckerei" }, { value: "praxis", label: "Praxis am Markt" }]} />
        <ChoiceInput label="Leistung" value="montage" onChange={nothing} options={[{ value: "montage", label: "Montage" }, { value: "wartung", label: "Wartung" }, { value: "beratung", label: "Beratung" }, { value: "lieferung", label: "Lieferung" }]} />
        <Grid columns={2} gap="sm">
          <NumberInput label="Betrag" value={11800} format="money" onChange={nothing} />
          <DateInput label="Abschluss" value="2027-01-21" onChange={nothing} />
        </Grid>
        <TextInput label="Notiz" value="" placeholder="Was sollte das Team wissen?" multiline onChange={nothing} />
        <Toggle label="Gleich an Jonas übergeben" checked onChange={nothing} />
        <Banner text="Der Kunde bekommt dadurch keine Mail." />
      </>
    ),
  },
});
