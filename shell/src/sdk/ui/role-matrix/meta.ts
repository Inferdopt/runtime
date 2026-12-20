import { defineComponent } from "../contract";
import { COLUMNS, ROLES, SUGGESTED } from "../table/example";
import { RoleMatrix } from "./RoleMatrix";

export const roleMatrix = defineComponent({
  id: "role-matrix",
  name: "RoleMatrix",
  title: "Rollen",
  fits: "mehrere Rollen mit Einträgen arbeiten und festgelegt wird, wer welches Feld ändert, liest oder nicht sieht",
  group: "Teile",
  stage: "draft",
  wide: true,
  source: "ui-tabelle 4079141 src/table/RoleMatrix.tsx, gedreht wie inferdopt-role-prototype `matrix()`: Rollen als Zeilen, Felder als Spalten",
  component: RoleMatrix,
  // const [rights, setRights] = useState(() => suggestRights(columns, roles));
  example: {
    title: "Wer darf was",
    roles: ROLES,
    columns: COLUMNS,
    rights: SUGGESTED,
    noun: "Aufträge",
    selected: "monteur",
    onSelect: () => undefined,
    onChange: () => undefined,
  },
});
