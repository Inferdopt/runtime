import { Download, FileUp } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";
import { downloads, messageOf, type Field, type ModuleSettings, type Setting, type Value } from "../api";
import { copy } from "../copy";
import { toDraft } from "../fields/draft";
import { FormFields } from "../fields/FormFields";
import { useForm } from "../fields/useForm";
import { download } from "../files/links";
import { formatValue, isBlank } from "../lib/format";
import { SETTINGS } from "../lib/screens";
import { useLoad } from "../lib/useLoad";
import { useOrg, useTitle } from "../org";
import { PdfPages } from "../files/PdfPages";
import { Button, TEXT_LINK } from "../ui/Button";
import { cn } from "../ui/cn";
import { ErrorText, Textarea } from "../ui/controls";
import { LoadProblem, Notice, SkeletonRows, Tabs } from "../ui/layout";
import { Foot } from "../ui/Sheet";
import { useToast } from "../ui/Toast";
import { useNarrow } from "../ui/width";
import { ModuleBar } from "./ModuleBar";

// A setting as the form edits it: a field of its kind, with what holds when it is left empty under it (a long text
// is not written out twice).
function fieldOf(setting: Setting): Field {
  // a switch always says yes or no: there is no empty one that would fall back
  const blank = setting.type === "bool" || isBlank(setting.default ?? null);
  const fallback = blank ? null : setting.type === "longtext" ? copy.settings.defaultText : copy.settings.unchanged(formatValue({ type: setting.type, options: setting.options }, setting.default ?? null));
  return { type: setting.type, label: setting.label, options: setting.options, help: [setting.help, fallback].filter(Boolean).join(" ") || null };
}

// A document the module makes from a Word template: the template's setting, the texts it prints, what it is called
// (the template's label without „Vorlage“ and what stands in brackets: „Vorlage Rechnung (Word)“ is „Rechnung“).
type DocumentSpec = { template: Setting; name: string; texts: Setting[] };

export function documentsOf(settings: Setting[]): DocumentSpec[] {
  const byKey = new Map(settings.map((setting) => [setting.key, setting]));
  return settings
    .filter((setting) => setting.type === "file" && (setting.texts?.length || setting.print))
    .map((template) => ({
      template,
      name: template.label.replace(/\s*\(.*\)$/, "").replace(/^Vorlage\s+/, ""),
      texts: (template.texts ?? []).flatMap((key) => byKey.get(key) ?? []),
    }));
}

const OTHERS = "_others";
// the preview is made again this long after the typing stops; the example is the newest of so many records
const PREVIEW_AFTER_MS = 700;
const EXAMPLES = 50;

// A file setting, such as the Word template a module fills: what is in use can always be downloaded, changed in Word
// and uploaded again, and the module's own file taken back. Each of these is saved at once.
export function SettingFile({ module, setting, onSaved }: { module: string; setting: Setting; onSaved: (saved: ModuleSettings) => void }) {
  const { api } = useOrg();
  const toast = useToast();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"download" | "upload" | "bundled" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const bundled = typeof setting.default === "string" ? setting.default : null;
  const own = !isBlank(setting.value);
  const run = async (what: NonNullable<typeof busy>, work: () => Promise<void>) => {
    setBusy(what);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(null);
    }
  };
  const save = async (value: Value) => {
    onSaved(await api.saveSettings(module, { [setting.key]: value }));
    toast({ message: copy.settings.saved });
  };
  const state = own ? copy.settings.usesOwn(setting.file_name ?? "") : bundled ? copy.settings.usesBundled : copy.settings.noFile;
  return (
    <div data-field={setting.key} role="group" aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5">
      <p id={id} className="text-small font-medium text-ink">
        {setting.label}
      </p>
      <p className="text-body text-ink-body">{state}</p>
      <div className="flex flex-wrap items-center gap-2">
        {(own || bundled) && (
          <Button loading={busy === "download"} onClick={() => void run("download", () => download(api, downloads.setting(module, setting.key)))}>
            {busy !== "download" && <Download className="size-4" aria-hidden />}
            {copy.settings.download}
          </Button>
        )}
        <Button loading={busy === "upload"} onClick={() => input.current?.click()}>
          {busy !== "upload" && <FileUp className="size-4" aria-hidden />}
          {own ? copy.settings.uploadOther : copy.settings.upload}
        </Button>
        {own && bundled && (
          <Button variant="ghost" loading={busy === "bundled"} onClick={() => void run("bundled", () => save(null))}>
            {copy.settings.takeBundled}
          </Button>
        )}
        <input
          ref={input}
          type="file"
          hidden
          aria-label={setting.label}
          accept={bundled ? bundled.slice(bundled.lastIndexOf(".")) : undefined}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void run("upload", async () => save((await api.upload(file, [])).id));
          }}
        />
      </div>
      {problem ? <ErrorText>{problem}</ErrorText> : setting.help && <p className="text-small text-ink-muted">{setting.help}</p>}
    </div>
  );
}

