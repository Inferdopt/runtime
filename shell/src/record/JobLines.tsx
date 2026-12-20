import { CircleAlert, CircleCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { messageOf, type About, type Api, type Job } from "../api";
import { copy } from "../copy";
import { useOrg } from "../org";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { useToast } from "../ui/Toast";

const POLL_MS = 1500;
// how long work is followed from where it was started, at most
const FOLLOW_TRIES = 80;
export const OPEN = new Set<Job["status"]>(["queued", "running"]);

// Work someone started, as it ends (null once it ran past FOLLOW_TRIES).
export async function untilEnded(api: Api, started: Job): Promise<Job | null> {
  for (let tries = 0; tries < FOLLOW_TRIES; tries++) {
    await new Promise((wait) => window.setTimeout(wait, POLL_MS));
    const job = (await api.jobs({ module: started.module })).find((one) => one.id === started.id);
    if (!job || OPEN.has(job.status)) continue;
    // long work writes after the request that started it was answered: what was read meanwhile is old
    api.cache.clear();
    return job;
  }
  return null;
}
type Refused = { line: number; reason: string };

function refusalsOf(job: Job): Refused[] {
  const result = job.result as { refused?: Refused[] } | null;
  return Array.isArray(result?.refused) ? result.refused : [];
}

function Line({ job, onCancel, onHide }: { job: Job; onCancel: () => void; onHide: () => void }) {
  const { done, total, text } = job.progress;
  const share = total ? Math.min(1, (done ?? 0) / total) : null;
  const open = OPEN.has(job.status);
  const refused = refusalsOf(job);
  return (
    <div role="status" className="flex flex-col gap-1.5 rounded-inner border border-hairline bg-surface-sunken px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {!open && (job.status === "done" ? <CircleCheck className="size-4 shrink-0 text-success" aria-hidden /> : <CircleAlert className="size-4 shrink-0 text-danger" aria-hidden />)}
        <span className="min-w-0 flex-1 truncate text-body font-medium text-ink">{job.label}</span>
        {/* narrow, what it says takes a line of its own, so the name of the work stays readable */}
        <span className="text-small text-ink-muted narrow:order-last narrow:basis-full">{open ? (job.status === "queued" ? copy.jobs.queued : (text ?? copy.jobs.running(done ?? 0, total))) : job.message}</span>
        {open ? (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {copy.jobs.cancel}
          </Button>
        ) : (
          <button type="button" aria-label={copy.jobs.hide} onClick={onHide} className="grid size-7 place-items-center rounded-inner text-ink-muted hover:bg-surface-tint hover:text-ink touch:size-11">
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {open && (
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-tint" aria-hidden>
          <div className={cn("h-full rounded-full bg-brand-strong transition-[width] duration-300", share === null && "w-1/3 animate-pulse")} style={share === null ? undefined : { width: `${Math.max(share * 100, 3)}%` }} />
        </div>
      )}
      {!open && refused.length > 0 && (
        <details className="text-small text-ink-body">
          <summary className="cursor-pointer text-ink-muted">{copy.exchange.refusedTitle}</summary>
          <ul className="mt-1 flex max-h-40 flex-col gap-0.5 overflow-y-auto">
            {refused.map((one) => (
              <li key={one.line}>
                <span className="font-medium">{copy.exchange.line(one.line)}:</span> {one.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// Long work about a record or of a module, as it goes on in the job process: a line with how far it is and
// „Abbrechen“ while it runs, the result once it is done (the page may have been closed meanwhile). `version` asks
// again (after a button started something); `onFinished` lets the screen load what the work changed.
export function JobLines({ about, module, version, onFinished }: { about?: About; module?: string; version: number; onFinished: () => void }) {
  const { api } = useOrg();
  const toast = useToast();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const since = useRef(new Date().toISOString());
  const known = useRef(new Map<string, Job["status"]>());
  const finished = useRef(onFinished);
  useEffect(() => {
    finished.current = onFinished;
  });
  const entity = about?.entity;
  const id = about?.id;

  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      try {
        const found = await api.jobs({ about: entity && id ? { entity, id } : undefined, module });
        if (gone) return;
        const shown = found.filter((job) => OPEN.has(job.status) || (job.finished_at ?? "") >= since.current);
        const ended = shown.filter((job) => !OPEN.has(job.status) && known.current.get(job.id) !== job.status);
        shown.forEach((job) => known.current.set(job.id, job.status));
        setJobs(shown);
        if (ended.length) {
          api.cache.clear();
          finished.current();
        }
        if (shown.some((job) => OPEN.has(job.status))) timer = setTimeout(() => void look(), POLL_MS);
      } catch {
        if (!gone) timer = setTimeout(() => void look(), POLL_MS * 4);
      }
    };
    void look();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [api, entity, id, module, version]);

  const visible = jobs.filter((job) => !hidden.includes(job.id));
  if (!visible.length) return null;
  return (
    <div className="flex shrink-0 flex-col gap-2 py-2">
      {visible.map((job) => (
        <Line
          key={job.id}
          job={job}
          onHide={() => setHidden([...hidden, job.id])}
          onCancel={() =>
            api.cancelJob(job.id).then(
              () => toast({ message: copy.jobs.cancelled(job.label) }),
              (error: unknown) => toast({ message: messageOf(error), tone: "danger" }),
            )
          }
        />
      ))}
    </div>
  );
}
