import { request, type Fetcher, type Meta } from "./api";
import type { Transport } from "./activity";

// The shell inside the existing platform's app frame (docs/JOIN.md, "Launch"): the platform opens
// `/o/{org}/app/{app}#launch_token=<JWT>`, the shell trades the token for a session at core, keeps
// that session in memory only and sends it as a bearer token. No cookie: the frame is another site.

const LAUNCH_TOKEN = "launch_token";
const UNAUTHORIZED = 401;
// The frame bridge the platform speaks with every app it shows (the platform's frontend app-bridge.ts).
export const BRIDGE = { protocol: "inferdopt-app-bridge", version: 1 } as const;
const MAX_TEXT = 500;
const MAX_PATH = 2048;

export type AppParts = { modules: string[]; uses: string[] };
export type Launched = {
  session: string;
  expires_at: string;
  organization: { slug: string; name: string };
  person: { id: string; name: string };
  app: { id: string; name: string } & AppParts;
  draft: AppParts | null;
  // what `GET api/meta` of the slot asked for answers, when core could ask it with the launch
  meta?: Meta | null;
};

// The launch token out of the address fragment, and what stays of the fragment without it.
export function takeLaunchToken(hash: string): { token: string | null; rest: string } {
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  const token = fragment.get(LAUNCH_TOKEN);
  fragment.delete(LAUNCH_TOKEN);
  const rest = fragment.toString();
  return { token, rest: rest ? `#${rest}` : "" };
}

// The launch token once the address carries it. The platform may load a frame's page while its launch is still on
// the way and add the token after `#` a moment later (the same page, nothing loads again); a page outside a frame has
// it from the start or never.
type Place = { location: { hash: string }; addEventListener(type: "hashchange", listener: () => void): void; removeEventListener(type: "hashchange", listener: () => void): void };

export function tokenArrives(place: Place, framed: boolean): Promise<string | null> {
  const { token } = takeLaunchToken(place.location.hash);
  if (token || !framed) return Promise.resolve(token);
  return new Promise((resolve) => {
    const heard = () => {
      const added = takeLaunchToken(place.location.hash).token;
      if (!added) return;
      place.removeEventListener("hashchange", heard);
      resolve(added);
    };
    place.addEventListener("hashchange", heard);
  });
}

export function exchange(fetcher: Fetcher, token: string, slot: "live" | "draft"): Promise<Launched> {
  return request<Launched>(fetcher, "POST", "/core/launch", { body: { token, meta: slot } }, []);
}

// How people sign in where no platform launches the app, as the page's server wrote it into the page
// (runtime/shell.py): `none` on an installation that runs without sign-in (runtime/standalone.py).
export const SIGN_IN = "inferdopt-sign-in";
type Page = { querySelector(selector: string): { getAttribute(name: string): string | null } | null };

export function signIn(document: Page): string | null {
  return document.querySelector(`meta[name="${SIGN_IN}"]`)?.getAttribute("content") ?? null;
}

// Without sign-in the app at `root` opens as the one person its installation names: no token to trade.
export function openUnsigned(fetcher: Fetcher, root: string): Promise<Launched> {
  return request<Launched>(fetcher, "POST", `${root}/launch`, { body: {} }, []);
}

// The session lives in this page's memory: a reload is a new launch through the platform.
type Session = { token: string | null; ended: boolean; listen: (listener: () => void) => () => void; start: (token: string) => void; end: () => void };

export function createSession(): Session {
  const listeners = new Set<() => void>();
  const session: Session = {
    token: null,
    ended: false,
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: (token) => {
      session.token = token;
      session.ended = false;
    },
    end: () => {
      if (session.ended) return;
      session.token = null;
      session.ended = true;
      listeners.forEach((listener) => listener());
    },
  };
  return session;
}

// Every call carries the session; an answer 401 means it ran out (or was never good), and the
// page says so instead of failing screen by screen.
export function bearerFetcher(session: Session, fetcher: Fetcher = (input, init) => fetch(input, init)): Fetcher {
  return async (input, init = {}) => {
    const headers = new Headers(init.headers);
    if (session.token) headers.set("Authorization", `Bearer ${session.token}`);
    const response = await fetcher(input, { ...init, headers, credentials: "omit" });
    if (response.status === UNAUTHORIZED) session.end();
    return response;
  };
}

// Steps for the activity log go with the session as well; a beacon could not carry it, so the
// last batch leaves as a fetch that outlives the page.
export function bearerTransport(session: Session, fetcher: Fetcher = (input, init) => fetch(input, init)): Transport {
  const send = bearerFetcher(session, fetcher);
  return (url, body) => send(url, { method: "POST", body, keepalive: true, headers: { "Content-Type": "application/json" } }).then((response) => response.status < 500);
}

// The path the platform knows the page by: inside the app's own address, with query and fragment.
export function appPath(root: string, pathname: string, search: string, hash: string): string {
  const inside = pathname.startsWith(root) ? pathname.slice(root.length) : pathname;
  return `${inside.startsWith("/") ? inside : `/${inside}`}${search}${takeLaunchToken(hash).rest}`;
}

type Port = { postMessage(message: unknown): void; addEventListener(type: "message", listener: (event: { data: unknown }) => void): void; start(): void };
type Connect = { data: unknown; ports: readonly Port[]; source: unknown; origin: string };
// The platform's origins, which core writes into the page (core/app.py): only they may connect.
export const FRAME_ORIGINS = "inferdopt-frame-origins";

