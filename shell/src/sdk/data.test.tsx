// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Api } from "../api";
import { BarChart } from "./ui";
import { useAggregate, useAll, useList } from "./data";
import { ScreenHost } from "./host";

function Titles({ ids }: { ids: string[] }) {
  const found = useList("product", { where: { id: { in: ids } } });
  return <p>{found.data ? `${found.data.total} gefunden` : "lädt"}</p>;
}

// A screen that looks up the articles of lines without any asks nothing: the answer is known to be empty.
it("answers a list of no ids without asking the runtime", async () => {
  const list = vi.fn().mockResolvedValue({ items: [{ id: "p1" }], total: 1 });
  const place = { api: { list } as unknown as Api, meta: {} as never, root: "/app", module: "shop", screen: "probe", width: 1440, narrow: false, go: () => {} };
  render(
    <ScreenHost place={place}>
      <Titles ids={[]} />
      <Titles ids={["p1"]} />
    </ScreenHost>,
  );
  expect(await screen.findByText("0 gefunden")).toBeTruthy();
  expect(await screen.findByText("1 gefunden")).toBeTruthy();
  expect(list).toHaveBeenCalledTimes(1);
});

function Costs({ x }: { x: string }) {
  const { data } = useAggregate("vertrag", { metrics: [{ op: "sum", field: "kosten" }], group_by: "firma" });
  return <BarChart title={`Kosten ${x}`} rows={data} x={x} y="sum_kosten" />;
}

// A run of 14 December: a page grouped by "wartungsfirma" and drew x="wartungsfirma", every bar read "Ohne
// Angabe". A sum's row holds its group under `group` and under the field it is grouped by, so both draw the firms.
it("draws a sum's groups whether a chart names them group or by their field", async () => {
  const aggregate = vi.fn().mockResolvedValue({ rows: [{ group: "Musterwartung A", sum_kosten: 1200 }, { group: "Musterwartung B", sum_kosten: 800 }] });
  const place = { api: { aggregate } as unknown as Api, meta: {} as never, root: "/app", module: "shop", screen: "probe", width: 1440, narrow: false, go: () => {} };
  render(
    <ScreenHost place={place}>
      <Costs x="group" />
      <Costs x="firma" />
    </ScreenHost>,
  );
  for (const title of ["Kosten group", "Kosten firma"]) {
    const card = await screen.findByLabelText(title);
    await vi.waitFor(() => expect(card.textContent).toContain("Musterwartung B"));
    expect(card.textContent).not.toContain("Ohne Angabe");
  }
});

function Everything() {
  const found = useAll("product");
  return <p>{found.data ? `${found.data.items.length} von ${found.data.total}` : "lädt"}</p>;
}

// The runtime gives at most 200 records at once: a screen that needs all of them gets them page after page.
it("reads every page of a list", async () => {
  const records = Array.from({ length: 450 }, (_, index) => ({ id: `p${index}` }));
  const list = vi.fn(async (_module: string, _entity: string, { offset = 0 }: { offset?: number }) => ({ items: records.slice(offset, offset + 200), total: records.length }));
  const place = { api: { list } as unknown as Api, meta: {} as never, root: "/app", module: "shop", screen: "probe", width: 1440, narrow: false, go: () => {} };
  render(
    <ScreenHost place={place}>
      <Everything />
    </ScreenHost>,
  );
  expect(await screen.findByText("450 von 450")).toBeTruthy();
  expect(list.mock.calls.map((call) => call[2].offset)).toEqual([0, 200, 400]);
});
