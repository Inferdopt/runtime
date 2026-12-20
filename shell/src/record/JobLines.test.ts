// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Api, Job } from "../api";
import { untilEnded } from "./JobLines";

const started = { id: "j1", module: "requests", status: "queued" } as Job;
const apiAnswering = (statuses: Job["status"][]) => {
  const jobs = vi.fn(async () => [{ ...started, status: statuses.shift() ?? "done", message: "25 neu, 0 geändert, 0 abgelehnt." }]);
  const cache = { clear: vi.fn() };
  return { api: { jobs, cache } as unknown as Api, jobs, cache };
};

describe("work someone started", () => {
  afterEach(() => vi.useRealTimers());

  it("is followed until it no longer runs, so the page can be drawn anew from what it wrote", async () => {
    vi.useFakeTimers();
    const { api, jobs, cache } = apiAnswering(["running", "running", "done"]);
    const job = untilEnded(api, started);
    await vi.runAllTimersAsync();
    expect((await job)?.message).toBe("25 neu, 0 geändert, 0 abgelehnt.");
    expect(jobs).toHaveBeenCalledTimes(3);
    expect(jobs).toHaveBeenCalledWith({ module: "requests" });
    expect(cache.clear).toHaveBeenCalledTimes(1);
  });
});
