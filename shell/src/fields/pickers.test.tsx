// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Api, DataRecord, Entity, Field, ListQuery } from "../api";
import { OrgContext } from "../org";
import { FieldPicker, pickOrder, useOnlyChoice } from "./pickers";
import { useForm } from "./useForm";

const product: Entity = {
  label: { one: "Artikel", many: "Artikel" }, parent: null, list_screen: "products", titled_by: ["name"], can: { read: true, create: false },
  fields: {
    name: { type: "text", required: true },
    number: { type: "text" },
    group: { type: "ref", to: "products.product_group" },
    image: { type: "file", images: true },
    active: { type: "bool" },
  },
};
const meta = {
  organization: { slug: "probe", name: "Probe GmbH" },
  me: { id: "p1", name: "Paula Probe", email: "paula@probe.example", admin: false, positions: [], view_as: null },
  slot: { name: "a", role: "live", package: "abc" },
  navigation: [],
  modules: {
    products: { title: "Artikel", entities: { product }, actions: {}, screens: { products: { kind: "list", entity: "product", title: "Artikel", columns: ["image", "active", "number", "name", "group"], search: [], filters: [], sort: "number" } } },
  },
};
const PLANTS = Array.from({ length: 120 }, (_, at): DataRecord => ({
  id: `p${at}`, _title: `Pflanze ${String(at).padStart(3, "0")}`, number: `A-${at}`, group: "g1", image: at % 2 ? `f${at}` : null,
  _refs: { group: { entity: "products.product_group", id: "g1", title: "Pflanzen" } },
}) as unknown as DataRecord);

// what comes into sight: the list asks for more when its end is seen
let seen: IntersectionObserverCallback[] = [];
beforeEach(() => {
  seen = [];
  vi.stubGlobal("IntersectionObserver", class {
    constructor(told: IntersectionObserverCallback) {
      seen.push(told);
    }
    observe(): void {}
    disconnect(): void {}
  });
});
afterEach(() => vi.unstubAllGlobals());

function drawn(list: (module: string, entity: string, query: ListQuery) => Promise<{ items: DataRecord[]; total: number }>) {
  const api = { list, link: async (path: string) => ({ url: path, until: Date.now() + 60_000 }) } as unknown as Api;
  const field: Field = { type: "ref", to: "product", where: { active: true } };
  function Opened() {
    const anchor = useRef<HTMLButtonElement>(null);
    return (
      <>
        <button ref={anchor} type="button">Artikel</button>
        <FieldPicker anchor={anchor} module="products" field={field} label="Artikel" selected={null} onPick={() => {}} onClose={() => {}} />
      </>
    );
  }
  return render(
    <OrgContext.Provider value={{ root: "/app", api, meta: meta as never, report: () => {} }}>
      <Opened />
    </OrgContext.Provider>,
  );
}

// The owner could not find most of his 626 plants: the list showed eight, in no order. Now it runs to the last one,
// in the order of the products' own list, among the records the field offers.
it("orders as the target's list, offers what the field's where holds, shows a photo and a hint per record and loads the next page when the end comes into sight", async () => {
  const list = vi.fn(async (_module: string, _entity: string, { limit = 0, offset = 0 }: ListQuery) => ({ items: PLANTS.slice(offset, offset + limit), total: PLANTS.length }));
  drawn(list);
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(50));
  expect(list).toHaveBeenLastCalledWith("products", "product", expect.objectContaining({ sort: "number", where: { active: true }, limit: 50, offset: 0 }), expect.anything());
  const second = screen.getAllByRole("option")[1]!;
  expect(second.textContent).toBe("Pflanze 001A-1 · Pflanzen");
  await waitFor(() => expect(second.querySelector("img")?.getAttribute("src")).toBe("/api/files/f1/thumbnail"));

  for (const shown of [100, 120]) {
    act(() => seen.at(-1)!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(shown));
  }
  expect(list).toHaveBeenCalledTimes(3);
  expect(list.mock.calls.map(([, , query]) => [query.offset, query.where])).toEqual([0, 50, 100].map((offset) => [offset, { active: true }]));
  expect(screen.queryByText("Wird geladen")).toBeNull();
});

it.each([
  ["as the target's own list", {}, "number"],
  ["by the fields its title is made of without a list", { list_screen: null, titled_by: ["number", "name"] }, "number,name"],
  ["not by a reference in its title, whose value is an id", { list_screen: null, titled_by: ["group", "name"] }, "name"],
  ["by its name when its title shows no field", { list_screen: null, titled_by: [] }, "name"],
])("orders the records %s", (_case, changed, order) => {
  expect(pickOrder(meta as never, "products", { ...product, ...changed })).toBe(order);
});

// A guest's employee had one leave account and still had to pick it for every request.
const ACCOUNT: Field = { type: "ref", to: "product", required: true, where: { active: true } };
const RECORDS = [{ id: "a1", _title: "Konto 2026" }, { id: "a2", _title: "Konto 2027" }] as DataRecord[];

function Filled({ field, value }: { field: Field; value: string | null }) {
  const fields = { account: field };
  const form = useForm(fields, ["account"], () => ({ values: { account: value }, titles: {} }));
  useOnlyChoice("products", fields, ["account"], form);
  return <output>{JSON.stringify([form.draft.values.account, form.draft.titles.account ?? null])}</output>;
}

const ASKED = ["products", "product", { where: { active: true }, limit: 2 }];

it.each([
  ["fills a required reference with the only record it offers", ACCOUNT, null, 1, ["a1", "Konto 2026"], 1],
  ["leaves it empty with two to pick", ACCOUNT, null, 2, [null, null], 1],
  ["asks nothing for an optional one", { ...ACCOUNT, required: false }, null, 1, [null, null], 0],
  ["keeps what is set", ACCOUNT, "a2", 1, ["a2", null], 0],
])("%s", async (_case, field: Field, value: string | null, offered: number, shown: (string | null)[], asked: number) => {
  const list = vi.fn(async (_module: string, _entity: string, { limit = 0 }: ListQuery) => ({ items: RECORDS.slice(0, Math.min(offered, limit)), total: offered }));
  const api = { list } as unknown as Api;
  render(
    <OrgContext.Provider value={{ root: "/app", api, meta: meta as never, report: () => {} }}>
      <Filled field={field} value={value} />
    </OrgContext.Provider>,
  );
  await act(async () => {});
  expect(screen.getByRole("status").textContent).toBe(JSON.stringify(shown));
  expect(list.mock.calls.map(([module, entity, query]) => [module, entity, query])).toEqual(Array.from({ length: asked }, () => ASKED));
});
