// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { OrgContext } from "../org";
import { FeedDialog } from "./FeedDialog";

it("keeps the calendar link, signed for years, out of recordings and clicks", async () => {
  const feed = { id: "f1", module: "jobs", screen: "calendar", created_at: "2026-12-06T09:00:00Z", path: "/calendar/feeds/f1.ics" };
  const api = { feeds: vi.fn().mockResolvedValue([feed]), link: vi.fn().mockResolvedValue({ url: "/o/acme/links/calendar/feeds/f1.ics?sig=s3cr3t", until: 0 }) };
  render(
    <OrgContext.Provider value={{ root: "/app", api: api as never, meta: {} as never, report: () => {} }}>
      <FeedDialog module="jobs" screen="calendar" onClose={() => {}} />
    </OrgContext.Provider>,
  );
  expect((await screen.findByDisplayValue(/s3cr3t/)).classList).toContain("ph-no-capture");
});
