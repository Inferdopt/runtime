// What was read lately, in this page's memory only (never in a browser store: OWASP ASVS 14.3.3), one cache per client
// of one launch, so another person, slot or launch never sees it. A screen opened again shows what was read before
// at once and asks again behind it; within FRESH_MS it does not ask at all (it was just read). What was only read ahead
// is asked again when the screen opens: the runtime logs a read the person looks at (a record's timeline says who
// viewed it) and leaves out what was read ahead (X-Purpose: prefetch).
export const KEPT_MS = 5 * 60_000;
export const FRESH_MS = 10_000;
export const MOST_KEPT = 300;
// what a screen whose reads cannot be told beforehand (its own code) read on its last visits, per address
const REMEMBERED_PER_PATH = 20;

export type Load<T> = (signal: AbortSignal) => Promise<T>;
type Entry = { data: unknown; at: number; ahead: boolean };
type Flight = { promise: Promise<unknown>; controller: AbortController; waiting: number; ahead: boolean };
type Asked = { signal?: AbortSignal; force?: boolean; prefetch?: boolean };

// the signals of prefetched reads: the client marks their requests and refuses every write under them
const prefetched = new WeakSet<AbortSignal>();
export const isPrefetch = (signal: AbortSignal | undefined): boolean => signal !== undefined && prefetched.has(signal);

export type ReadCache = ReturnType<typeof createCache>;

// `gone`: a refusal after which what was read must not show any longer (rights taken away, the record deleted).
export function createCache(gone: (error: unknown) => boolean, now: () => number = () => Date.now()) {
  const entries = new Map<string, Entry>();
  const flights = new Map<string, Flight>();
  const remembered = new Map<string, Map<string, Load<unknown>>>();
  let writes = 0;

  const peek = (key: string): Entry | undefined => {
    const entry = entries.get(key);
    if (entry && now() - entry.at < KEPT_MS) return entry;
    entries.delete(key);
    return undefined;
  };

  // entries stand in the order they were read, so the oldest go first
  const keep = (key: string, data: unknown, ahead: boolean) => {
    entries.delete(key);
    entries.set(key, { data, at: now(), ahead });
    for (const [oldest, entry] of entries) {
      if (entries.size <= MOST_KEPT && now() - entry.at < KEPT_MS) break;
      entries.delete(oldest);
    }
  };

  const fly = (key: string, load: Load<unknown>, prefetch: boolean): Flight => {
    const controller = new AbortController();
    if (prefetch) prefetched.add(controller.signal);
    const round = writes;
    const flight: Flight = { controller, waiting: 0, ahead: prefetch, promise: Promise.resolve() };
    flight.promise = load(controller.signal)
      .then(
        (data) => {
          // a read that began before a write may hold what the write replaced
          if (round === writes && flights.get(key) === flight) keep(key, data, prefetch);
          return data;
        },
        (error: unknown) => {
          if (gone(error)) entries.delete(key);
          throw error;
        },
      )
      .finally(() => {
        if (flights.get(key) === flight) flights.delete(key);
      });
    flights.set(key, flight);
    return flight;
  };

  // A request goes on while anyone waits for it; when the last one stops waiting it is cancelled.
  const join = <T>(key: string, flight: Flight, signal: AbortSignal | undefined): Promise<T> => {
    flight.waiting += 1;
    return new Promise<T>((resolve, reject) => {
      flight.promise.then((data) => resolve(data as T), reject);
      signal?.addEventListener(
        "abort",
        () => {
          reject(signal.reason);
          flight.waiting -= 1;
          if (flight.waiting > 0) return;
          if (flights.get(key) === flight) flights.delete(key);
          flight.controller.abort();
        },
        { once: true },
      );
    });
  };

  return {
    peek,
    // What `key` holds: what was read within FRESH_MS, else the request already under way for it, else a new one; for
    // a screen that opens, what was only read ahead does not count. `force` asks anew whatever is kept (a reload, a
    // step taken back).
    load<T>(key: string, load: Load<T>, { signal, force = false, prefetch = false }: Asked = {}): Promise<T> {
      if (signal?.aborted) return Promise.reject(signal.reason);
      const known = peek(key);
      if (!force && known && (prefetch || !known.ahead) && now() - known.at < FRESH_MS) return Promise.resolve(known.data as T);
      const going = flights.get(key);
      const flight = (!force && going && (prefetch || !going.ahead) && going) || fly(key, load, prefetch);
      return join<T>(key, flight, signal);
    },
    // Every write empties it: an action may change any module through its events.
    clear() {
      writes += 1;
      entries.clear();
      flights.clear();
    },
    wrote: () => writes > 0,
    busy: () => flights.size > 0,
    remember(path: string, key: string, load: Load<unknown>) {
      const reads = remembered.get(path) ?? new Map<string, Load<unknown>>();
      remembered.delete(path);
      remembered.set(path, reads);
      reads.delete(key);
      reads.set(key, load);
      if (reads.size > REMEMBERED_PER_PATH) reads.delete(reads.keys().next().value as string);
      if (remembered.size > MOST_KEPT) remembered.delete(remembered.keys().next().value as string);
    },
    remembered: (path: string): [string, Load<unknown>][] => [...(remembered.get(path) ?? [])],
  };
}