function SettingsForm({ module, shown, onSaved }: { module: string; shown: ModuleSettings; onSaved: (saved: ModuleSettings) => void }) {
  const { api } = useOrg();
  const toast = useToast();
  const narrow = useNarrow();
  const fields = Object.fromEntries(shown.settings.map((setting) => [setting.key, fieldOf(setting)]));
  const names = shown.settings.map((setting) => setting.key);
  const form = useForm(fields, names, () => toDraft(fields, names, Object.fromEntries(shown.settings.map((setting) => [setting.key, setting.value]))));
  const save = () =>
    void form.submit(async (values) => {
      onSaved(await api.saveSettings(module, values));
      toast({ message: copy.settings.saved });
    });
  const button = (
    <Button variant="primary" loading={form.busy} onClick={save} className="narrow:flex-1">
      {copy.settings.save}
    </Button>
  );
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <FormFields module={module} fields={fields} names={names} draft={form.draft} errors={form.errors} columns={narrow ? 1 : 2} onChange={form.change} />
      {form.problem && <ErrorText>{form.problem}</ErrorText>}
      {narrow ? <Foot>{button}</Foot> : <div>{button}</div>}
    </form>
  );
}

// The file settings first, each saved at once, then the form of the others: saving a file keeps what is typed there.
function General({ module, shown, onSaved }: { module: string; shown: ModuleSettings; onSaved: (saved: ModuleSettings) => void }) {
  const files = shown.settings.filter((setting) => setting.type === "file");
  const typed = { ...shown, settings: shown.settings.filter((setting) => setting.type !== "file") };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto py-5">
      <div className="flex max-w-2xl flex-col gap-6">
        {files.map((setting) => (
          <SettingFile key={setting.key} module={module} setting={setting} onSaved={onSaved} />
        ))}
        {typed.settings.length > 0 && <SettingsForm key={JSON.stringify(typed)} module={module} shown={typed} onSaved={onSaved} />}
      </div>
    </div>
  );
}

// A module that makes documents shows each as a tab of its own, its texts beside what it looks like, and its other
// settings under the last tab; one without documents shows its settings as one form.
function Settings({ module, shown, onSaved }: { module: string; shown: ModuleSettings; onSaved: (saved: ModuleSettings) => void }) {
  const documents = documentsOf(shown.settings);
  const [tab, setTab] = useState(documents[0]?.template.key ?? OTHERS);
  const inDocuments = new Set(documents.flatMap((one) => [one.template.key, ...one.texts.map((text) => text.key)]));
  const others = { ...shown, settings: shown.settings.filter((setting) => !inDocuments.has(setting.key)) };
  if (documents.length === 0) return <General module={module} shown={shown} onSaved={onSaved} />;
  const document = documents.find((one) => one.template.key === tab);
  const tabs = [...documents.map((one) => ({ value: one.template.key, label: one.name })), ...(others.settings.length > 0 ? [{ value: OTHERS, label: copy.settings.others }] : [])];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Tabs label={copy.settings.open} tabs={tabs} value={tab} onChange={setTab} />
      {document ? <DocumentPanel key={document.template.key} module={module} document={document} onSaved={onSaved} /> : <General module={module} shown={others} onSaved={onSaved} />}
    </div>
  );
}

// What `value` is after it has not changed for `ms`.
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

