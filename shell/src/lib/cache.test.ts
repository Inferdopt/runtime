import { describe, expect, it, vi } from "vitest";
import { ApiError, isGone } from "../api";
import { createCache, FRESH_MS, isPrefetch, KEPT_MS, MOST_KEPT } from "./cache";

function clocked() {
  let time = 0;
  const cache = createCache(isGone, () => time);
  return { cache, pass: (ms: number) => (time += ms) };
}

const answering = (data: unknown) => vi.fn(async () => data);

describe("the read cache", () => {
  it.each([
    ["not asked again while fresh", FRESH_MS - 1, 1],
    ["asked again once older than fresh", FRESH_MS, 2],
    ["asked again when forced", 0, 2],
  ])("is %s", async (_, after, asked) => {
    const { cache, pass } = clocked();
    const load = answering("Angebote");
    await cache.load("offers", load);
    pass(after);
    await expect(cache.load("offers", load, { force: after === 0 })).resolves.toBe("Angebote");
    expect(load).toHaveBeenCalledTimes(asked);
  });

  it("keeps what was read for five minutes, then forgets it", async () => {
    const { cache, pass } = clocked();
    await cache.load("offers", answering("Angebote"));
    pass(KEPT_MS - 1);
    expect(cache.peek("offers")?.data).toBe("Angebote");
    pass(1);
    expect(cache.peek("offers")).toBeUndefined();
  });

  it("keeps the newest MOST_KEPT reads, the oldest go first", async () => {
    const { cache, pass } = clocked();
    for (let at = 0; at <= MOST_KEPT; at++) {
      pass(1);
      await cache.load(`page:${at}`, answering(at));
    }
    expect(cache.peek("page:0")).toBeUndefined();
    expect(cache.peek("page:1")?.data).toBe(1);
    expect(cache.peek(`page:${MOST_KEPT}`)?.data).toBe(MOST_KEPT);
  });

  it.each([
    ["two screens", false, 1],
    ["a prefetch and then the click, which asks for real", true, 2],
  ])("makes one request for the same key asked twice at once by %s", async (_, ahead, asked) => {
    const { cache } = clocked();
    const load = answering("Angebote");
    const [first, second] = await Promise.all([cache.load("offers", load, { prefetch: ahead }), cache.load("offers", load)]);
    expect([first, second]).toEqual(["Angebote", "Angebote"]);
    expect(load).toHaveBeenCalledTimes(asked);
  });

  it("shows what was read ahead at once and asks for real when the screen opens, not when read ahead again", async () => {
    const { cache } = clocked();
    const load = answering("Angebote");
    await cache.load("offers", load, { prefetch: true });
    await cache.load("offers", load, { prefetch: true });
    expect([cache.peek("offers")?.data, load.mock.calls.length]).toEqual(["Angebote", 1]);
    await cache.load("offers", load);
    await cache.load("offers", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403, 404])("forgets a read refused with %i, so revoked rights show nothing", async (status) => {
    const { cache, pass } = clocked();
    await cache.load("offer:o1", answering({ id: "o1" }));
    pass(FRESH_MS);
    await expect(cache.load("offer:o1", () => Promise.reject(new ApiError(status, "forbidden", "Das darfst du nicht.")))).rejects.toMatchObject({ status });
    expect(cache.peek("offer:o1")).toBeUndefined();
  });

  it("keeps what it had when asking again fails otherwise", async () => {
    const { cache, pass } = clocked();
    await cache.load("offers", answering("Angebote"));
    pass(FRESH_MS);
    await expect(cache.load("offers", () => Promise.reject(new ApiError(500, "error", "kaputt")))).rejects.toMatchObject({ status: 500 });
    expect(cache.peek("offers")?.data).toBe("Angebote");
  });

  it("empties on a write and keeps nothing that was asked before it", async () => {
    const { cache } = clocked();
    await cache.load("offers", answering("vorher"));
    let answer: (data: string) => void = () => {};
    const slow = cache.load("totals", () => new Promise<string>((resolve) => (answer = resolve)));
    cache.clear();
    answer("vorher");
    await expect(slow).resolves.toBe("vorher");
    expect([cache.peek("offers"), cache.peek("totals"), cache.wrote()]).toEqual([undefined, undefined, true]);
  });

  it("cancels a request only when the last one waiting for it stops waiting", async () => {
    const { cache } = clocked();
    const signals: AbortSignal[] = [];
    const load = (signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<string>(() => {});
    };
    const [left, right] = [new AbortController(), new AbortController()];
    const first = cache.load("offers", load, { signal: left.signal });
    void cache.load("offers", load, { signal: right.signal }).catch(() => undefined);
    left.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    expect(signals[0]?.aborted).toBe(false);
    right.abort();
    expect(signals[0]?.aborted).toBe(true);
    expect(cache.busy()).toBe(false);
  });

  it("marks a prefetch's request, and only that one", async () => {
    const { cache } = clocked();
    const seen: boolean[] = [];
    const load = async (signal: AbortSignal) => seen.push(isPrefetch(signal));
    await cache.load("ahead", load, { prefetch: true });
    await cache.load("now", load);
    expect(seen).toEqual([true, false]);
  });

  it("remembers what an address read lately, newest last", () => {
    const { cache } = clocked();
    const load = answering(null);
    ["a", "b", "a"].forEach((key) => cache.remember("/app/m/plan/week", key, load));
    expect(cache.remembered("/app/m/plan/week").map(([key]) => key)).toEqual(["b", "a"]);
    expect(cache.remembered("/app/m/plan/month")).toEqual([]);
  });
});
