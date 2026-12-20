import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Navigate, NavigationType, Outlet, useLocation, useNavigate, useNavigationType, useParams } from "react-router";
import { createApi, messageOf, type Accent, type Fetcher, type Job, type Meta } from "../api";
import { createActivity, flushOnLeave } from "../activity";
import { copy } from "../copy";
import { appPath, bearerFetcher, bearerTransport, createBridge, createSession, exchange, frameOrigins, openUnsigned, signIn, stepsKeptByPlatform, takeLaunchToken, tokenArrives, type AppParts, type Brought, type Launched } from "../embedded";
import { analytics } from "../extensions";
import { moduleStart, moduleSubpages, MOST_TABS } from "../lib/screens";
import { useLoad } from "../lib/useLoad";
import { FramedName, OrgContext, screenPath, useOrg, type Org } from "../org";
import { untilEnded } from "../record/JobLines";
import { cn } from "../ui/cn";
import { LoadProblem, Notice } from "../ui/layout";
import { useToast } from "../ui/Toast";
import { FootContext, FootStrip } from "../ui/Sheet";
import { useNarrow } from "../ui/width";
import { createUndo } from "../undo/stack";
import { UndoProvider } from "../undo/Undo";
import { undoable } from "../undo/undoable";
import { ModuleNavigation } from "./navigation";
import { usePrefetch } from "./prefetch";

const SCREEN = /\/m\/([^/]+)\/([^/]+)/;

// One page holds one session, in memory; the launch token is traded once even when React runs an
// effect twice, and taken out of the address before anything else can read it.
const session = createSession();
let launching: Promise<Launched | null> | null = null;

