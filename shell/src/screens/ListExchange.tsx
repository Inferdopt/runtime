import { Download, FileUp } from "lucide-react";
import { useRef, useState } from "react";
import { downloads, messageOf, type Entity, type ListQuery } from "../api";
import { copy } from "../copy";
import { download } from "../files/links";
import { useModule, useOrg } from "../org";
import { ImportDialog } from "../record/ImportDialog";
import { Button } from "../ui/Button";
import { MENU_ROW, Popover } from "../ui/Popover";
import { useToast } from "../ui/Toast";
import { useNarrow } from "../ui/width";

// A list as a file (CSV or Excel, as the person sees it: their filters, sort and rights), the module's files in a
// declared layout for this list, and, where the entity takes it, an import from a file.
export function ListExchange({ module, entityName, entity, query, onImported }: { module: string; entityName: string; entity: Entity; query: ListQuery; onImported: () => void }) {
  const { api } = useOrg();
  const { exports = {} } = useModule(module);
  const toast = useToast();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  // narrow they stand in the bar beside the module's menu, as quiet icons like it
  const look = useNarrow() ? ({ variant: "ghost", size: "icon" } as const) : ({ variant: "secondary", size: "md" } as const);
  const layouts = Object.entries(exports).filter(([, layout]) => layout.entity === entityName && !layout.for);
  const filters = { screen: query.screen, q: query.q || undefined, where: query.where && Object.keys(query.where).length ? JSON.stringify(query.where) : undefined };
  const save = (path: string) => {
    setOpen(false);
    download(api, path).catch((error: unknown) => toast({ message: messageOf(error), tone: "danger" }));
  };
  const items: [string, string][] = [
    [copy.exchange.asExcel, downloads.list(module, entityName, "xlsx", { ...filters, sort: query.sort })],
    [copy.exchange.asCsv, downloads.list(module, entityName, "csv", { ...filters, sort: query.sort })],
    ...layouts.map(([name, layout]): [string, string] => [copy.exchange.layout(layout.label), downloads.layout(module, name, filters)]),
  ];
  return (
    <>
      {entity.import && entity.can.create && (
        <Button variant={look.variant} size={look.size} onClick={() => setImporting(true)} aria-label={copy.exchange.import}>
          <FileUp className="size-4" aria-hidden />
          <span className="narrow:hidden">{copy.exchange.import}</span>
        </Button>
      )}
      {entity.can.read && (
        <Button ref={anchor} variant={look.variant} size={look.size} onClick={() => setOpen(true)} aria-haspopup="menu" aria-expanded={open} aria-label={copy.exchange.export}>
          <Download className="size-4" aria-hidden />
          <span className="narrow:hidden">{copy.exchange.export}</span>
        </Button>
      )}
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} width={240} align="end" className="py-1">
          <div role="menu">
            {items.map(([label, path]) => (
              <button key={path} type="button" role="menuitem" className={MENU_ROW} onClick={() => save(path)}>
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>
        </Popover>
      )}
      {importing && (
        <ImportDialog
          module={module}
          entityName={entityName}
          entity={entity}
          onClose={() => setImporting(false)}
          onChanged={onImported}
        />
      )}
    </>
  );
}
