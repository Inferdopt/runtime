import type { ActivityEvent, ActivityObject } from "./api";

// The shell's side of the activity log (ARCHITECTURE.md, "Activity log"): the steps a person takes on screen. The
// runtime records the data steps (record.created, action.run, …) itself; these are the ones only the browser sees.
// These are exactly the types the runtime takes from a browser (activity/types.py, `client=True`); it records a
// search, an opened file and the rest itself, and answers 422 to a batch that holds anything else.
type StepType = "session.started" | "screen.opened" | "nav.clicked" | "list.filtered" | "form.opened" | "form.cancelled";
type Step = { type: StepType; module?: string; screen?: string; objects?: ActivityObject[]; attrs?: Record<string, unknown> };
export type Report = (step: Step) => void;
export type Transport = (url: string, body: string, leaving: boolean) => Promise<boolean> | boolean;

const FLUSH_AFTER_MS = 4000;
const FLUSH_AT = 20;
const KEEP_AT_MOST = 200;

const browserTransport: Transport = (url, body, leaving) => {
  if (leaving) return navigator.sendBeacon(url, new Blob([body], { type: "application/json" }));
  // A batch the runtime refuses (4xx) will be refused again: it counts as dealt with. Only one that could not be
  // delivered (the network, a restart) is worth keeping for the next try.
  return fetch(url, { method: "POST", body, keepalive: true, credentials: "same-origin", headers: { "Content-Type": "application/json" } }).then((response) => response.status < 500);
};

export function subject(entity: string, id: string): ActivityObject {
  return { entity, id, role: "subject" };
}

// The session id lives in memory only: a reload is a new session, and nothing about the person is stored.
export function createActivity(url: string, transport: Transport = browserTransport, session: string = crypto.randomUUID()) {
  let queue: ActivityEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = async (leaving = false): Promise<void> => {
    clearTimeout(timer);
    timer = undefined;
    if (queue.length === 0) return;
    const events = queue;
    queue = [];
    let arrived = false;
    try {
      arrived = await transport(url, JSON.stringify({ session, events }), leaving);
    } catch {
      // Reporting must never disturb the page: a batch that did not arrive waits for the next one.
    }
    if (!arrived) queue = [...events, ...queue].slice(-KEEP_AT_MOST);
  };

  const report: Report = (step) => {
    queue.push({ ...step, time: new Date().toISOString() });
    if (queue.length >= FLUSH_AT) void flush();
    else timer ??= setTimeout(() => void flush(), FLUSH_AFTER_MS);
  };

  return { session, report, flush };
}

type Activity = ReturnType<typeof createActivity>;

// Sends what is still waiting when the page goes away; returns how to stop listening.
export function flushOnLeave(activity: Activity): () => void {
  const onHide = () => {
    if (document.visibilityState === "hidden") void activity.flush(true);
  };
  const onLeave = () => void activity.flush(true);
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", onLeave);
  return () => {
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", onLeave);
  };
}