function launchOnce(): Promise<Launched | null> {
  launching ??= (async () => {
    const token = await tokenArrives(window, framer() !== null);
    if (!token) {
      if (signIn(document) !== "none") return null;
      const opened = await openUnsigned((input, init) => fetch(input, init), root());
      session.start(opened.session);
      return opened;
    }
    const { rest } = takeLaunchToken(window.location.hash);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${rest}`);
    const launched = await exchange((input, init) => fetch(input, init), token, DRAFT.test(window.location.pathname) ? "draft" : "live");
    session.start(launched.session);
    return launched;
  })();
  return launching;
}

type Launch = { launched?: Launched | null; error?: unknown };

// The frame bridge listens from the moment the page runs: the platform connects when the frame has
// loaded, which can be before React has drawn anything.
const EMBEDDED = /^\/o\/[^/]+(?:\/draft)?\/app\/[^/]+/;
const DRAFT = /^\/o\/[^/]+\/draft\/app\//;
const root = () => EMBEDDED.exec(window.location.pathname)?.[0] ?? "";
const here = () => appPath(root(), window.location.pathname, window.location.search, window.location.hash);
const framer = () => (typeof window !== "undefined" && window.parent !== window ? window.parent : null);
// The platform's `navigate` before the router runs waits for it.
let goInside: ((path: string) => void) | null = null;
let askedBeforeRouting: string | null = null;
// A file the platform brings before the app has signed in waits for it.
let takeInside: ((brought: Brought) => void) | null = null;
let broughtBeforeSigning: Brought | null = null;
const bridge = createBridge(
  () => ({ path: here(), title: document.title }),
  framer(),
  {
    go: (path) => {
      if (goInside) goInside(path);
      else askedBeforeRouting = path;
    },
    bring: (brought) => {
      if (takeInside) takeInside(brought);
      else broughtBeforeSigning = brought;
    },
    // PostHog failing to load is no fault of the app the person sees
    watch: (insights) => void analytics?.watch(insights).catch((error: unknown) => console.error("PostHog did not start", error)),
  },
  typeof document !== "undefined" ? frameOrigins(document) : [],
);

// The file the platform brought goes in as an import the person starts by hand would: uploaded for them alone, its
// columns matched by their headings to the fields the planner chose, carried out by the job process as them.
async function imported(org: Org, parts: AppParts, { file, entity, columns }: Brought): Promise<Job> {
  const module = [...parts.modules, ...parts.uses].find((name) => org.meta.modules[name]?.entities[entity]);
  if (!module) throw new Error(copy.embedded.noImport);
  const stored = await org.api.upload(file, [], "me");
  const seen = await org.api.importPreview(module, entity, stored.id);
  const mapping = Object.fromEntries(seen.columns.map((column) => [String(column.index), columns[column.header] ?? null]));
  return org.api.importStart(module, entity, stored.id, mapping);
}

const RESIZE_NOTICE = /^ResizeObserver loop/;

function listen(): void {
  window.addEventListener("message", (event) => bridge.connect(event));
  // "ResizeObserver loop …" only says the browser drew a layout change in the next frame; nothing failed
  window.addEventListener("error", (event) => {
    if (!RESIZE_NOTICE.test(event.message ?? "")) bridge.error(event.message, here());
  });
  window.addEventListener("unhandledrejection", (event) => bridge.error(String(event.reason), here()));
  new MutationObserver(() => bridge.title(document.title)).observe(document.head, { childList: true, subtree: true, characterData: true });
}

// The launch is traded while React still draws its first frame; what fails says so once the page asks for it.
if (typeof window !== "undefined" && EMBEDDED.test(window.location.pathname)) {
  if (framer()) stepsKeptByPlatform(window.history);
  listen();
  launchOnce().catch(() => undefined);
}

// The platform opens an app at one of its modules (`/m/{module}`): its first screen.
export function EmbeddedModule() {
  const org = useOrg();
  const { module = "" } = useParams();
  const start = moduleStart(org.meta, module);
  if (org.meta.modules[module]?.closed) return <Notice title={copy.access.closed} text={copy.access.closedAsk} />;
  return start ? <Navigate to={screenPath(org.root, module, start)} replace /> : <Notice title={copy.module.unknownScreen} />;
}

// The modules of the app the frame shows (`draft`: as its preview holds them).
const PartsContext = createContext<AppParts>({ modules: [], uses: [] });

// Where an app opens without a screen in its address: its first module's first screen.
export function EmbeddedStart() {
  const org = useOrg();
  const parts = useContext(PartsContext);
  const first = [...parts.modules, ...parts.uses].map((module) => [module, moduleStart(org.meta, module)] as const).find(([, start]) => start);
  return first ? <Navigate to={screenPath(org.root, first[0], first[1]!)} replace /> : <Notice title={copy.embedded.empty} />;
}

// the platform hears which feature a request used, where analytics are part of the build
const counted = (fetcher: Fetcher): Fetcher => analytics?.reportingUse(fetcher, ({ feature, entity }) => bridge.used(feature, entity, here())) ?? fetcher;

function Signed({ launched, draft }: { launched: Launched; draft: boolean }) {
  const slug = launched.organization.slug;
  const root = `/o/${slug}${draft ? "/draft" : ""}/app/${launched.app.id}`;
  const api = useMemo(
    () =>
      createApi(`/o/${slug}${draft ? "/draft" : ""}/api`, counted(bearerFetcher(session)), (): Record<string, string> => {
        const screen = SCREEN.exec(window.location.pathname);
        return screen ? { "X-Screen": `${screen[1]}/${screen[2]}` } : {};
      }),
    [slug, draft],
  );
  const [activity] = useState(() => createActivity(api.activityUrl, bearerTransport(session)));
  // the first meta came with the launch; every later load asks the runtime
  const handed = useRef(launched.meta ?? null);
  const meta = useLoad<Meta>(root, (signal) => {
    const first = handed.current;
    handed.current = null;
    return first ? Promise.resolve(first) : api.meta(signal);
  });
  const parts = (draft ? launched.draft : null) ?? launched.app;

  useEffect(() => flushOnLeave(activity), [activity]);
  useEffect(() => {
    activity.report({ type: "session.started", attrs: { slot: draft ? "draft" : "live", embedded: true, width: window.innerWidth, height: window.innerHeight } });
  }, [activity, draft]);
  const { data } = meta;
  const org = useMemo<Org | null>(() => (data ? { root, api, meta: data, report: activity.report } : null), [root, api, data, activity]);
  const toast = useToast();
  // a brought file's rows are in: the page is drawn anew
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!org) return;
    takeInside = (brought) =>
      void imported(org, parts, brought)
        .then(async (started) => {
          toast({ message: copy.exchange.started });
          // the person is on a page that does not know of the import: its job is followed, the page drawn anew
          const job = await untilEnded(org.api, started);
          if (!job) return;
          toast({ message: job.message ?? copy.exchange.started, ...(job.status === "done" ? {} : { tone: "danger" as const }) });
          setRound((current) => current + 1);
        })
        .catch((error: unknown) => toast({ message: messageOf(error), tone: "danger" }));
    if (broughtBeforeSigning) takeInside(broughtBeforeSigning);
    broughtBeforeSigning = null;
    return () => {
      takeInside = null;
    };
  }, [org, parts, toast]);
  if (!org) return meta.error ? <LoadProblem className="h-full" error={meta.error} onRetry={meta.reload} /> : null;
  return (
    <FramedName.Provider value={launched.app.name}>
      <AppFrame org={org} parts={parts}>
        <Outlet key={round} />
      </AppFrame>
    </FramedName.Provider>
  );
}

// One app's screens with what they share. The frame shows one module at a time; the platform's sidebar leads between
// modules. A module with more pages than fit as tabs lists them beside the page. Narrow, the screen has the whole
// width: the pages move into the place menu of the screen's bar (PageBar), and what a screen does into the strip at
// the bottom. Its screens write through a client that keeps the steps Ctrl+Z takes back (undo/), and the frame reads
// ahead what the person is about to open (prefetch.ts).
export function AppFrame({ org, parts, children }: { org: Org; parts: AppParts; children: ReactNode }) {
  const { pathname } = useLocation();
  const narrow = useNarrow();
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  const [undo] = useState(createUndo);
  const undone = useMemo(() => ({ ...org, api: undoable(org.api, org.meta, undo) }), [org, undo]);
  // steps of an app drawn before (the workshop's next post) take nothing back in this one
  useEffect(() => () => undo.clear(), [org, undo]);
  usePrefetch(org, parts);
  const [, module, screen] = SCREEN.exec(pathname.slice(org.root.length)) ?? [];
  // a canvas page lists its pages in its own frame (canvas/Canvas.tsx)
  const canvas = module !== undefined && screen !== undefined && org.meta.modules[module]?.screens[screen]?.kind === "canvas";
  const beside = !narrow && !canvas && module !== undefined && moduleSubpages(org.meta, module).length > MOST_TABS;
  useAccent(module === undefined ? null : (org.meta.modules[module]?.accent ?? null));
  return (
    <UndoProvider undo={undo}>
      <OrgContext.Provider value={undone}>
        <PartsContext.Provider value={parts}>
          <FootContext.Provider value={narrow ? foot : null}>
            <div className="flex h-full narrow:bg-surface-raised narrow:pt-[env(safe-area-inset-top)] narrow:pb-[env(safe-area-inset-bottom)]">
              {beside && <ModuleNavigation module={module} screen={screen} />}
              <main className={cn("flex min-w-0 flex-1 flex-col overflow-hidden bg-surface-raised", beside && "my-2 mr-2 rounded-panel shadow-raised")}>
                {children}
                {narrow && <FootStrip onStrip={setFoot} />}
              </main>
            </div>
          </FootContext.Provider>
        </PartsContext.Provider>
      </OrgContext.Provider>
    </UndoProvider>
  );
}

// The module's own colour on the page while it shows (index.css `[data-accent]`): on the page's root, so dialogs,
// menus and sheets drawn outside the frame have it too; set before the page is painted, so nothing flashes blue.
export function useAccent(accent: Accent | null) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (accent) root.dataset.accent = accent;
    else delete root.dataset.accent;
    return () => {
      delete root.dataset.accent;
    };
  }, [accent]);
}

// The frame of one app in the platform's app frame: only the app's own screens. A launch that
// fails, a page without a launch and a session that ran out each say so in a sentence; the
// platform opens the app anew.
export function Embedded({ draft }: { draft: boolean }) {
  const { org = "", app = "" } = useParams();
  const address = `/o/${org}${draft ? "/draft" : ""}/app/${app}`;
  const { pathname, search, hash } = useLocation();
  const [launch, setLaunch] = useState<Launch>({});
  const navigate = useNavigate();
  const step = useNavigationType() === NavigationType.Push;
  useEffect(() => bridge.location(appPath(address, pathname, search, hash), step), [address, pathname, search, hash, step]);
  // where the platform sends the frame (its sidebar, back and forward) its history holds already
  useEffect(() => {
    goInside = (path) => navigate(`${address}${path}`, { replace: true });
    if (askedBeforeRouting) goInside(askedBeforeRouting);
    askedBeforeRouting = null;
    return () => {
      goInside = null;
    };
  }, [navigate, address]);
  const ended = useSyncExternalStore(session.listen, () => session.ended);
  useEffect(() => {
    launchOnce().then(
      (launched) => setLaunch({ launched }),
      (error: unknown) => setLaunch({ error }),
    );
  }, []);
  if (ended) return <Notice className="h-full" title={copy.embedded.expired} text={copy.embedded.again} />;
  if (launch.error) return <Notice className="h-full" title={messageOf(launch.error)} text={copy.embedded.again} />;
  if (launch.launched === null) return <Notice className="h-full" title={copy.embedded.fromPlatform} />;
  if (!launch.launched) return null;
  if (launch.launched.organization.slug !== org) return <Notice className="h-full" title={copy.embedded.fromPlatform} />;
  return <Signed launched={launch.launched} draft={draft} />;
}
