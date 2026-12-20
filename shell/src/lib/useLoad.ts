import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { isAbort, isGone } from "../api";
import { OrgContext } from "../org";
import type { Load, ReadCache } from "./cache";

type Settled<T> = { key: string; data?: T; error?: unknown };

// What a screen reads, by the key it is kept under: built in one place for the screen and its prefetch (screens/reads.ts).
export type Read<T> = readonly [key: string, load: Load<T>];

// Counts the steps taken back (undo/) and a module's own screen's writes (sdk/host.tsx): each one makes every read
// below it load again.
export const Rereads = createContext(0);

// Loads what `key` names and loads again when the key changes; the request of an older key is cancelled, and what it
// still brings (a load that does not listen to its signal) is dropped. The last data stays on screen while the next
// loads, so lists do not blink between pages. Inside an app (the client's cache, lib/cache.ts) what was read before
// under the key shows at once and is asked again behind it.
export function useLoad<T>(key: string, load: Load<T>) {
  const cache: ReadCache | undefined = useContext(OrgContext)?.api.cache;
  const [settled, setSettled] = useState<Settled<T>>({ key: "" });
  const [round, setRound] = useState(0);
  const rereads = useContext(Rereads);
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });
  const wanted = `${rereads}:${round}:${key}`;
  const asked = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // the same key wanted again (reload, a step taken back, a write) is asked anew, whatever is kept
    const force = asked.current === key;
    asked.current = key;
    const loading = cache ? cache.load(key, latest.current, { signal: controller.signal, force }) : latest.current(controller.signal);
    loading.then(
      (data) => {
        if (!controller.signal.aborted) setSettled({ key: wanted, data });
      },
      (error: unknown) => {
        if (!isAbort(error) && !controller.signal.aborted) setSettled((current) => ({ key: wanted, data: isGone(error) ? undefined : current.data, error }));
      },
    );
    return () => controller.abort();
  }, [wanted, key, cache]);

  const reload = useCallback(() => setRound((current) => current + 1), []);
  const set = useCallback((data: T) => setSettled((current) => ({ ...current, data })), []);
  const kept = settled.key === wanted ? undefined : cache?.peek(key);
  return {
    data: kept ? (kept.data as T) : settled.data,
    error: settled.key === wanted ? settled.error : undefined,
    loading: settled.key !== wanted && !kept,
    reload,
    set,
  };
}