export function frameOrigins(document: Page): string[] {
  return (document.querySelector(`meta[name="${FRAME_ORIGINS}"]`)?.getAttribute("content") ?? "").split(" ").filter(Boolean);
}

// A place inside the app, as the platform names it: never another site.
const isPlace = (path: unknown): path is string => typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && path.length <= MAX_PATH;
type Bridge = {
  connect: (event: Connect) => void;
  location: (path: string, push: boolean) => void;
  title: (title: string) => void;
  error: (message: string, path: string) => void;
  used: (feature: string, entity: string | null, path: string) => void;
};
// A file the platform brings for the app to take in through its own import: the live workshop's upload when the app
// starts. `columns`: which field each of its columns fills, by the column's heading.
export type Brought = { file: File; entity: string; columns: Record<string, string> };
// the platform's frontend analytics.tsx `appInsights`
const INSIGHT_FIELDS = ["token", "api_host", "distinct_id", "session_id", "organization_id", "app_id"] as const;
// `app_name`: what the platform calls the app; a platform from before it sends none
export type Insights = Record<(typeof INSIGHT_FIELDS)[number], string> & { app_name?: string };
// `watch(null)`: the person switched analytics off
export type Heard = { go: (path: string) => void; bring?: (brought: Brought) => void; watch?: (insights: Insights | null) => void };

function broughtOf(asked: Record<string, unknown>): Brought | null {
  const { file, entity, columns } = asked;
  if (!(file instanceof File) || typeof entity !== "string" || typeof columns !== "object" || columns === null) return null;
  const named = Object.entries(columns).filter((pair): pair is [string, string] => typeof pair[1] === "string");
  return { file, entity, columns: Object.fromEntries(named) };
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

// only to the platform's own relay
function insightsOf(asked: Record<string, unknown>, origins: readonly string[]): Insights | null {
  if (!INSIGHT_FIELDS.every((field) => typeof asked[field] === "string" && asked[field])) return null;
  const insights = Object.fromEntries(INSIGHT_FIELDS.map((field) => [field, asked[field]])) as Insights;
  if (typeof asked.app_name === "string" && asked.app_name) insights.app_name = asked.app_name.slice(0, MAX_TEXT);
  return origins.includes(originOf(insights.api_host) ?? "") ? insights : null;
}

// In the platform's frame the platform keeps the person's steps, in its own history (its `?page=`): the frame's steps
// only replace the frame's address, else back would walk the frame's history and the platform's at once.
export function stepsKeptByPlatform(history: Pick<History, "pushState" | "replaceState">): void {
  history.pushState = history.replaceState.bind(history);
}

// The app's side of the bridge: the platform connects with a port, the app answers `ready` and
// from then on reports where it is (`location`; `push` when the person took a step there, which
// the platform adds to its history, not when the app went on to a first screen or was sent there),
// what the page is called (`title`), what broke
// (`error`; the ones from before the connection come with it) and what the person did (`used`). Of
// the platform's messages it takes up `navigate {path}`: the app goes to that place without a new
// launch, `import {file, entity, columns}`: the app takes the file in, `insights` and `insights_off`:
// the app sends what the person does to PostHog, or stops (marks, pins, picking a place for a comment
// are not taken up yet). Only `parent`, the window that frames the app, and
// only when its page is one of the platform's `origins`, connects: another frame of the page, or a
// site that frames the app (which core's frame-ancestors forbids anyway), would otherwise hear
// where the person goes and what the pages are called. Everything the app says goes over the
// port of that connect, never to a window by postMessage, so no other origin can receive it.
export function createBridge(where: () => { path: string; title: string }, parent: unknown, heard: Heard, origins: readonly string[]): Bridge {
  let port: Port | null = null;
  let waiting: { message: string; path: string }[] = [];
  const said = { path: "", title: "" };
  const send = (type: string, details: Record<string, unknown>) => port?.postMessage({ ...BRIDGE, type, ...details });
  return {
    connect: ({ data, ports, source, origin }) => {
      const fields = data as Record<string, unknown> | null;
      if (parent === null || source !== parent || !origins.includes(origin)) return;
      if (!fields || fields.protocol !== BRIDGE.protocol || fields.version !== BRIDGE.version || fields.type !== "connect" || ports.length !== 1) return;
      port = ports[0]!;
      port.addEventListener("message", ({ data: message }) => {
        const asked = message as Record<string, unknown> | null;
        if (asked?.protocol !== BRIDGE.protocol || asked.version !== BRIDGE.version) return;
        if (asked.type === "navigate" && isPlace(asked.path)) heard.go(asked.path);
        const brought = asked.type === "import" ? broughtOf(asked) : null;
        if (brought) heard.bring?.(brought);
        const insights = asked.type === "insights" ? insightsOf(asked, origins) : null;
        if (insights || asked.type === "insights_off") heard.watch?.(insights);
      });
      port.start();
      const now = where();
      Object.assign(said, { path: now.path, title: now.title.slice(0, MAX_TEXT) });
      send("ready", { ...said });
      waiting.forEach((error) => send("error", error));
      waiting = [];
    },
    location: (path, push) => {
      if (path === said.path) return;
      said.path = path;
      send("location", { path, push });
    },
    title: (title) => {
      const shortened = title.slice(0, MAX_TEXT);
      if (shortened === said.title) return;
      said.title = shortened;
      send("title", { title: shortened });
    },
    error: (message, path) => {
      const error = { message: message.slice(0, MAX_TEXT) || "Unbekannter Fehler", path };
      if (port) send("error", error);
      else waiting.push(error);
    },
    used: (feature, entity, path) => send("used", { feature, entity, path }),
  };
}
