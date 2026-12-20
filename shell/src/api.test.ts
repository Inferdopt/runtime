import { describe, expect, it } from "vitest";
import { ApiError, createApi, messageOf, request, type Fetcher } from "./api";

const NO_WAIT = [0, 0, 0];
const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });

function answering(...responses: (Response | Error)[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher: Fetcher = (url, init) => {
    calls.push({ url, init });
    const next = responses[Math.min(calls.length, responses.length) - 1] as Response | Error;
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next.clone());
  };
  return { fetcher, calls };
}

describe("request", () => {
  it.each([502, 503, 504])("tries a read again after %i, so a publish goes unnoticed", async (status) => {
    const { fetcher, calls } = answering(json(status), json(status), json(200, { ok: true }));
    await expect(request(fetcher, "GET", "/x", {}, NO_WAIT)).resolves.toEqual({ ok: true });
    expect(calls).toHaveLength(3);
  });

  it.each([502, 503])("tries a write again after %i, which never reached the runtime", async (status) => {
    const { fetcher, calls } = answering(json(status), json(200, { id: "1" }));
    await expect(request(fetcher, "POST", "/x", { body: {} }, NO_WAIT)).resolves.toEqual({ id: "1" });
    expect(calls).toHaveLength(2);
  });

  it("does not repeat a write after 504, which may have arrived", async () => {
    const { fetcher, calls } = answering(json(504));
    await expect(request(fetcher, "POST", "/x", { body: {} }, NO_WAIT)).rejects.toMatchObject({ status: 504, message: "Wir sind gerade nicht erreichbar. Versuch es gleich noch mal." });
    expect(calls).toHaveLength(1);
  });

  it("gives up when the runtime stays away", async () => {
    const { fetcher, calls } = answering(json(503));
    await expect(request(fetcher, "GET", "/x", {}, NO_WAIT)).rejects.toMatchObject({ status: 503 });
    expect(calls).toHaveLength(NO_WAIT.length + 1);
  });

  it("tries a read again when the network fails, and says so in German when it keeps failing", async () => {
    const lost = answering(new TypeError("failed"), json(200, [1]));
    await expect(request(lost.fetcher, "GET", "/x", {}, NO_WAIT)).resolves.toEqual([1]);
    const gone = answering(new TypeError("failed"));
    await expect(request(gone.fetcher, "POST", "/x", { body: {} }, NO_WAIT)).rejects.toMatchObject({ code: "offline", message: "Keine Verbindung. Prüf dein Internet und versuch es noch mal." });
    expect(gone.calls).toHaveLength(1);
  });

  it("carries the server's message and field", async () => {
    const { fetcher } = answering(json(422, { error: { code: "invalid", message: "Bitte gib einen Namen an.", field: "name" } }));
    const error = await request(fetcher, "POST", "/x", { body: {} }, NO_WAIT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 422, code: "invalid", message: "Bitte gib einen Namen an.", field: "name" });
    expect(messageOf(error)).toBe("Bitte gib einen Namen an.");
  });

  it.each([
    [403, "Das darfst du nicht."],
    [404, "Das gibt es nicht mehr, oder du darfst es nicht sehen."],
    [500, "Da ist bei uns etwas schiefgegangen. Versuch es gleich noch mal."],
    [418, "Das hat nicht geklappt. Versuch es noch mal."],
  ])("falls back to a German sentence for %i without a body", async (status, message) => {
    const { fetcher } = answering(json(status));
    await expect(request(fetcher, "GET", "/x", {}, NO_WAIT)).rejects.toMatchObject({ message });
  });

  it("stops when the request is cancelled", async () => {
    const controller = new AbortController();
    const fetcher: Fetcher = () => {
      controller.abort();
      return Promise.reject(new DOMException("aborted", "AbortError"));
    };
    await expect(request(fetcher, "GET", "/x", { signal: controller.signal }, NO_WAIT)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("answers nothing for 204", async () => {
    const { fetcher } = answering(json(204));
    await expect(request(fetcher, "DELETE", "/x", {}, NO_WAIT)).resolves.toBeUndefined();
  });
});

describe("the client", () => {
  it("lists with where as JSON and leaves out what is empty", async () => {
    const { fetcher, calls } = answering(json(200, { items: [], total: 0 }));
    await createApi("/o/sandbox/api", fetcher).list("offers", "offer", { q: "", where: { status: "sent" }, sort: "-total", limit: 12, offset: 0 });
    const url = new URL(calls[0]!.url, "http://x");
    expect(url.pathname).toBe("/o/sandbox/api/data/offers/offer");
    expect(Object.fromEntries(url.searchParams)).toEqual({ where: '{"status":"sent"}', sort: "-total", limit: "12", offset: "0" });
  });

  it("runs an action on a record with its params", async () => {
    const { fetcher, calls } = answering(json(200, { record: null, message: "Angebot gesendet." }));
    await createApi("/o/sandbox/draft/api", fetcher).runAction("offers", "send_offer", "o1", { message: "Hallo" });
    expect(calls[0]!.url).toBe("/o/sandbox/draft/api/actions/offers/send_offer");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ record_id: "o1", params: { message: "Hallo" } });
  });

  it("asks for a record's files by what they are about", async () => {
    const { fetcher, calls } = answering(json(200, []));
    await createApi("/o/sandbox/api", fetcher).documents({ entity: "offers.offer", id: "o1" });
    expect(calls[0]!.url).toBe("/o/sandbox/api/documents?about=offers.offer%3Ao1");
  });

  it("reads a module's own screens as text through the same fetcher, so the session goes with it", async () => {
    const { fetcher, calls } = answering(new Response("export const Plan = () => null;", { status: 200 }));
    const code = await createApi("/o/sandbox/api", fetcher, () => ({ "X-Screen": "dispatch/board" })).bundle("dispatch", "p1");
    expect(code).toBe("export const Plan = () => null;");
    expect(calls[0]!.url).toBe("/o/sandbox/api/ui/dispatch?package=p1");
    expect(calls[0]!.init?.headers).toEqual({ "X-Screen": "dispatch/board" });
    const missing = answering(json(404, { error: { code: "not_found", message: "Diese Adresse gibt es nicht." } }));
    await expect(createApi("/o/sandbox/api", missing.fetcher).bundle("dispatch", "p1")).rejects.toThrowError("Diese Adresse gibt es nicht.");
  });
});

