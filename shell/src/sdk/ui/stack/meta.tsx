import { defineComponent } from "../contract";
import { Text } from "../text/Text";
import { Title } from "../title/Title";
import { Stack } from "./Stack";

export const stack = defineComponent({
  id: "stack",
  name: "Stack",
  title: "Stapel",
  fits: "Teile untereinander stehen sollen, mit einem Abstand aus der Skala",
  group: "Layout",
  stage: "draft",
  source: "neu, Abstände aus designlinie.md Abschnitt 8",
  component: Stack,
  example: {
    gap: "sm",
    children: (
      <>
        <Title>Nächster Einsatz</Title>
        <Text>Montage Fenster bei der Muster-Bäckerei, Do 10.12., 12–16 Uhr.</Text>
        <Text tone="quiet">Zwei Leute, Transporter 2</Text>
      </>
    ),
  },
});
