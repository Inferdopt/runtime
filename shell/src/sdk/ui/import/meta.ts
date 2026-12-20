import { defineComponent } from "../contract";
import { FileImport } from "./FileImport";

export const fileImport = defineComponent({
  id: "import",
  name: "FileImport",
  title: "Datei hochladen",
  fits: "echte Daten aus einem anderen Programm kommen, etwa ein Export aus dem ERP, der Buchhaltung oder Excel",
  group: "Eingabe",
  height: 4,
  stage: "draft",
  source: "neu, nach record/ImportDialog.tsx (Ablage und Spalten-Zuordnung der Plattform)",
  component: FileImport,
  // const [file, setFile] = useState<File>(); onFile={setFile}, then the platform's import with its column mapping
  example: {
    title: "ERP-Export",
    statement: "CSV oder Excel aus deinem ERP",
    info: "Die Spalten der Datei gehen in die Felder der Buchungen. Du siehst vorher, was übernommen wird.",
    label: "ERP-Export hochladen",
    onFile: () => undefined,
  },
});