describe("links", () => {
  it("asks core once for every address wanted at the same moment and keeps each until shortly before it runs out", async () => {
    const until = new Date(Date.now() + 60_000).toISOString();
    const minted = { links: { "/api/files/a": "/o/x/api/files/a?link=1", "/api/files/b/thumbnail": "/o/x/api/files/b/thumbnail?link=2" }, expires_at: until };
    const { fetcher, calls } = answering(json(200, minted));
    const api = createApi("/o/x/api", fetcher);
    const [first, second] = await Promise.all([api.link("/api/files/a"), api.link("/api/files/b/thumbnail")]);
    expect([first.url, second.url]).toEqual(["/o/x/api/files/a?link=1", "/o/x/api/files/b/thumbnail?link=2"]);
    expect(calls.map((call) => [call.url, JSON.parse(String(call.init?.body))])).toEqual([["/o/x/links", { paths: ["/api/files/a", "/api/files/b/thumbnail"] }]]);
    await api.link("/api/files/a");
    expect(calls).toHaveLength(1);
  });

  it("asks again for a link that is about to run out", async () => {
    const soon = { links: { "/api/files/a": "/o/x/api/files/a?link=1" }, expires_at: new Date(Date.now() + 5_000).toISOString() };
    const { fetcher, calls } = answering(json(200, soon), json(200, { ...soon, links: { "/api/files/a": "/o/x/api/files/a?link=2" } }));
    const api = createApi("/o/x/api", fetcher);
    await api.link("/api/files/a");
    await expect(api.link("/api/files/a")).resolves.toMatchObject({ url: "/o/x/api/files/a?link=2" });
    expect(calls).toHaveLength(2);
  });
});

