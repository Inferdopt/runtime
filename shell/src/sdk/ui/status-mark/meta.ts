import { defineComponent } from "../contract";
import { StatusMark } from "./StatusMark";

export const statusMark = defineComponent({
  id: "status-mark",
  name: "StatusMark",
  title: "Status",
  fits: "in einer Liste oder einem Datensatz steht, wie weit etwas ist",
  group: "Anzeige",
  stage: "draft",
  source: "shell ui/StatusMark.tsx `Mark`, Status-Schema aus designlinie.md Abschnitt 11",
  component: StatusMark,
  // useRecord("angebot", id).data?.status als Wort
  example: { text: "Angenommen", tone: "good" },
});
