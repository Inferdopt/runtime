import { useEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router";
import type { AppParts } from "../embedded";
import { readsNothing } from "../lib/screens";
import { NEW_RECORD, screenPath, type Org } from "../org";
import { predicted, type Fetch } from "../screens/reads";
import { NARROW_PX, WIDE_PX } from "../ui/width";

// A pointer resting this long on a link means the person is about to open it.
export const HOVER_MS = 60;
export const MOST_PREFETCHES = 2;
// without requestIdleCallback (Safari), how long the warming up waits for a quiet moment
const IDLE_FALLBACK_MS = 300;
const SCREEN_PATH = /^\/m\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/;

// Reads into the client's cache what the screen at `path` reads as it opens: the standard screens' reads built as
// the screens build them (screens/reads.ts), a module's own screen's what it read on its last visits. Nothing but
// reads: no screen is drawn, nothing reported, the address and the title stay.
export async function prefetch(org: Org, path: string): Promise<void> {
  const url = new URL(path, window.location.origin);
  const [, module = "", name = "", id] = SCREEN_PATH.exec(url.pathname.slice(org.root.length)) ?? [];
  const found = org.meta.modules[module];
  const screen = found?.screens[name];
  const { cache } = org.api;
  // a module without a record of the person's shows examples, which are not read from the runtime (preview.tsx)
  const examples = found?.has_records === false && !cache.wrote();
  if (!found || !screen || found.closed || found.state !== "ok" || readsNothing(found, screen) || examples || id === NEW_RECORD) return;
  const fetch: Fetch = ([key, load]) => cache.load(key, load, { prefetch: true });
  const width = window.innerWidth;
  const at = { api: org.api, meta: org.meta, module, name, screen, id: id && decodeURIComponent(id), search: url.searchParams, narrow: width < NARROW_PX, wide: width >= WIDE_PX };
  await Promise.allSettled([predicted(at, fetch), ...cache.remembered(url.pathname).map(fetch)]);
}

// At most MOST_PREFETCHES at a time. What the person is about to open goes first, and only the newest such wish
// waits for room; the warming up goes one screen at a time while nothing else is asked, and ends when the person
// starts working.
export function createPrefetcher(run: (path: string) => Promise<unknown>) {
  let wanted: string | null = null;
  let warming: string[] = [];
  const flying = new Set<string>();
  const next = () => {
    while (flying.size < MOST_PREFETCHES) {
      const path = wanted ?? (flying.size ? undefined : warming.shift());
      if (path === undefined) return;
      if (path === wanted) wanted = null;
      if (flying.has(path)) continue;
      flying.add(path);
      void run(path)
        .catch(() => undefined)
        .finally(() => {
          flying.delete(path);
          next();
        });
    }
  };
  return {
    want(path: string) {
      warming = [];
      wanted = path;
      next();
    },
    warm(paths: string[]) {
      warming = [...paths];
      next();
    },
    stop() {
      wanted = null;
      warming = [];
    },
  };
}

// The address of a link that leads to a screen of the app, else null.
function screenLink(target: EventTarget | null, root: string): string | null {
  const link = target instanceof Element ? target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement) || link.origin !== window.location.origin || link.target === "_blank" || link.hasAttribute("download")) return null;
  return link.pathname.startsWith(`${root}/m/`) ? `${link.pathname}${link.search}` : null;
}

// A person about to open a link: the pointer rests on it, it takes the focus, it is pressed. Never what merely shows.
export function listenForIntent(document: Document, root: string, want: (path: string) => void): () => void {
  let hovered: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = (event: Event) => {
    const path = screenLink(event.target, root);
    if (path === hovered) return;
    clearTimeout(timer);
    hovered = path;
    if (path) timer = setTimeout(() => want(path), HOVER_MS);
  };
  const out = (event: Event) => {
    if ((event as MouseEvent).relatedTarget) return;
    clearTimeout(timer);
    hovered = null;
  };
  const now = (event: Event) => {
    const path = screenLink(event.target, root);
    if (!path) return;
    clearTimeout(timer);
    want(path);
  };
  const listeners: [string, (event: Event) => void][] = [["mouseover", over], ["mouseout", out], ["focusin", now], ["pointerdown", now]];
  listeners.forEach(([type, listener]) => document.addEventListener(type, listener));
  return () => {
    clearTimeout(timer);
    listeners.forEach(([type, listener]) => document.removeEventListener(type, listener));
  };
}

// Once the first screen has read what it shows, at a moment the browser has nothing else to do.
function whenQuiet(busy: () => boolean, then: () => void): () => void {
  let cancelled = false;
  const idle = (step: () => void) => (typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(step) : window.setTimeout(step, IDLE_FALLBACK_MS));
  const look = () => {
    if (cancelled) return;
    if (busy()) idle(look);
    else then();
  };
  idle(look);
  return () => {
    cancelled = true;
  };
}

// The frame reads ahead: what a link the person is about to open leads to, and once the first screen stands, the
// screens of the app's navigation.
export function usePrefetch(org: Org, parts: AppParts) {
  const shown = useRef(parts);
  useEffect(() => {
    shown.current = parts;
  });
  const prefetcher = useMemo(() => createPrefetcher((path) => prefetch(org, path)), [org]);
  const { pathname, search } = useLocation();
  useEffect(() => () => prefetcher.stop(), [prefetcher, pathname, search]);
  useEffect(() => listenForIntent(document, org.root, prefetcher.want), [prefetcher, org.root]);
  useEffect(
    () =>
      whenQuiet(org.api.cache.busy, () => {
        const modules = [...shown.current.modules, ...shown.current.uses];
        const items = org.meta.navigation.flatMap((group) => group.items).filter((item) => modules.includes(item.module));
        prefetcher.warm(items.map((item) => screenPath(org.root, item.module, item.screen)));
      }),
    [prefetcher, org],
  );
}
