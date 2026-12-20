import { describe, expect, it } from "vitest";
import type { Fetcher } from "./api";
import { appPath, BRIDGE, bearerFetcher, bearerTransport, createBridge, createSession, exchange, FRAME_ORIGINS, frameOrigins, openUnsigned, SIGN_IN, signIn, stepsKeptByPlatform, takeLaunchToken, tokenArrives } from "./embedded";

const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });

function answering(...responses: Response[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher: Fetcher = (url, init) => {
    calls.push({ url, init });
    return Promise.resolve(responses[Math.min(calls.length, responses.length) - 1]!.clone());
  };
  return { fetcher, calls };
}

describe("the launch token", () => {
  it.each([
    ["#launch_token=abc", "abc", ""],
    ["#launch_token=abc&tab=2", "abc", "#tab=2"],
    ["#tab=2", null, "#tab=2"],
    ["", null, ""],
  ])("comes out of %j and leaves the rest", (hash, token, rest) => {
    expect(takeLaunchToken(hash)).toEqual({ token, rest });
  });

  it("waits in a frame for the platform to add it to the address, and does not wait outside one", async () => {
    const listeners = new Set<() => void>();
    const place = { location: { hash: "" }, addEventListener: (_: "hashchange", listener: () => void) => listeners.add(listener), removeEventListener: (_: "hashchange", listener: () => void) => listeners.delete(listener) };
    await expect(tokenArrives(place, false)).resolves.toBeNull();
    const arriving = tokenArrives(place, true);
    place.location.hash = "#tab=2";
    listeners.forEach((listener) => listener());
    place.location.hash = "#launch_token=jwt&tab=2";
    listeners.forEach((listener) => listener());
    await expect(arriving).resolves.toBe("jwt");
    expect(listeners.size).toBe(0);
  });

  it("is traded once for a session at core, with the meta of the slot the frame shows, never tried again", async () => {
    const { fetcher, calls } = answering(json(401, { error: { code: "unauthenticated", message: "Dieser Zugang gilt nicht." } }));
    await expect(exchange(fetcher, "jwt", "draft")).rejects.toMatchObject({ status: 401, message: "Dieser Zugang gilt nicht." });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/core/launch");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ token: "jwt", meta: "draft" });
  });
});

describe("an installation without sign-in", () => {
  const page = (content: string | null) => ({ querySelector: (selector: string) => (selector === `meta[name="${SIGN_IN}"]` && content !== null ? { getAttribute: () => content } : null) });

  it.each([
    ["none", "none"],
    [null, null],
  ])("says so in its page: %s", (content, said) => {
    expect(signIn(page(content))).toBe(said);
  });

  it("opens the app at its own address, with no token", async () => {
    const { fetcher, calls } = answering(json(200, { session: "none" }));
    await expect(openUnsigned(fetcher, "/o/musterfirma/app/a1")).resolves.toEqual({ session: "none" });
    expect(calls.map((call) => [call.url, call.init?.method])).toEqual([["/o/musterfirma/app/a1/launch", "POST"]]);
  });
});

describe("the session", () => {
  it("goes with every call as a bearer token and without cookies", async () => {
    const session = createSession();
    session.start("s1");
    const { fetcher, calls } = answering(json(200, {}));
    await bearerFetcher(session, fetcher)("/o/acme/api/meta", { headers: { "X-Screen": "offers/offers" } });
    const headers = new Headers(calls[0]!.init?.headers);
    expect(headers.get("authorization")).toBe("Bearer s1");
    expect(headers.get("x-screen")).toBe("offers/offers");
    expect(calls[0]!.init?.credentials).toBe("omit");
  });

  it("ends on the first 401 and tells whoever listens, once", async () => {
    const session = createSession();
    session.start("s1");
    let told = 0;
    session.listen(() => (told += 1));
    const { fetcher } = answering(json(401, { error: { code: "session_expired" } }));
    const call = bearerFetcher(session, fetcher);
    await call("/o/acme/api/meta");
    await call("/o/acme/api/meta");
    expect([session.ended, session.token, told]).toEqual([true, null, 1]);
  });

  it("reports steps with the session, and keeps a batch that did not arrive", async () => {
    const session = createSession();
    session.start("s1");
    const { fetcher, calls } = answering(json(204), json(503));
    const send = bearerTransport(session, fetcher);
    await expect(send("/o/acme/api/activity", "{}", true)).resolves.toBe(true);
    await expect(send("/o/acme/api/activity", "{}", false)).resolves.toBe(false);
    expect(new Headers(calls[0]!.init?.headers).get("authorization")).toBe("Bearer s1");
    expect(calls[0]!.init?.keepalive).toBe(true);
  });
});

const PLATFORM = "https://platform.inferdopt.example";

describe("the frame bridge", () => {
  it.each([
    ["a site that frames the app", "https://elsewhere.example"],
    ["the platform's address on another port", "https://platform.inferdopt.example:8443"],
    ["the platform's address without TLS", "http://platform.inferdopt.example"],
    ["a sandboxed frame without an origin", "null"],
  ])("lets no page but the platform's connect: not %s", (_, origin) => {
    const sent: unknown[] = [];
    const port = { postMessage: (message: unknown) => sent.push(message), addEventListener: () => undefined, start: () => undefined };
    const platform = {};
    const bridge = createBridge(() => ({ path: "/m/offers/offers", title: "Angebote" }), platform, { go: () => undefined }, [PLATFORM]);
    bridge.connect({ data: { ...BRIDGE, type: "connect" }, ports: [port], source: platform, origin });
    expect(sent).toEqual([]);
    bridge.connect({ data: { ...BRIDGE, type: "connect" }, ports: [port], source: platform, origin: PLATFORM });
    expect(sent).toHaveLength(1);
  });

  it.each([
    ["two origins", "https://a.example https://b.example", ["https://a.example", "https://b.example"]],
    ["none", "", []],
    ["no tag", null, []],
  ])("reads the platform's origins core wrote into the page: %s", (_, content, origins) => {
    const page = { querySelector: (selector: string) => (selector === `meta[name="${FRAME_ORIGINS}"]` && content !== null ? { getAttribute: () => content } : null) };
    expect(frameOrigins(page)).toEqual(origins);
  });

  it.each([
    ["/o/acme/app/a1/m/offers/offers", "?page=2", "", "/m/offers/offers?page=2"],
    ["/o/acme/app/a1", "", "#launch_token=x&tab=2", "/#tab=2"],
    ["/o/acme/app/a1/", "", "", "/"],
  ])("knows %s as a path inside the app", (pathname, search, hash, path) => {
    expect(appPath("/o/acme/app/a1", pathname, search, hash)).toBe(path);
  });

  it("answers the platform's connect with ready, then reports places, titles and errors", () => {
    const sent: unknown[] = [];
    const port = { postMessage: (message: unknown) => sent.push(message), addEventListener: () => undefined, start: () => undefined };
    let where = { path: "/m/offers/offers", title: "Angebote · Acme" };
    const platform = {};
    const bridge = createBridge(() => where, platform, { go: () => undefined }, [PLATFORM]);
    bridge.error("Kaputt vorher", "/m/offers/offers");
    bridge.connect({ data: { protocol: "jemand-anderes", version: 1, type: "connect" }, ports: [port], source: platform, origin: PLATFORM });
    expect(sent).toEqual([]);
    bridge.connect({ data: { ...BRIDGE, type: "connect" }, ports: [port], source: platform, origin: PLATFORM });
    bridge.location("/m/offers/offers", true);
    where = { path: "/m/customers/customers", title: "Kunden · Acme" };
    bridge.location(where.path, true);
    bridge.location("/m/customers/customers/c1", false);
    bridge.title(where.title);
    bridge.title(where.title);
    bridge.error("", "/m/customers/customers");
    expect(sent).toEqual([
      { ...BRIDGE, type: "ready", path: "/m/offers/offers", title: "Angebote · Acme" },
      { ...BRIDGE, type: "error", message: "Kaputt vorher", path: "/m/offers/offers" },
      { ...BRIDGE, type: "location", path: "/m/customers/customers", push: true },
      { ...BRIDGE, type: "location", path: "/m/customers/customers/c1", push: false },
      { ...BRIDGE, type: "title", title: "Kunden · Acme" },
      { ...BRIDGE, type: "error", message: "Unbekannter Fehler", path: "/m/customers/customers" },
    ]);
  });

  it("leaves the steps to the platform's history: a step in the frame replaces the frame's address", () => {
    const entries = ["/o/acme/app/a1/m/offers/offers"];
    const history = { pushState: (_: unknown, __: string, url?: string | URL | null) => void entries.push(String(url)), replaceState: (_: unknown, __: string, url?: string | URL | null) => void entries.splice(-1, 1, String(url)) };
    stepsKeptByPlatform(history);
    history.pushState(null, "", "/o/acme/app/a1/m/offers/offer/o1");
    expect(entries).toEqual(["/o/acme/app/a1/m/offers/offer/o1"]);
  });

  it.each([
    ["another frame of the page", {}],
    ["the app's own window, when nobody frames it", null],
  ])("lets nobody but the window that frames the app connect: not %s", (_, parent) => {
    const sent: unknown[] = [];
    const port = { postMessage: (message: unknown) => sent.push(message), addEventListener: () => undefined, start: () => undefined };
    const bridge = createBridge(() => ({ path: "/m/offers/offer/01a2", title: "Müller GmbH" }), parent, { go: () => undefined }, [PLATFORM]);
    bridge.connect({ data: { ...BRIDGE, type: "connect" }, ports: [port], source: {}, origin: PLATFORM });
    bridge.connect({ data: { ...BRIDGE, type: "connect" }, ports: [port], source: null, origin: PLATFORM });
    expect(sent).toEqual([]);
  });

  it.each([
    ["a place inside the app", { ...BRIDGE, type: "navigate", path: "/m/jobs/calendar?week=2026-W48" }, ["/m/jobs/calendar?week=2026-W48"]],
    ["another site", { ...BRIDGE, type: "navigate", path: "//elsewhere.example/m/jobs" }, []],
    ["an address that is no path", { ...BRIDGE, type: "navigate", path: "https://elsewhere.example/" }, []],
    ["another protocol", { protocol: "jemand-anderes", version: 1, type: "navigate", path: "/m/jobs" }, []],
    ["another version", { ...BRIDGE, version: 2, type: "navigate", path: "/m/jobs" }, []],
    ["a message it does not know", { ...BRIDGE, type: "pins", pins: [] }, []],
  ])("goes where the platform sends it on navigate: %s", (_, message, went) => {
    const listeners: ((event: { data: unknown }) => void)[] = [];
    const port = { postMessage: () => undefined, addEventListener: (_: "message", listener: (event: { data: unknown }) => void) => listeners.push(listener), start: () => undefined };
    const platform = {};
    const gone: string[] = [];
    const bridge = createBridge(() => ({ path: "/m/customers/customers", title: "Kunden" }), platform, { go: (path) => gone.push(path) }, [PLATFORM]);
    bridge.connect({ data: { ...BRIDGE, type: "connect" }, ports: [port], source: platform, origin: PLATFORM });
    listeners.forEach((listener) => listener({ data: message }));
    expect(gone).toEqual(went);
  });

  const SHEET = new File(["Kunde;Betrag\nHuber;12"], "buchungen.csv", { type: "text/csv" });
  it.each([
    ["a file with the fields of its columns", { ...BRIDGE, type: "import", file: SHEET, entity: "entry", columns: { Kunde: "customer", Betrag: 3 } }, [{ file: SHEET, entity: "entry", columns: { Kunde: "customer" } }]],
    ["something that is no file", { ...BRIDGE, type: "import", file: "Huber;12", entity: "entry", columns: {} }, []],
    ["a file without its entity", { ...BRIDGE, type: "import", file: SHEET, columns: {} }, []],
    ["another protocol", { protocol: "jemand-anderes", version: 1, type: "import", file: SHEET, entity: "entry", columns: {} }, []],
  ])("takes in what the platform brings on import: %s", (_, message, taken) => {
    const listeners: ((event: { data: unknown }) => void)[] = [];
    const port = { postMessage: () => undefined, addEventListener: (_: "message", listener: (event: { data: unknown }) => void) => listeners.push(listener), start: () => undefined };
    const platform = {};
    const brought: unknown[] = [];
    const bridge = createBridge(() => ({ path: "/", title: "App" }), platform, { go: () => undefined, bring: (file) => brought.push(file) }, [PLATFORM]);
    bridge.connect({ data: { ...BRIDGE, type: "connect" }, ports: [port], source: platform, origin: PLATFORM });
    listeners.forEach((listener) => listener({ data: message }));
    expect(brought).toEqual(taken);
  });
});

describe("what the person does", () => {
  const INSIGHTS = { token: "phc_x", api_host: `${PLATFORM}/relay`, distinct_id: "u1", session_id: "s1", organization_id: "o1", app_id: "a1" };
  it.each([
    ["the platform's relay", { ...BRIDGE, type: "insights", ...INSIGHTS, bundle: "ignored" }, [INSIGHTS]],
    ["with the app's name", { ...BRIDGE, type: "insights", ...INSIGHTS, app_name: "Warenwirtschaft" }, [{ ...INSIGHTS, app_name: "Warenwirtschaft" }]],
    ["with an empty name", { ...BRIDGE, type: "insights", ...INSIGHTS, app_name: "" }, [INSIGHTS]],
    ["a relay of another site", { ...BRIDGE, type: "insights", ...INSIGHTS, api_host: "https://elsewhere.example/relay" }, []],
    ["no address", { ...BRIDGE, type: "insights", ...INSIGHTS, api_host: "relay" }, []],
    ["without the session", { ...BRIDGE, type: "insights", ...INSIGHTS, session_id: "" }, []],
    ["analytics switched off", { ...BRIDGE, type: "insights_off" }, [null]],
  ])("sends it to PostHog as the platform says on insights: %s", (_, message, watched) => {
    const listeners: ((event: { data: unknown }) => void)[] = [];
    const port = { postMessage: () => undefined, addEventListener: (_: "message", listener: (event: { data: unknown }) => void) => listeners.push(listener), start: () => undefined };
    const platform = {};
    const seen: unknown[] = [];
    const bridge = createBridge(() => ({ path: "/", title: "App" }), platform, { go: () => undefined, watch: (insights) => seen.push(insights) }, [PLATFORM]);
    bridge.connect({ data: { ...BRIDGE, type: "connect" }, ports: [port], source: platform, origin: PLATFORM });
    listeners.forEach((listener) => listener({ data: message }));
    expect(seen).toEqual(watched);
  });

  it("tells the platform what was used once it is connected", () => {
    const sent: unknown[] = [];
    const port = { postMessage: (message: unknown) => sent.push(message), addEventListener: () => undefined, start: () => undefined };
    const platform = {};
    const bridge = createBridge(() => ({ path: "/m/offers/offers", title: "Angebote" }), platform, { go: () => undefined }, [PLATFORM]);
    bridge.used("record.created", "offers.offer", "/m/offers/offers");
    bridge.connect({ data: { ...BRIDGE, type: "connect" }, ports: [port], source: platform, origin: PLATFORM });
    bridge.used("action:send", null, "/m/offers/offer/01a2");
    expect(sent.slice(1)).toEqual([{ ...BRIDGE, type: "used", feature: "action:send", entity: null, path: "/m/offers/offer/01a2" }]);
  });
});