// A runtime that answers a batch line by line, as the test says.
function batching(answer: (url: string, init?: RequestInit) => Response | undefined = () => undefined) {
  const calls: { url: string; init?: RequestInit }[] = [];
  let push: (line: { i: number; status: number; body: unknown }) => void = () => {};
  let end: () => void = () => {};
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, init });
    const answered = answer(url, init);
    if (answered) return answered;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (line) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`));
        end = () => controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
  };
  return { fetcher, calls, push: (line: { i: number; status: number; body: unknown }) => push(line), end: () => end(), asked: (at = 0) => JSON.parse(String(calls[at]?.init?.body)) as { requests: { path: string }[] } };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("reads of one moment", () => {
  it("go as one request, each answered as its line arrives", async () => {
    const runtime = batching();
    const api = createApi("/o/x/api", runtime.fetcher);
    const answered: string[] = [];
    const offers = api.list("offers", "offer", { limit: 50 }).then((page) => answered.push(`offers:${page.total}`));
    const offer = api.get("offers", "offer", "o1").then((record) => answered.push(`offer:${record.id}`));
    await tick();
    expect(runtime.calls.map((call) => [call.url, call.init?.method])).toEqual([["/o/x/api/batch", "POST"]]);
    expect(runtime.asked().requests).toEqual([{ path: "/data/offers/offer?limit=50" }, { path: "/data/offers/offer/o1" }]);
    runtime.push({ i: 1, status: 200, body: { id: "o1" } });
    await offer;
    expect(answered).toEqual(["offer:o1"]);
    runtime.push({ i: 0, status: 200, body: { items: [], total: 3 } });
    runtime.end();
    await offers;
    expect(answered).toEqual(["offer:o1", "offers:3"]);
  });

  it("refuse one read alone, with the sentence it would have had alone", async () => {
    const runtime = batching();
    const api = createApi("/o/x/api", runtime.fetcher);
    const reads = Promise.allSettled([api.get("offers", "offer", "o1"), api.get("offers", "offer", "o2")]);
    await tick();
    runtime.push({ i: 0, status: 403, body: { error: { code: "forbidden", message: "Das darfst du nicht." } } });
    runtime.push({ i: 1, status: 200, body: { id: "o2" } });
    runtime.end();
    const [refused, read] = await reads;
    expect(refused).toMatchObject({ status: "rejected", reason: { status: 403, message: "Das darfst du nicht." } });
    expect(refused.status === "rejected" && refused.reason).toBeInstanceOf(ApiError);
    expect(read).toMatchObject({ status: "fulfilled", value: { id: "o2" } });
  });

  it.each([404, 405])("go one by one from a runtime that answers %i to a batch, from then on", async (status) => {
    const runtime = batching((url) => (url.endsWith("/batch") ? json(status) : json(200, { id: url.split("/").pop() })));
    const api = createApi("/o/x/api", runtime.fetcher);
    await expect(Promise.all([api.get("offers", "offer", "o1"), api.get("offers", "offer", "o2")])).resolves.toEqual([{ id: "o1" }, { id: "o2" }]);
    await Promise.all([api.get("offers", "offer", "o3"), api.get("offers", "offer", "o4")]);
    expect(runtime.calls.map((call) => call.url.split("/api")[1])).toEqual(["/batch", "/data/offers/offer/o1", "/data/offers/offer/o2", "/data/offers/offer/o3", "/data/offers/offer/o4"]);
  });

  it("drop the read whose caller stops waiting and answer the others; nobody waiting ends the request", async () => {
    const runtime = batching();
    const api = createApi("/o/x/api", runtime.fetcher);
    const [left, right] = [new AbortController(), new AbortController()];
    const first = api.get("offers", "offer", "o1", left.signal);
    const second = api.get("offers", "offer", "o2", right.signal);
    await tick();
    left.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    runtime.push({ i: 0, status: 200, body: { id: "o1" } });
    runtime.push({ i: 1, status: 200, body: { id: "o2" } });
    await expect(second).resolves.toEqual({ id: "o2" });
    const [one, two] = [new AbortController(), new AbortController()];
    void api.get("offers", "offer", "o4", one.signal).catch(() => undefined);
    void api.get("offers", "offer", "o5", two.signal).catch(() => undefined);
    await tick();
    one.abort();
    two.abort();
    expect(runtime.calls.at(-1)?.init?.signal?.aborted).toBe(true);
  });

  it.each([
    ["one read alone goes as before", 1, ["/data/offers/offer/o0"]],
    ["more than twenty go twenty at a time", 25, ["/batch", "/batch"]],
  ])("%s", async (_, count, urls) => {
    const runtime = batching((url) => (url.endsWith("/batch") ? undefined : json(200, { id: "o0" })));
    const api = createApi("/o/x/api", runtime.fetcher);
    Array.from({ length: count }, (__, at) => void api.get("offers", "offer", `o${at}`).catch(() => undefined));
    await tick();
    expect(runtime.calls.map((call) => call.url.split("/api")[1])).toEqual(urls);
    if (count > 1) expect([runtime.asked(0).requests.length, runtime.asked(1).requests.length]).toEqual([20, 5]);
  });

  it("try the batch again while the runtime restarts, it only reads", async () => {
    let restarting = true;
    const runtime = batching((url) => (url.endsWith("/batch") && restarting ? ((restarting = false), json(503)) : undefined));
    const api = createApi("/o/x/api", runtime.fetcher);
    const reads = Promise.all([api.get("offers", "offer", "o1"), api.get("offers", "offer", "o2")]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    runtime.push({ i: 0, status: 200, body: { id: "o1" } });
    runtime.push({ i: 1, status: 200, body: { id: "o2" } });
    runtime.end();
    await expect(reads).resolves.toEqual([{ id: "o1" }, { id: "o2" }]);
    expect(runtime.calls).toHaveLength(2);
  });
});

describe("what was read", () => {
  it.each([
    ["a new record", (api: ReturnType<typeof createApi>) => api.create("offers", "offer", {}), false],
    ["a button", (api: ReturnType<typeof createApi>) => api.runAction("offers", "send", "o1", {}), false],
    ["a deletion", (api: ReturnType<typeof createApi>) => api.remove("offers", "offer", "o1"), false],
    ["figures", (api: ReturnType<typeof createApi>) => api.aggregate("offers", "offer", { metrics: [{ op: "count" }] }), true],
    ["a form as it would be saved", (api: ReturnType<typeof createApi>) => api.preview("offers", "offer", {}), true],
    ["what a button would do", (api: ReturnType<typeof createApi>) => api.previewAction("offers", "send", "o1"), true],
  ])("is forgotten after %s unless it only reads", async (_, step, kept) => {
    const api = createApi("/o/x/api", answering(json(200, {})).fetcher);
    await api.cache.load("offers", async () => "Angebote");
    await step(api);
    expect(api.cache.peek("offers") !== undefined).toBe(kept);
  });
});

describe("a prefetch", () => {
  it("says so to the runtime and may read figures", async () => {
    const { fetcher, calls } = answering(json(200, { rows: [] }));
    const api = createApi("/o/x/api", fetcher, () => ({ "X-Screen": "offers/list" }));
    await api.cache.load("figures", (signal) => api.aggregate("offers", "offer", { metrics: [{ op: "count" }] }, signal), { prefetch: true });
    expect(calls[0]?.init?.headers).toMatchObject({ "X-Purpose": "prefetch", "X-Screen": "offers/list" });
  });

  it("cannot send anything that is not a read", async () => {
    const { fetcher, calls } = answering(json(200, {}));
    const api = createApi("/o/x/api", fetcher);
    await expect(api.cache.load("form", (signal) => api.preview("offers", "offer", {}, undefined, signal), { prefetch: true })).rejects.toThrow("A prefetch only reads");
    expect(calls).toHaveLength(0);
  });

  it("never runs a module's own route, which may write even on GET", async () => {
    const { fetcher, calls } = answering(json(200, {}));
    const api = createApi("/o/x/api", fetcher);
    await expect(api.cache.load("route:visits/mine", (signal) => api.moduleGet("visits", "/mine", signal), { prefetch: true })).rejects.toThrow("A prefetch only reads");
    expect(calls).toHaveLength(0);
  });
});
