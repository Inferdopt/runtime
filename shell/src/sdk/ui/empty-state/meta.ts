import { defineComponent } from "../contract";
import { EmptyState } from "./EmptyState";

export const emptyState = defineComponent({
  id: "empty-state",
  name: "EmptyState",
  title: "Leerzustand",
  fits: "eine Liste oder ein Bild noch nichts zu zeigen hat",
  group: "Rückmeldung",
  stage: "draft",
  source: "designlinie.md Abschnitte 7 und 13 „Leerzustand“",
  component: EmptyState,
  // useList("auftrag").data?.items.length === 0
  example: { text: "Noch keine Aufträge." },
});
