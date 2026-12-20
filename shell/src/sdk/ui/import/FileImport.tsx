import { useGhost } from "../basics";
import { Info } from "../info/Info";
import { DropField } from "./DropField";

export type FileImportProps = {
  // one to four words („ERP-Export“): the field's name
  title: string;
  // the grey line under „Datei hierher ziehen“: where the file comes from or lands („CSV oder Excel aus deinem ERP“).
  // Default: „CSV- oder Excel-Datei“
  statement?: string;
  // what happens with the file (its columns go into the fields, nothing is kept before it is confirmed): behind the (i)
  info?: string;
  // what choosing the file does, for a screen reader. Default: „Datei hochladen“
  label?: string;
  // gets the file chosen or dropped; the app reads it and brings its rows in. Without it nothing is offered: who may
  // not add records sees the field with its title and nothing to press
  onFile?: (file: File) => void;
  // its shape in grey, nothing pressable
  ghost?: boolean;
};

const ACCEPT = ".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Brings a file in: an export of another program (an ERP, a bank, a spreadsheet) dropped on the field or chosen by
// pressing it, the platform's Unterlagen upload as an app has it (DropField). The part only takes the file; matching
// its columns to the fields and the import are the app's.
export function FileImport({ title, statement = "CSV- oder Excel-Datei", info, label = "Datei hochladen", onFile, ghost: asked }: FileImportProps) {
  const ghost = useGhost(asked);
  return (
    <section aria-label={title} aria-busy={ghost || undefined} data-ghost={ghost || undefined} className="rise flex h-full min-w-0 flex-col">
      <DropField accept={ACCEPT} label={label} lead={statement} {...(onFile ? {} : { title })} ghost={ghost} className="rounded-card" corner={info ? <Info text={info} /> : undefined} {...(onFile ? { onFile } : {})} />
    </section>
  );
}
