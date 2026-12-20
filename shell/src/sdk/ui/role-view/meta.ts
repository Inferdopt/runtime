import { defineComponent } from "../contract";
import { COLUMNS, orders, ROLES, SUGGESTED } from "../table/example";
import { RoleView } from "./RoleView";

export const roleView = defineComponent({
  id: "role-view",
  name: "RoleView",
  title: "Rollensicht",
  fits: "Rollen festgelegt werden und jede Rolle gleich sehen soll, wie die Tabelle für sie aussieht",
  group: "Ansichten",
  height: "fill",
  stage: "draft",
  wide: true,
  source: "RoleMatrix + DataTable nach inferdopt-role-prototype `rolesEditor()` (Matrix, darunter „So sieht … die Aufträge“)",
  component: RoleView,
  // const { data } = useList("auftrag"); const [rights, setRights] = useState(() => suggestRights(columns, roles));
  // <RoleView rows={data?.items} rights={rights} onRightsChange={(id, next) => setRights({ ...rights, [id]: next })} … />
  example: {
    title: "Aufträge",
    noun: ["Auftrag", "Aufträge"],
    roles: ROLES,
    columns: COLUMNS,
    rows: orders(12),
    rights: SUGGESTED,
    height: 560,
    onRightsChange: () => undefined,
    onChange: () => undefined,
  },
});
