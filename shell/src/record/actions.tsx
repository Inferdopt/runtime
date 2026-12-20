import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, Printer } from "lucide-react";
import { useLocation, useNavigate } from "react-router";
import { downloads, messageOf, type Action, type ActionResult, type Api, type DataRecord, type StoredFile } from "../api";
import { download, isPage, isPhoto, useLink } from "../files/links";
import { PdfPages } from "../files/PdfPages";
import { printPdf } from "../files/print";
import { Viewer } from "../files/Viewer";
import { subject } from "../activity";
import { copy } from "../copy";
import { newDraft, readDraft } from "../fields/draft";
import { FormFields } from "../fields/FormFields";
import { useForm } from "../fields/useForm";
import { needsDialog } from "../lib/screens";
import { recordPath, useModule, useOrg } from "../org";
import { Button, TEXT_LINK } from "../ui/Button";
import { ErrorText } from "../ui/controls";
import { Dialog } from "../ui/Dialog";
import { useToast } from "../ui/Toast";
import { OPEN, untilEnded } from "./JobLines";

// A file an action's code made and returned: a PDF or a photo is shown at once (where it can be printed or saved),
// anything else (a month's export) is saved for them.
function handOver(api: Api, result: unknown, show: (file: StoredFile) => void): void {
  const file = result as Partial<StoredFile> | null;
  if (!file || typeof file !== "object" || typeof file.id !== "string" || typeof file.mime !== "string" || typeof file.name !== "string") return;
  if (isPage(file.mime) || isPhoto(file.mime)) return show(file as StoredFile);
  void download(api, downloads.file(file.id, "save")).catch(() => undefined);
}

// How long, and how often, the person waits for what listeners make of an action (the order of an accepted offer)
const FOLLOW_MS = 8000;
const FOLLOW_EVERY_MS = 500;

type Running = { name: string; action: Action; record: DataRecord | null };

// An action that asks something first: its confirm sentence, a form built from its params, its label on the button.
// What an action with `preview` will send, shown beside its form: the PDF it made, page by page.
function Shown({ file }: { file: StoredFile | null }) {
  const { api } = useOrg();
  const url = useLink(api, file ? downloads.file(file.id) : null);
  // also where the frame cannot draw it, the PDF opens in a tab of its own (to print it, too)
  return (
    <div className="flex flex-col gap-2">
      <div className="h-[min(66vh,740px)] overflow-y-auto rounded-inner bg-surface-sunken p-3 narrow:h-80">
        {url && file ? <PdfPages url={url} label={file.name} /> : <p className="py-8 text-center text-small text-ink-muted">{copy.files.pdfLoading}</p>}
      </div>
      {url && (
        <span className="flex items-center justify-end gap-4">
          <button type="button" onClick={() => void printPdf(url)} className={TEXT_LINK}>
            <Printer className="size-3.5" aria-hidden />
            {copy.files.print}
          </button>
          <a href={url} target="_blank" rel="noreferrer" className={TEXT_LINK}>
            <ExternalLink className="size-3.5" aria-hidden />
            {copy.files.openInTab}
          </a>
        </span>
      )}
    </div>
  );
}

// how long after the last change of what a preview reads it is asked again
const ASK_AGAIN_MS = 400;

