import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useSearchParams, useInRouterContext } from "react-router";
import { RecordView } from "./RecordView";
import type { Api, Meta } from "../api";
import { OrgContext, type Org } from "../org";
import { Rereads } from "../lib/useLoad";
import { CreatingProvider } from "./creating";

// What a module's own screen reaches (docs/SCREENS.md): the runtime API of its slot, which signs every call with the
// signed-in person's session (the screen never sees it), what the runtime said about the modules, where the screen
// is, how wide its area is (`narrow`: the frame lays out for one column, a phone), and how to go elsewhere. The writes
// made through the SDK are counted among the rereads (lib/useLoad.ts), and so is another API (the live app gets a new
// one with each app the workshop posts), so every read loads again after one.
// `failed`: a read of the screen's own code was refused (the live preview tells it with the page's errors, so a figure
// never reads 0 without a word)
export type ScreenPlace = { api: Api; meta: Meta; root: string; module: string; screen: string; recordId?: string; width: number; narrow: boolean; go: (path: string) => void; failed?: (said: string) => void };
// `open`: a record in the shell's record view over the page (sdk/RecordView.tsx), `entity` as `module.entity` or the
// module's own
type Host = ScreenPlace & { changed: () => void; open: (entity: string, id: string) => void };

const HostContext = createContext<Host | null>(null);

// What an empty module's examples (frame/preview.tsx) give the parts that bring its first real record (canvas/places.tsx:
// a form, a file's import): the frame's own organization, so they write for real and never into the examples;
// `written`, which asks again whether the module holds records now; `shown`, which says such a part stands on the page
// (the line above leaves the way in to it then) and returns its end.
export type WayIn = { org: Org; written: () => void; shown: () => () => void };
export const WayInContext = createContext<WayIn | null>(null);

// `onWrite`: after each write through the SDK (an empty module's examples end with the first record, frame/preview.tsx)
export function ScreenHost({ place, onWrite, children }: { place: ScreenPlace; onWrite?: () => void; children: ReactNode }) {
  const [read, setRead] = useState({ api: place.api, writes: 0 });
  if (read.api !== place.api) setRead({ api: place.api, writes: read.writes + 1 });
  const rereads = useContext(Rereads);
  const changed = useCallback(() => {
    setRead((current) => ({ ...current, writes: current.writes + 1 }));
    onWrite?.();
  }, [onWrite]);
  const base = useMemo(() => ({ ...place, changed }), [place, changed]);
  // a record opens over the page: in the address where there is one (back closes it), else in the page's state; a
  // host inside another (a part among the examples) opens it in the outer one
  const parent = useContext(HostContext);
  const routed = useInRouterContext();
  const Opening = parent ? Inner : routed ? ByAddress : ByState;
  // the shell's own parts (a record, an action's dialog) read through the organization; the workshop's live app has
  // none, so the page's place stands in
  const org = useContext(OrgContext);
  const { root, api, meta } = place;
  const standIn = useMemo<Org | null>(() => (org ? null : { root, api, meta, report: () => {} }), [org, root, api, meta]);
  const drawn = (
    <Opening base={base}>
      <Rereads.Provider value={rereads + read.writes}>
        <CreatingProvider>{children}</CreatingProvider>
      </Rereads.Provider>
    </Opening>
  );
  return standIn ? <OrgContext.Provider value={standIn}>{drawn}</OrgContext.Provider> : drawn;
}

type Opening = { base: ScreenPlace & { changed: () => void }; children: ReactNode };

function Inner({ base, children }: Opening) {
  const { open } = useContext(HostContext)!;
  const host = useMemo(() => ({ ...base, open }), [base, open]);
  return <HostContext.Provider value={host}>{children}</HostContext.Provider>;
}

function ByState({ base, children }: Opening) {
  const [opened, setOpened] = useState<{ entity: string; id: string } | null>(null);
  const open = useCallback((entity: string, id: string) => setOpened({ entity, id }), []);
  const host = useMemo(() => ({ ...base, open }), [base, open]);
  return (
    <HostContext.Provider value={host}>
      {children}
      {opened && <RecordView entity={opened.entity} id={opened.id} onClose={() => setOpened(null)} />}
    </HostContext.Provider>
  );
}

// `?eintrag=<module>.<entity>.<id>`; the shell's own parts on the page (a list, a board, a record's references) link
// there too (org.tsx `recordPath`)
function ByAddress({ base, children }: Opening) {
  const [search] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const org = useContext(OrgContext);
  const at = useCallback((module: string, entity: string, id: string) => {
    const next = new URLSearchParams(search);
    next.set(OPENED_RECORD, `${module}.${entity}.${id}`);
    next.delete("tab");
    return `${pathname}?${next}`;
  }, [search, pathname]);
  const { module } = base;
  const open = useCallback((entity: string, id: string) => void navigate(at(...placeOf(module, entity), id)), [navigate, at, module]);
  const host = useMemo(() => ({ ...base, open }), [base, open]);
  const linking = useMemo<Org | null>(() => org && { ...org, openAt: at }, [org, at]);
  const [owner = "", entity = "", id] = (search.get(OPENED_RECORD) ?? "").split(".");
  const close = () => {
    const next = new URLSearchParams(search);
    next.delete(OPENED_RECORD);
    next.delete("tab");
    void navigate(`${pathname}${next.size ? `?${next}` : ""}`);
  };
  return (
    <OrgContext.Provider value={linking}>
      <HostContext.Provider value={host}>
        {children}
        {id && <RecordView entity={`${owner}.${entity}`} id={id} onClose={close} />}
      </HostContext.Provider>
    </OrgContext.Provider>
  );
}

const OPENED_RECORD = "eintrag";

// Whether this is drawn inside a page written as code: the shell's screens drawn there as its parts (sdk/Screens.tsx)
// leave the module's bar to the page around them.
export const useInPage = (): boolean => useContext(HostContext) !== null;

export function useHost(): Host {
  const host = useContext(HostContext);
  if (!host) throw new Error("A module's own screen is drawn only inside the shell (or renderScreen in its tests).");
  return host;
}

// `offers.offer` names another module's entity, `estimate` one of the screen's own module.
export function placeOf(module: string, entity: string): [string, string] {
  const [first = "", second] = entity.split(".");
  return second === undefined ? [module, first] : [first, second];
}
