import { useState } from "react";
import { messageOf, type Where } from "../api";
import { copy } from "../copy";
import { useToast } from "../ui/Toast";
import { placeOf, useHost } from "./host";
import { Button } from "./ui";

export type DownloadButtonProps = {
  // the module's entity, or another's as `module.entity`
  entity: string;
  // Default: `xlsx`
  format?: "csv" | "xlsx";
  // Default: „Herunterladen“
  label?: string;
  // which records, in the data API's form; the person's rights decide the rest
  where?: Where;
};

// The records of an entity as a file, as the person may see them (the runtime's export, `downloads.list`), read with
// their session and saved in the browser.
export function DownloadButton({ entity, format = "xlsx", label = copy.exchange.download, where }: DownloadButtonProps) {
  const { api, module } = useHost();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const [owner, name] = placeOf(module, entity);
      const { blob, name: file } = await api.exported(owner, name, format, { where: where && Object.keys(where).length ? JSON.stringify(where) : undefined });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast({ message: messageOf(error), tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  return <Button label={label} icon="download" busy={busy} onClick={() => void save()} />;
}