function ActionDialog({ module, running: { name, action, record }, onDone, onShow, onClose }: { module: string; running: Running; onDone: (result: ActionResult) => void; onShow: (file: StoredFile) => void; onClose: () => void }) {
  const { api, meta, report } = useOrg();
  const params = action.params ?? {};
  // a file the preview made is sent along as it was shown, not typed
  const fileParam = action.preview ? Object.keys(params).find((param) => params[param]?.type === "file") : undefined;
  const names = Object.keys(params).filter((param) => param !== fileParam);
  const form = useForm(params, names, () => newDraft(params, names, meta.me));
  const [shown, setShown] = useState<StoredFile | null>(null);
  // a preview may answer with values only (the facts to check), with a PDF beside them, or not yet
  const [answered, setAnswered] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // which values the shown answer (facts or refusal) is about: until the one asked for comes, nothing is sent
  const [settled, setSettled] = useState<string | null>(null);
  const { fill } = form;
  const toast = useToast();
  const done = useRef(false);
  const entity = `${module}.${action.entity}`;
  const recordId = record?.id ?? null;
  // a preview its code refused (nothing to send yet, sending not unlocked): only why, nothing to fill in; one
  // that reads what is typed keeps its fields, since another value may be checked
  const refused = Boolean(action.preview && problem && !answered && !action.preview_with?.length);
  // the PDF column stands while the preview is on its way and stays when it brought a file
  const beside = Boolean(action.preview) && !refused && (Boolean(shown) || (!answered && !problem));
  // what the preview found stands only while it answers: a refusal hides the facts of an earlier answer
  const visible = problem ? names.filter((param) => !params[param]?.readonly) : names;

  // what the preview reads of the form, as one key: a change asks it again, a moment after the last keystroke
  const asked = JSON.stringify((action.preview_with ?? []).map((param) => form.draft.values[param] ?? null));
  const first = useRef(true);
  useEffect(() => {
    if (!action.preview) return;
    let gone = false;
    // read as sending would read them; what does not read yet (half a date) goes as nothing
    const reads = action.preview_with ?? [];
    const values = Object.fromEntries(reads.map((param) => [param, readDraft(params, [param], form.draft).values[param] ?? null]));
    const ask = () =>
      api.previewAction(module, name, recordId, values).then(
        (answer) => {
          if (gone) return;
          const { file, ...found } = (answer.result ?? {}) as Record<string, unknown> & { file?: StoredFile };
          // what the person typed stays: only the fields they left are filled anew
          fill(found, {});
          setShown(file ?? null);
          setProblem(null);
          setAnswered(true);
          setSettled(asked);
        },
        (error: unknown) => {
          if (gone) return;
          setShown(null);
          setProblem(messageOf(error));
          setSettled(asked);
        },
      );
    const later = first.current ? undefined : setTimeout(() => void ask(), ASK_AGAIN_MS);
    if (first.current) void ask();
    first.current = false;
    return () => {
      gone = true;
      clearTimeout(later);
    };
    // asked when the dialog opens and again when what the preview reads changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  useEffect(() => {
    const step = { module, objects: recordId ? [subject(entity, recordId)] : [], attrs: { form: "action", action: name } };
    report({ type: "form.opened", ...step });
    return () => {
      if (!done.current) report({ type: "form.cancelled", ...step });
    };
  }, [report, module, entity, recordId, name]);

  const send = () =>
    form.submit(async (values) => {
      const result = await api.runAction(module, name, recordId, fileParam && shown ? { ...values, [fileParam]: shown.id } : values);
      done.current = true;
      if (result.message) toast({ message: result.message });
      handOver(api, result.result, onShow);
      onDone(result);
    });

  return (
    <Dialog
      title={action.label}
      description={action.confirm}
      widest={beside}
      onClose={onClose}
      onSubmit={() => void send()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={form.busy}>
            {refused ? copy.record.close : copy.record.cancel}
          </Button>
          {!refused && (
            <Button type="submit" variant="primary" loading={form.busy} disabled={Boolean(action.preview && (!answered || problem || settled !== asked))}>
              {action.label}
            </Button>
          )}
        </>
      }
    >
      {refused ? (
        <p className="text-body text-ink">{problem}</p>
      ) : beside ? (
        <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-6 narrow:grid-cols-1">
          <div className="flex flex-col gap-4">
            <FormFields module={module} fields={params} names={visible} draft={form.draft} errors={form.errors} onChange={form.change} />
            {(form.problem ?? problem) && <ErrorText>{form.problem ?? problem ?? ""}</ErrorText>}
          </div>
          <Shown file={shown} />
        </div>
      ) : (
        (visible.length > 0 || form.problem || problem) && (
          <div className="flex flex-col gap-4">
            <FormFields module={module} fields={params} names={visible} draft={form.draft} errors={form.errors} onChange={form.change} />
            {(form.problem ?? problem) && <ErrorText>{form.problem ?? problem ?? ""}</ErrorText>}
          </div>
        )
      )}
    </Dialog>
  );
}

