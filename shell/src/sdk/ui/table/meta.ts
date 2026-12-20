import { defineComponent } from "../contract";
import { DataTable } from "./DataTable";
import { COLUMNS, orders, RIGHTS } from "./example";

export const table = defineComponent({
  id: "table",
  name: "DataTable",
  title: "Tabelle",
  fits: "Einträge mit vielen Feldern wie in Excel gelesen, sortiert, gefiltert, geändert, eingefügt und angelegt werden",
  notFor: "die Einträge einer Entität: dafür List, sie hält die Rechte und öffnet den Eintrag",
  needs: [
    "Eine Tabelle mit Spalten, die erst im Code gerechnet werden",
    "Zeilen, die die Seite selbst aus mehreren Entitäten zusammenrechnet",
    "Eine eigene Tabelle mit einer berechneten Summe je Zeile",
  ],
  use:
    'Rows that are records: onOpen={(id) => openRecord("vorgang", id)} (const { openRecord } = useNavigate()) opens one as a list does. A cell in colour, by its row: tone={(row, key) => (key === "faellig" && String(row.faellig ?? "") < today ? "red" : undefined)}',
  group: "Ansichten",
  height: "fill",
  stage: "live",
  wide: true,
  source: "ui-tabelle 4079141 src/table (eigener Bau): Look nach der Shell-Liste auf proto/workshop-overhaul, Formeln aus shell lib/formula.ts",
  component: DataTable,
  // const { data } = useList("auftrag"); const write = useWrite("auftrag");
  // <DataTable rows={data?.items} onChange={(id, field, value) => write.update(id, { [field]: value })} … />
  example: {
    title: "Aufträge",
    info: "Alle Aufträge der Musterfirma, neueste zuerst.",
    noun: ["Auftrag", "Aufträge"],
    columns: COLUMNS,
    rows: orders(32),
    rights: RIGHTS.inhaberin,
    onChange: () => undefined,
    onCreate: () => undefined,
    onDelete: () => undefined,
    onOpen: () => undefined,
    // what a row offers now, as the app's actions name it (`useActions`)
    actions: (row) => (row.status === "beauftragt" ? [{ key: "erledigt", label: "Erledigt", run: () => undefined }] : []),
  },
});
