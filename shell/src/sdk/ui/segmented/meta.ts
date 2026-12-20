import { defineComponent } from "../contract";
import { Segmented, type SegmentedProps } from "./Segmented";

export const segmented = defineComponent<SegmentedProps<string>>({
  id: "segmented",
  name: "Segmented",
  title: "Umschalter",
  fits: "dieselben Daten auf zwei bis vier Arten gezeigt werden, etwa je Woche, Monat oder Jahr",
  group: "Aktion",
  stage: "draft",
  source: "designlinie.md Abschnitt 13 „Segment-Umschalter“",
  component: Segmented,
  // const [period, setPeriod] = useState("month")
  example: {
    label: "Zeitraum",
    value: "month",
    onChange: () => {},
    options: [
      { value: "week", label: "Woche" },
      { value: "month", label: "Monat" },
      { value: "year", label: "Jahr" },
    ],
  },
});
