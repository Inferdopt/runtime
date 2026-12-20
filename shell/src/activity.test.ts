import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActivity, subject, type Transport } from "./activity";

type Batch = { session: string; events: { type: string; time: string; module?: string }[] };

function recording(arrives: () => boolean = () => true) {
  const sent: { url: string; batch: Batch; leaving: boolean }[] = [];
  const transport: Transport = (url, body, leaving) => {
    sent.push({ url, batch: JSON.parse(body) as Batch, leaving });
    return arrives();
  };
  return { sent, transport };
}

describe("activity", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("collects steps and sends them together after a moment, under one session", async () => {
    const { sent, transport } = recording();
    const activity = createActivity("/o/sandbox/api/activity", transport, "s-1");
    activity.report({ type: "session.started" });
    activity.report({ type: "screen.opened", module: "offers", screen: "offer", objects: [subject("offers.offer", "o1")] });
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(4000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ url: "/o/sandbox/api/activity", leaving: false, batch: { session: "s-1" } });
    expect(sent[0]!.batch.events.map((event) => event.type)).toEqual(["session.started", "screen.opened"]);
    expect(sent[0]!.batch.events[1]).toMatchObject({ module: "offers", screen: "offer", objects: [{ entity: "offers.offer", id: "o1", role: "subject" }] });
    expect(Date.parse(sent[0]!.batch.events[0]!.time)).not.toBeNaN();
  });

  it("sends at once when twenty steps wait", async () => {
    const { sent, transport } = recording();
    const activity = createActivity("/a", transport);
    for (let step = 0; step < 20; step++) activity.report({ type: "nav.clicked" });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.batch.events).toHaveLength(20);
  });

  it("sends what waits as a beacon when the page goes away", async () => {
    const { sent, transport } = recording();
    const activity = createActivity("/a", transport);
    activity.report({ type: "form.cancelled" });
    await activity.flush(true);
    expect(sent[0]!.leaving).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(1);
  });

  it("keeps a batch that did not arrive and sends it with the next", async () => {
    let up = false;
    const { sent, transport } = recording(() => up);
    const activity = createActivity("/a", transport);
    activity.report({ type: "nav.clicked" });
    await activity.flush();
    up = true;
    activity.report({ type: "list.filtered" });
    await activity.flush();
    expect(sent[1]!.batch.events.map((event) => event.type)).toEqual(["nav.clicked", "list.filtered"]);
  });

  it("gives every page load its own session", () => {
    const { transport } = recording();
    expect(createActivity("/a", transport).session).not.toBe(createActivity("/a", transport).session);
  });
});
