import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { messageOf, type DataRecord, type Entity, type Field, type ImportLine, type ImportPreview, type Job } from "../api";
import { copy } from "../copy";
import { alignOf, FieldValue } from "../fields/FieldValue";
import { useOrg } from "../org";
import { DropField } from "../sdk/ui/import/DropField";
import { InfoTip } from "../sdk/ui/table/Popover";
import { Button } from "../ui/Button";
import { ErrorText, FIELD } from "../ui/controls";
import { cn } from "../ui/cn";
import { Dialog } from "../ui/Dialog";

const ACCEPT = ".csv,.xlsx,.pdf,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// the first rows of the file the check draws as the app will hold them; changed ones beyond them follow, up to more
const SHOWN_ROWS = 8;
const MORE_CHANGED = 8;
const ENDED = new Set<Job["status"]>(["done", "failed", "cancelled"]);
const POLL_MS = 1000;
const LINKS = new Set<Field["type"]>(["ref", "person", "file"]);
type Mapping = Record<string, string | null>;
// a field the file fills and the column it comes from
type Shown = { name: string; field: Field; index: number };

const mappingOf = (preview: ImportPreview): Mapping => Object.fromEntries(preview.columns.map((column) => [String(column.index), column.field]));

// A previewed row (or what a changed record held) as a record the app's own value view draws: a link by its words.
const recordOf = (line: number, values: Record<string, unknown> | undefined, shown: Shown[]): DataRecord => ({
  id: `line-${line}`,
  created_at: "",
  created_by: null,
  updated_at: "",
  updated_by: null,
  owner: null,
  _title: "",
  ...values,
  _refs: Object.fromEntries(shown.filter(({ field }) => LINKS.has(field.type)).map(({ name }) => [name, values?.[name] ? { entity: "", id: "", title: String(values[name]) } : null])),
});