// Runs a record's action from wherever it is offered (the record's header, a move on the board, a status picked):
// straight away when it asks nothing, through its dialog when it has params or a confirm sentence. Where the action
// leads on, the person goes along: to the record it made and gave back, or to the record that its listeners make
// and that points at this one (the order of an accepted offer, the invoice of an order), when it comes in time.
export function useActionFlow(module: string, onDone: (record: DataRecord | null) => void): { start: (name: string, record: DataRecord | null) => void; busy: string | null; dialog: ReactNode } {
  const org = useOrg();
  const { api } = org;
  const { actions } = useModule(module);
  const toast = useToast();
  const navigate = useNavigate();
  // the page the person is on; null once they left the record: what listeners make then no longer takes them along
  const location = useLocation();
  const here = useRef<string | null>(location.key);
  useEffect(() => {
    here.current = location.key;
    return () => {
      here.current = null;
    };
  }, [location.key]);
  const [running, setRunning] = useState<Running | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [shown, setShown] = useState<StoredFile | null>(null);

  const open = (entity: string, id: string) => {
    const [owner = "", name = ""] = entity.split(".");
    const to = recordPath(org, owner, name, id);
    if (to) navigate(to);
  };

  const follow = async (entity: string, id: string, since: number) => {
    const from = here.current;
    for (let waited = 0; waited < FOLLOW_MS; waited += FOLLOW_EVERY_MS) {
      await new Promise((done) => setTimeout(done, FOLLOW_EVERY_MS));
      if (here.current !== from) return;
      const groups = await api.related(module, entity, id).catch(() => []);
      if (here.current !== from) return;
      for (const group of groups) {
        const made = group.items.find((item) => Date.parse(String(item.created_at)) >= since);
        if (made) return open(`${group.module}.${group.entity}`, made.id);
      }
    }
  };

  const goOn = (name: string, action: Action, result: ActionResult) => {
    onDone(result.record ?? null);
    if (result.opens) return open(result.opens.entity, result.opens.id);
    // long work it started: the button stays busy while that runs, so it is not started twice, and what it changed
    // is loaded once it ends
    const { job } = result;
    if (job && OPEN.has(job.status)) {
      setBusy(name);
      void untilEnded(api, job)
        .catch(() => null)
        .then(() => {
          setBusy(null);
          onDone(null);
        });
      return;
    }
    if (!result.follows || !action.entity || !result.record) return;
    setBusy(name);
    void follow(action.entity, result.record.id, Date.parse(result.follows)).finally(() => setBusy(null));
  };

  const start = (name: string, record: DataRecord | null) => {
    const action = actions[name];
    // what is still running is not started a second time
    if (!action || busy === name) return;
    if (needsDialog(action)) return setRunning({ name, action, record });
    setBusy(name);
    api.runAction(module, name, record?.id ?? null, {}).then(
      (result) => {
        if (result.message) toast({ message: result.message });
        handOver(api, result.result, setShown);
        setBusy(null);
        goOn(name, action, result);
      },
      (error: unknown) => {
        toast({ message: messageOf(error), tone: "danger" });
        setBusy(null);
        onDone(null);
      },
    );
  };

  const dialog = (
    <>
      {running && (
    <ActionDialog
      module={module}
      running={running}
      onShow={setShown}
      onClose={() => setRunning(null)}
      onDone={(result) => {
        setRunning(null);
        goOn(running.name, running.action, result);
      }}
    />
      )}
      {shown && <Viewer api={api} files={[shown]} onClose={() => setShown(null)} />}
    </>
  );
  return { start, busy, dialog };
}