// One document: on the left the texts it prints, each as long as it is, saved together, and its Word template for
// the layout; on the right the document as the module makes it for its newest record, with the texts as typed, made
// again shortly after the typing stops.
function DocumentPanel({ module, document, onSaved }: { module: string; document: DocumentSpec; onSaved: (saved: ModuleSettings) => void }) {
  const { api, meta } = useOrg();
  const toast = useToast();
  const { template, texts } = document;
  const fields = Object.fromEntries(texts.map((setting) => [setting.key, fieldOf(setting)]));
  const names = texts.map((setting) => setting.key);
  const stored = Object.fromEntries(texts.map((setting) => [setting.key, setting.value]));
  const form = useForm(fields, names, () => toDraft(fields, names, stored));
  const typed = Object.fromEntries(names.map((name) => [name, (form.draft.values[name] as Value | undefined) ?? null]));
  const changed = names.some((name) => (typed[name] ?? "") !== (stored[name] ?? ""));
  const settled = useSettled(JSON.stringify(typed), PREVIEW_AFTER_MS);
  const action = template.print ? meta.modules[module]?.actions[template.print] : undefined;
  const example = useLoad(`example:${module}.${template.key}`, async (signal) => {
    if (!action?.entity || !template.print) return null;
    const page = await api.list(module, action.entity, { where: template.example, sort: "-updated_at", limit: EXAMPLES }, signal);
    return page.items.find((record) => record._actions?.includes(template.print as string)) ?? null;
  });
  const record = example.data;
  const preview = useLoad(JSON.stringify(["preview", module, template.key, record?.id, settled, template.value]), (signal) =>
    record ? api.previewDocument(module, template.key, { record_id: record.id, texts: JSON.parse(settled) as Record<string, Value> }, signal) : Promise.resolve(null),
  );
  const pdf = preview.data?.pdf;
  const url = useMemo(() => (pdf ? Uint8Array.from(atob(pdf), (character) => character.charCodeAt(0)) : null), [pdf]);
  const save = () =>
    void form.submit(async (values) => {
      onSaved(await api.saveSettings(module, values));
      toast({ message: copy.settings.saved });
    });
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(20rem,28rem)_minmax(0,1fr)] gap-8 narrow:flex narrow:flex-col narrow:overflow-y-auto">
      <div className="flex min-h-0 flex-col gap-8 overflow-y-auto py-5 narrow:overflow-visible">
        {texts.length > 0 && (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <div>
              <h3 className="text-body font-semibold text-ink">{copy.settings.texts}</h3>
              <p className="text-small text-ink-muted">{copy.settings.textsIntro}</p>
            </div>
            {texts.map((setting) => {
              const value = typed[setting.key] ?? "";
              const fallback = typeof setting.default === "string" ? setting.default : "";
              return (
                <div key={setting.key} data-field={setting.key} className="flex flex-col gap-1.5">
                  <label htmlFor={`text-${setting.key}`} className="text-small font-medium text-ink">
                    {setting.label}
                  </label>
                  <Textarea id={`text-${setting.key}`} rows={2} value={String(value)} aria-invalid={Boolean(form.errors[setting.key])} onChange={(event) => form.change(setting.key, event.target.value)} />
                  {form.errors[setting.key] ? (
                    <ErrorText>{form.errors[setting.key] as string}</ErrorText>
                  ) : (
                    fallback &&
                    value !== fallback && (
                      <button type="button" className={cn(TEXT_LINK, "self-start")} onClick={() => form.change(setting.key, fallback)}>
                        {copy.settings.takeDefault}
                      </button>
                    )
                  )}
                </div>
              );
            })}
            {form.problem && <ErrorText>{form.problem}</ErrorText>}
            <div className="flex items-center gap-3">
              <Button type="submit" variant="primary" loading={form.busy} disabled={!changed}>
                {copy.settings.saveTexts}
              </Button>
              {changed && <p className="text-small text-ink-muted">{copy.settings.unsaved}</p>}
            </div>
          </form>
        )}
        <section className="flex flex-col gap-3 border-t border-hairline pt-5">
          <div>
            <h3 className="text-body font-semibold text-ink">{copy.settings.layout}</h3>
            <p className="text-small text-ink-muted">{copy.settings.layoutIntro}</p>
          </div>
          <SettingFile module={module} setting={{ ...template, help: null }} onSaved={onSaved} />
        </section>
      </div>
      <section aria-label={document.name} className="my-4 flex min-h-0 flex-col rounded-inner bg-surface-sunken narrow:min-h-[32rem]">
        <p className="flex h-10 shrink-0 items-center gap-2 px-4 text-small text-ink-muted" aria-live="polite">
          {record && <span className="truncate">{copy.settings.example(record._title)}</span>}
          {preview.loading && url && <span className="ml-auto shrink-0">{copy.settings.previewing}</span>}
        </p>
        <div className={cn("min-h-0 flex-1 overflow-y-auto px-4 pb-4 transition-opacity duration-150", preview.loading && "opacity-60")}>
          {!action ? (
            <Notice title={copy.settings.noPreview} />
          ) : example.error || preview.error ? (
            <LoadProblem error={example.error ?? preview.error} onRetry={example.error ? example.reload : preview.reload} />
          ) : example.data === null && !example.loading ? (
            <Notice title={copy.settings.noExample} />
          ) : url ? (
            <PdfPages url={url} label={preview.data?.name ?? document.name} className="mx-auto max-w-[52rem]" />
          ) : (
            <p className="py-8 text-center text-small text-ink-muted">{copy.settings.previewing}</p>
          )}
        </div>
      </section>
    </div>
  );
}

// A module's settings, for admins and whoever manages the app that brought it: typed by each setting's kind, checked by
// the runtime, written to the activity log and in effect from the next step that reads them.
export function SettingsScreen() {
  const { module = "" } = useParams();
  const { api, meta } = useOrg();
  const title = meta.modules[module]?.title ?? module;
  useTitle(copy.settings.title(title));
  const loaded = useLoad(`settings:${module}`, (signal) => api.settings(signal));
  const shown = loaded.data?.find((entry) => entry.module === module);
  return (
    <>
      <ModuleBar module={module} screen={SETTINGS} />
      <div className="flex min-h-0 flex-1 flex-col px-6 pt-5 narrow:px-4">
        <h2 className="text-title font-semibold tracking-[-0.015em] text-ink">{copy.settings.title(title)}</h2>
        <p className="mb-3 text-body text-ink-muted">{copy.settings.intro}</p>
        {loaded.error ? (
          <LoadProblem error={loaded.error} onRetry={loaded.reload} />
        ) : !loaded.data ? (
          <SkeletonRows rows={4} />
        ) : shown ? (
          <Settings module={module} shown={shown} onSaved={(saved) => loaded.set(loaded.data!.map((entry) => (entry.module === module ? saved : entry)))} />
        ) : (
          <Notice title={copy.settings.none} />
        )}
      </div>
    </>
  );
}
