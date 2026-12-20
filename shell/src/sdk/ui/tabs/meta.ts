import { defineComponent } from "../contract";
import { Tabs, type TabsProps } from "./Tabs";

export const tabs = defineComponent<TabsProps<string>>({
  id: "tabs",
  name: "Tabs",
  title: "Tabs",
  fits: "ein Eintrag mehrere Teile hat, die nicht gleichzeitig auf den Bildschirm passen",
  group: "Aktion",
  stage: "draft",
  source: "shell ui/layout.tsx `Tabs`, Look aus designlinie.md Abschnitt 13",
  component: Tabs,
  // const [part, setPart] = useState("overview")
  example: {
    label: "Auftrag",
    value: "overview",
    onChange: () => {},
    options: [
      { value: "overview", label: "Übersicht" },
      { value: "history", label: "Verlauf" },
      { value: "files", label: "Dateien", count: 3 },
    ],
  },
});
