import { defineComponent } from "../contract";
import { Avatar } from "./Avatar";

export const avatar = defineComponent({
  id: "avatar",
  name: "Avatar",
  title: "Person",
  fits: "neben dem Namen einer Person stehen soll, wer es ist",
  group: "Anzeige",
  stage: "draft",
  source: "shell ui/Avatar.tsx `initialsOf`, Look aus designlinie Datensatz (`.av`)",
  component: Avatar,
  // usePerson(record.verantwortlich).data?.name
  example: { name: "Jana Wolf" },
});