// „Prüfen, dann übernehmen“: the person gives a file (CSV, Excel with any sheet, PDF, which the model reads), the
// platform checks every row as them (exchange/imports.py) and says at the top what would happen, „12 neu · 3 geändert
// · 2 mit Fehler“, under it the first rows as the app will hold them: a changed record with what it held, a PDF's value
// with where it stands, a refused row with its reason. The columns are matched by their headings and can be changed.
// One button writes; afterwards the whole import can be taken back. `file`: one the person picked already (a canvas
// place's), read at once; `importKey`: the fields rows are found again by, as the place names them.
export function ImportDialog({ module, entityName, entity, file, importKey, onChanged, onClose }: { module: string; entityName: string; entity: Entity; file?: File; importKey?: string[]; onChanged: (job: Job) => void; onClose: () => void }) {
  const { api } = useOrg();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [sheet, setSheet] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState<false | "reading" | "writing">(false);
  // the file being read, by its name
  const [reading, setReading] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [undone, setUndone] = useState<string | null>(null);
  const chosen = (asked = sheet) => ({ ...(asked ? { sheet: asked } : {}), ...(importKey?.length ? { key: importKey } : {}) });

  const run = async (kind: "reading" | "writing", work: () => Promise<void>) => {
    setBusy(kind);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const read = (given: File | undefined) =>
    given &&
    void run("reading", async () => {
      setReading(given.name);
      const stored = await api.upload(given, [], "me");
      const seen = await api.importPreview(module, entityName, stored.id, undefined, chosen(undefined));
      setPreview(seen);
      setSheet(seen.sheet ?? undefined);
      setMapping(mappingOf(seen));
      const taken = new Set(seen.columns.map((column) => column.field));
      setMapOpen(seen.columns.every((column) => !column.field) || seen.fields.some((field) => field.required && !taken.has(field.name)));
    });
  const taken = useRef(false);
  useEffect(() => {
    if (taken.current || !file) return;
    taken.current = true;
    read(file);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a file given is read once, when the dialog opens
  }, []);
  // long work: asked again until it ends
  useEffect(() => {
    if (!job || ENDED.has(job.status)) return;
    const timer = window.setTimeout(() => void api.job(job.id).then(setJob, () => undefined), POLL_MS);
    return () => window.clearTimeout(timer);
  }, [api, job]);
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (job?.status !== "done" || told.current === job.id) return;
    told.current = job.id;
    onChanged(job);
  }, [job, onChanged]);

  const again = (next: Mapping, asked = sheet) =>
    preview?.file.id &&
    void run("reading", async () => {
      const seen = await api.importPreview(module, entityName, preview.file.id!, asked === preview.sheet ? next : undefined, chosen(asked));
      setPreview(seen);
      setMapping(mappingOf(seen));
    });
  const remap = (column: string, field: string | null) => {
    const next = { ...mapping, [column]: field };
    for (const [other, taken] of Object.entries(next)) if (other !== column && field && taken === field) next[other] = null;
    setMapping(next);
    again(next);
  };
  const toSheet = (name: string) => {
    setSheet(name);
    again(mapping, name);
  };
  const start = () =>
    preview?.file.id &&
    void run("writing", async () => {
      setJob(await api.importStart(module, entityName, preview.file.id!, mapping, chosen()));
    });
  const undo = () =>
    job &&
    void run("writing", async () => {
      const back = await api.undoImport(job.id);
      setUndone(back.message);
      onChanged(job);
    });

  const counts = preview?.counts;
  const usable = counts ? counts.created + counts.updated : 0;
  const shown: Shown[] = (preview?.columns ?? []).flatMap((column) => {
    const name = mapping[String(column.index)];
    const field = name ? entity.fields[name] : undefined;
    return name && field ? [{ name, field, index: column.index }] : [];
  });
  const lines = [...(preview?.lines ?? [])].sort((a, b) => a.line - b.line);
  const first = lines.slice(0, SHOWN_ROWS);
  const drawn = [...first, ...lines.filter((line) => line.outcome === "updated" && !first.includes(line)).slice(0, MORE_CHANGED)];
  const laterErrors = lines.filter((line) => line.outcome === "refused" && !drawn.includes(line));
  const keyLabels = preview?.key.map((name) => preview.fields.find((field) => field.name === name)?.label ?? name).join(" und ");
  const notTaken = (preview?.columns ?? []).filter((column) => !mapping[String(column.index)]).map((column) => column.header || copy.exchange.column(column.index + 1));
  const ended = job && ENDED.has(job.status);
  const filled = new Set(Object.values(mapping));
  const missing = (preview?.fields ?? []).filter((field) => field.required && !filled.has(field.name)).map((field) => field.label);

  const footer = job ? (
    <>
      {job.status === "done" && !undone && job.result && (job.result as { undo?: boolean }).undo && (
        <Button variant="secondary" loading={busy === "writing"} onClick={undo}>
          {copy.exchange.undo}
        </Button>
      )}
      <Button variant="primary" disabled={!ended} loading={!ended} onClick={onClose}>
        {ended ? copy.exchange.finish : copy.exchange.writing}
      </Button>
    </>
  ) : (
    <>
      <Button variant="ghost" onClick={onClose} disabled={busy === "writing"}>
        {copy.record.cancel}
      </Button>
      {preview && (
        <Button variant="primary" loading={busy === "writing"} disabled={usable === 0 || busy !== false} onClick={start}>
          {copy.exchange.start(usable)}
        </Button>
      )}
    </>
  );

  return (
    <Dialog wide widest={shown.length > 5} title={copy.exchange.importTitle(entity.label.many)} description={preview ? copy.exchange.found(preview.rows, preview.file.name ?? "") : copy.exchange.importIntro} onClose={onClose} footer={footer}>
      {preview ? (
        <input ref={input} type="file" accept={ACCEPT} hidden aria-label={copy.exchange.chooseFile} onChange={(event) => { read(event.target.files?.[0]); event.target.value = ""; }} />
      ) : (
        !job && (
          <DropField
            accept={ACCEPT}
            formats={["excel", "csv", "pdf"]}
            label={copy.exchange.chooseFile}
            lead={copy.exchange.landsIn(entity.label.many)}
            onFile={read}
            busy={busy && reading ? { name: reading, doing: copy.exchange.reading } : null}
            problem={problem}
          />
        )
      )}
      {job && (
        <section aria-live="polite" className="flex flex-col gap-2">
          <p className="text-body text-ink">{undone ?? (ended ? job.message : copy.exchange.running(job.progress.done ?? 0, job.progress.total))}</p>
        </section>
      )}
      {preview && counts && !job && (
        <div className="flex flex-col gap-5">
          <section aria-live="polite" className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="flex flex-wrap items-center gap-x-1.5 text-title text-ink" data-counts="">
              {(["created", "updated", "unchanged", "refused"] as const)
                .filter((outcome) => counts[outcome] > 0 || outcome === "created")
                .map((outcome, index) => (
                  <span key={outcome} className={cn("whitespace-nowrap", outcome === "refused" && "text-danger")}>
                    {index > 0 && <span className="px-1 text-ink-faint">·</span>}
                    <span className="font-semibold tabular-nums">{counts[outcome]}</span> {copy.exchange.outcome[outcome]}
                  </span>
                ))}
            </p>
            <InfoTip text={[keyLabels ? copy.exchange.keyHint(keyLabels) : copy.exchange.noKeyHint, preview.kind === "pdf" ? copy.exchange.pdfHint : null, preview.checked < preview.rows ? copy.exchange.checkedOnly(preview.checked) : null].filter(Boolean).join(" ")} />
            <span className="ml-auto flex items-center gap-3">
              {(preview.sheets?.length ?? 0) > 1 && (
                <select aria-label={copy.exchange.sheet} value={sheet ?? ""} disabled={busy !== false} onChange={(event) => toSheet(event.target.value)} className={cn(FIELD, "select-chevron h-8 w-auto appearance-none pr-8 text-small")}>
                  {preview.sheets!.map((name) => (
                    <option key={name} value={name}>
                      {copy.exchange.sheetNamed(name)}
                    </option>
                  ))}
                </select>
              )}
              <button type="button" className="text-small text-ink-muted underline-offset-2 hover:text-ink hover:underline" onClick={() => input.current?.click()} disabled={busy !== false}>
                {copy.exchange.otherFile}
              </button>
            </span>
          </section>
          {missing.length > 0 ? <ErrorText>{copy.exchange.missing(missing.join(", "))}</ErrorText> : usable === 0 && preview.checked === preview.rows && <ErrorText>{copy.exchange.nothing}</ErrorText>}
          {shown.length > 0 && drawn.length > 0 && (
            <section className="flex flex-col gap-2">
              <div className="overflow-x-auto rounded-inner border border-hairline">
                <table className="w-full text-body">
                  <thead>
                    <tr className="border-b border-hairline text-left text-small text-ink-muted">
                      <th scope="col" className="w-0 px-3 py-2 font-medium whitespace-nowrap">
                        {copy.exchange.lineHead}
                      </th>
                      {shown.map(({ name, field }) => (
                        <th key={name} scope="col" className={cn("px-3 py-2 font-medium whitespace-nowrap", alignOf(field))}>
                          {field.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {drawn.map((line) => (
                      <CheckedRow key={line.line} line={line} shown={shown} />
                    ))}
                  </tbody>
                </table>
              </div>
              {notTaken.length > 0 && <p className="text-small text-ink-muted">{copy.exchange.notTaken(notTaken.join(", "))}</p>}
            </section>
          )}
          {laterErrors.length > 0 && (
            <section className="flex flex-col gap-1">
              <h3 className="text-small font-semibold text-ink">{copy.exchange.refusedTitle}</h3>
              <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-inner bg-surface-sunken px-3 py-2 text-small text-ink-body">
                {laterErrors.map((line) => (
                  <li key={line.line}>
                    <span className="font-medium text-ink">{copy.exchange.line(line.line)}:</span> {line.reason}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="flex flex-col gap-2">
            <button type="button" aria-expanded={mapOpen} onClick={() => setMapOpen(!mapOpen)} className="flex items-center gap-1.5 self-start text-small font-medium text-ink-muted hover:text-ink">
              <ChevronDown className={cn("size-4 transition-transform", !mapOpen && "-rotate-90")} aria-hidden />
              {copy.exchange.columnsTitle}
            </button>
            {mapOpen && (
              <ul className="flex flex-col divide-y divide-hairline rounded-inner border border-hairline">
                {preview.columns.map((column) => (
                  <li key={column.index} className="grid grid-cols-[minmax(0,1fr)_13rem] items-center gap-2 px-3 py-2 narrow:grid-cols-1">
                    <div className="min-w-0">
                      <p className="truncate text-body font-medium text-ink">{column.header || copy.exchange.column(column.index + 1)}</p>
                      <p className="truncate text-small text-ink-muted">{column.samples.filter(Boolean).join(" · ") || "–"}</p>
                    </div>
                    <select aria-label={column.header || copy.exchange.column(column.index + 1)} value={mapping[String(column.index)] ?? ""} disabled={busy !== false} onChange={(event) => remap(String(column.index), event.target.value || null)} className={cn(FIELD, "select-chevron h-9 w-full appearance-none pr-8 touch:h-11")}>
                      <option value="">{copy.exchange.skip}</option>
                      {preview.fields.map((field) => (
                        <option key={field.name} value={field.name}>
                          {field.label}
                          {field.required ? " *" : ""}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      {problem && preview && <ErrorText>{problem}</ErrorText>}
    </Dialog>
  );
}

// One row of the check: its line and what happens to it, each value as the app will hold it; a changed value with what
// it held before, a PDF's value with where it stands, a refused row with its reason under it.
function CheckedRow({ line, shown }: { line: ImportLine; shown: Shown[] }) {
  const record = recordOf(line.line, line.values, shown);
  const before = line.before ? recordOf(line.line, line.before, shown) : null;
  const refused = line.outcome === "refused";
  return (
    <>
      <tr className={cn("border-b border-hairline last:border-b-0 align-top", refused && "border-b-0")} data-outcome={line.outcome}>
        <td className="px-3 py-2 whitespace-nowrap">
          <span className="block text-small text-ink-muted tabular-nums">{line.line}</span>
          <span className={cn("block text-small font-medium", refused ? "text-danger" : line.outcome === "updated" ? "text-ink" : "text-ink-muted")}>{copy.exchange.rowOutcome[line.outcome]}</span>
        </td>
        {shown.map(({ name, field, index }) => {
          const changed = before && name in (line.before ?? {});
          const spot = line.spots?.[name];
          // a refused row shows what the file says where it could not be read
          const raw = refused && (line.values?.[name] === undefined || line.values?.[name] === null) ? (line.cells[index] ?? "") : null;
          return (
            <td key={name} className={cn("px-3 py-2 whitespace-nowrap text-ink", alignOf(field), refused && line.field === name && "text-danger")}>
              {changed && before && (
                <span className="block text-small text-ink-muted line-through" data-before="">
                  <FieldValue field={field} name={name} record={before} />
                </span>
              )}
              {raw !== null ? raw || "–" : <FieldValue field={field} name={name} record={record} />}
              {spot && <span className="block text-small text-ink-faint">{copy.exchange.spot(spot.page, spot.line)}</span>}
            </td>
          );
        })}
      </tr>
      {refused && (
        <tr className="border-b border-hairline last:border-b-0">
          <td />
          <td colSpan={shown.length} className="px-3 pb-2 text-small text-danger">
            {line.reason}
          </td>
        </tr>
      )}
    </>
  );
}
