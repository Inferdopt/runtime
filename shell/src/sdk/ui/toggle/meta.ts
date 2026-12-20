import { defineComponent } from "../contract";
import { Toggle } from "./Toggle";

export const toggle = defineComponent({
  id: "toggle",
  name: "Toggle",
  title: "Schalter",
  fits: "etwas an- oder ausgeschaltet wird, etwa ob ein neuer Auftrag gleich weitergegeben wird",
  group: "Eingabe",
  stage: "draft",
  source: "designlinie formparts, Auftragsmaske; Schalter aus shell ui/controls.tsx `Switch`",
  component: Toggle,
  // const [handOver, setHandOver] = useState(true)
  example: { label: "Gleich an Jonas übergeben", checked: true, onChange: () => {} },
});
