import { Badge } from "../badge/Badge";
import { Button } from "../button/Button";
import { defineComponent } from "../contract";
import { Row } from "./Row";

export const row = defineComponent({
  id: "row",
  name: "Row",
  title: "Reihe",
  fits: "Teile nebeneinander stehen sollen und auf dem Telefon umbrechen dürfen",
  group: "Layout",
  stage: "draft",
  source: "neu, Abstände aus designlinie.md Abschnitt 8",
  component: Row,
  example: {
    justify: "between",
    children: (
      <>
        <Badge text="Entwurf" />
        <Button label="Exportieren" icon="download" />
      </>
    ),
  },
});
