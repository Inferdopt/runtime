// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, createApi, messageOf, type Api, type Fetcher } from "../api";
import { OrgContext } from "../org";
import { FRESH_MS } from "./cache";
import { useLoad } from "./useLoad";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const apiOf = (fetcher: Fetcher = async () => json({})) => createApi("/o/probe/api", fetcher);

type Loads = (signal: AbortSignal) => Promise<string>;

function Probe({ page, load }: { page: string; load: Loads }) {
  const { data, loading, error } = useLoad(page, load);
  return <output aria-label="Angebote">{[loading ? "lädt" : "", data ?? "", error ? messageOf(error) : ""].filter(Boolean).join(" · ")}</output>;
}

const shown = () => screen.getByRole("status", { name: "Angebote" }).textContent;
const inApp = (api: Api | null, load: Loads, page = "offers") => (api ? <OrgContext.Provider value={{ root: "/app", api, meta: {} as never, report: () => {} }}><Probe page={page} load={load} /></OrgContext.Provider> : <Probe page={page} load={load} />);
const drawIn = (api: Api | null, load: Loads) => render(inApp(api, load));
const settle = () => act(async () => {});

describe("a read inside an app", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows what was read before at once and does not ask again while it is fresh", async () => {
    const api = apiOf();
    await api.cache.load("offers", async () => "Angebote");
    const load = vi.fn(async () => "neu");
    drawIn(api, load);
    expect(shown()).toBe("Angebote");
    await settle();
    expect(load).not.toHaveBeenCalled();
  });

  it("shows what was read before at once and asks again behind it", async () => {
    const api = apiOf();
    await api.cache.load("offers", async () => "Angebote");
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + FRESH_MS);
    let answer: (data: string) => void = () => {};
    drawIn(api, () => new Promise((resolve) => (answer = resolve)));
    expect(shown()).toBe("Angebote");
    await act(async () => answer("Angebote und Aufträge"));
    expect(shown()).toBe("Angebote und Aufträge");
  });

  it("shows the refusal and nothing of what it had when the rights were taken away", async () => {
    const api = apiOf();
    await api.cache.load("offers", async () => "Angebote");
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + FRESH_MS);
    drawIn(api, () => Promise.reject(new ApiError(403, "forbidden", "Das darfst du nicht.")));
    await settle();
    expect(shown()).toBe("Das darfst du nicht.");
    expect(api.cache.peek("offers")).toBeUndefined();
  });

  it("never shows one launch's reads in another's", async () => {
    const [live, draft] = [apiOf(), createApi("/o/probe/draft/api", async () => json({}))];
    await live.cache.load("offers", async () => "Angebote im Betrieb");
    drawIn(draft, () => new Promise(() => {}));
    expect(shown()).toBe("lädt");
  });

  it("asks again after a write, whatever it read before", async () => {
    const api = apiOf();
    await api.cache.load("offers", async () => "vorher");
    await api.create("offers", "offer", { title: "Neu" });
    const load = vi.fn(async () => "nachher");
    drawIn(api, load);
    expect(shown()).toBe("lädt");
    await settle();
    expect(shown()).toBe("nachher");
  });

  it("keeps the last page while the next one loads", async () => {
    const api = apiOf();
    const { rerender } = drawIn(api, async () => "Seite 1");
    await settle();
    rerender(inApp(api, () => new Promise(() => {}), "offers?page=2"));
    expect(shown()).toBe("lädt · Seite 1");
  });

  it("keeps nothing outside an app", async () => {
    const load = vi.fn(async () => "Angebote");
    drawIn(null, load).unmount();
    drawIn(null, load);
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("writes nothing into the browser's stores", async () => {
    const stored = vi.spyOn(Storage.prototype, "setItem");
    const api = apiOf(async () => json({ items: [], total: 0 }));
    drawIn(api, async () => "Angebote");
    await settle();
    await api.list("offers", "offer");
    await api.create("offers", "offer", {});
    expect(stored).not.toHaveBeenCalled();
    expect(window.sessionStorage.length).toBe(0);
    expect("caches" in globalThis ? await caches.keys() : []).toEqual([]);
  });
});
