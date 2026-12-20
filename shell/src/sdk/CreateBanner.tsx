import { Plus } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Real } from "../canvas/places";
import { copy } from "../copy";
import { CreateDialog } from "../record/CreateDialog";
import { ImportDialog } from "../record/ImportDialog";
import { cn } from "../ui/cn";
import { useSayCreating } from "./creating";
import { useList } from "./data";
import { placeOf, useHost } from "./host";
import { Button } from "./ui";
import { DropField, useFileDrop } from "./ui/import/DropField";
import { CARD, ICON, LINE, MARK, OVERLAY_TITLE, TITLE } from "./ui/style";

export type CreateBannerProps = {
  // the module's entity, or another's as `module.entity`
  entity: string;
  // two to four words, what the person does („Antrag stellen“, „Kunde hinzufügen“)
  title: string;
  // one sentence under it: what happens then („Deine Leitung sieht ihn sofort.“)
  line?: string;
  // the primary button. Default „Anlegen“
  label?: string;
  // up to three steps, shown while there are no records yet: what happens after („Genehmigen“, „Im Kalender“)
  steps?: { title: string; text: string }[];
  // the fields a file's rows are found again by; with it (or an import in the entity) a file can be dropped on it
  importKey?: string[];
};

const ACCEPT = ".csv,.xlsx,.xls,.pdf,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel";

// The way to a new record on a page: the page's one primary button, in a banner. While the person sees no records yet
// it stands large in place of the empty list (with the steps that follow), then as one row above the list. Where the
// entity takes a file (an export of another program), the banner is also where the file is dropped or chosen; the
// platform checks it before it takes anything over. Nothing for a person who may not add any.
export function CreateBanner(props: CreateBannerProps) {
  // counted where the page reads, not where the banner writes: among examples it stands as a row above them
  const total = useList(props.entity, { limit: 1 }).data?.total;
  return (
    <Real written>
      <Wired {...props} total={total} />
    </Real>
  );
}

function Wired({ entity, title, line, label = "Anlegen", steps, importKey, total }: CreateBannerProps & { total: number | undefined }) {
  const host = useHost();
  const [module, name] = placeOf(host.module, entity);
  const found = host.meta.modules[module]?.entities[name];
  const may = Boolean(found?.can.create);
  const size = total === undefined ? null : total === 0 ? "hero" : "row";
  // while it loads the tables already leave out their own „anlegen“
  useSayCreating(`${module}.${name}`, may ? (size ?? "row") : null);
  const [creating, setCreating] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  if (!may || !found || !size) return null;
  const takesFile = Boolean(found.import) || Boolean(importKey?.length);
  return (
    <>
      <BannerFace size={size} title={title} line={line} label={label} steps={steps} into={found.label.many} onCreate={() => setCreating(true)} onFile={takesFile ? setFile : undefined} />
      {creating && (
        <CreateDialog
          module={module}
          entityName={name}
          onClose={() => setCreating(false)}
          onCreated={(record) => {
            setCreating(false);
            host.open(entity, record.id);
            host.changed();
          }}
        />
      )}
      {file && (
        <ImportDialog module={module} entityName={name} entity={found} file={file} {...(importKey?.length ? { importKey } : {})} onClose={() => setFile(null)} onChanged={() => host.changed()} />
      )}
    </>
  );
}

type FaceProps = {
  size: "hero" | "row";
  title: string;
  line?: string;
  label: string;
  steps?: { title: string; text: string }[];
  onCreate: () => void;
  onFile?: (file: File) => void;
  // the records a file's rows become („Anträge“), for where it lands
  into?: string;
  // a file is held over it (the gallery shows it so)
  over?: boolean;
};

// The banner as drawn, without its records (the gallery draws its sizes and the moment a file is held over it). While a
// file is held over it, it turns into the upload field the import and the platform's Unterlagen have (DropField), as
// tall as it stood, so nothing moves under the pointer.
export function BannerFace({ size, title, line, label, steps, onCreate, onFile, into, over: shownOver = false }: FaceProps) {
  const drop = useFileDrop(onFile);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLElement>(null);
  const [height, setHeight] = useState<number>();
  const hero = size === "hero";
  // the height it has when a file first comes over it
  const measure = () => !drop.dragging && setHeight(box.current?.offsetHeight);
  if (onFile && (drop.dragging || shownOver))
    return (
      <section aria-label={title} data-create-banner={size} {...drop.handlers} className="flex flex-col" style={{ height: drop.dragging ? height : undefined }}>
        <DropField accept={ACCEPT} formats={["excel", "csv", "pdf"]} label="Datei auswählen" lead={into ? copy.exchange.landsIn(into) : undefined} line={!hero} over className="rounded-card" />
      </section>
    );
  const choose = onFile && <Button label="Datei auswählen" icon="paperclip" onClick={() => input.current?.click()} />;
  const create = <Button label={label} icon="plus" variant="primary" onClick={onCreate} />;
  // the part's card (style.ts CARD)
  const frame = cn(CARD, "h-auto");
  const drops = { ...drop.handlers, ...(onFile ? { onDragEnter: measure } : {}) };
  const picker = onFile && (
    <input
      ref={input}
      type="file"
      accept={ACCEPT}
      hidden
      aria-label="Datei auswählen"
      onChange={(event) => {
        const chosen = event.target.files?.[0];
        event.target.value = "";
        if (chosen) onFile(chosen);
      }}
    />
  );
  if (!hero)
    return (
      <section ref={box} aria-label={title} data-create-banner="row" {...drops} className={cn(frame, "flex-row items-center gap-3 narrow:flex-wrap")}>
        <Round Icon={Plus} small />
        <div className="min-w-0 flex-1">
          <h2 className={cn(TITLE, "truncate")}>{title}</h2>
          {line && <p className={cn(LINE, "truncate")}>{line}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2 narrow:w-full narrow:[&>*]:flex-1">
          {choose}
          {create}
        </div>
        {picker}
      </section>
    );
  return (
    <section ref={box} aria-label={title} data-create-banner="hero" {...drops} className={cn(frame, "items-center gap-4 py-10 text-center narrow:py-7")}>
      <Round Icon={Plus} />
      <div className="flex max-w-xl flex-col gap-1">
        <h2 className={OVERLAY_TITLE}>{title}</h2>
        {line && <p className="text-body text-(--ui-muted)">{line}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
        {create}
        {onFile && (
          <>
            <span className="text-small text-(--ui-muted)">oder Datei hierher ziehen</span>
            {choose}
          </>
        )}
      </div>
      {steps && steps.length > 0 && <Steps steps={steps.slice(0, 3)} />}
      {picker}
    </section>
  );
}

function Round({ Icon, small = false }: { Icon: typeof Plus; small?: boolean }) {
  return (
    <span aria-hidden className={cn(MARK, !small && "size-12")}>
      <Icon className={ICON.large} strokeWidth={1.75} />
    </span>
  );
}

const COLUMNS: Record<number, string> = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3" };

function Steps({ steps }: { steps: { title: string; text: string }[] }): ReactNode {
  return (
    <ol className={cn("mt-4 grid w-full max-w-3xl gap-6 text-left narrow:grid-cols-1 narrow:gap-3", COLUMNS[steps.length])}>
      {steps.map((step, index) => (
        <li key={step.title} className="flex gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full border border-(--ui-line-strong) text-meta font-semibold text-(--ui-text)">{index + 1}</span>
          <span className="flex min-w-0 flex-col">
            <span className="font-medium text-(--ui-ink)">{step.title}</span>
            <span className="text-small text-(--ui-muted)">{step.text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
