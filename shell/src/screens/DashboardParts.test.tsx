// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AggregateQuery, AggregateRow, Api, Chart, Entity } from "../api";
import { chartRows, DashboardChart, ProgressRing } from "./DashboardParts";

const BOOKINGS: Entity = {
  label: { one: "Buchung", many: "Buchungen" },
  title: "{text}",
  fields: { text: { type: "text" }, amount: { type: "money", label: "Betrag", signed: true }, day: { type: "date", label: "Datum" } },
} as unknown as Entity;
const FLOW: Chart = { title: "Geldfluss", entity: "entry", kind: "cashflow", metric: "sum", field: "amount", by: "day", period: "month" };

describe("a cashflow on the start page", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T10:00:00"));
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      disconnect() {}
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shows the balance so far in red below zero, and each month's money in and out", () => {
    const rows = [
      { group: "2026-10-01", income: 5000, expense: -3000 },
      { group: "2026-11-01", income: 1000, expense: -4500 },
    ];
    render(<DashboardChart chart={FLOW} entity={BOOKINGS} rows={rows} />);

    const figure = screen.getByText("-1.500,00 €");
    expect(figure.className).toContain("text-danger");
    expect(screen.getByText("Einnahmen")).toBeTruthy();
    // the euro sign stands after a non-breaking space
    expect(screen.getByRole("img").getAttribute("aria-label")?.replace(/\s/g, " ")).toBe(
      "Okt 2026: 5.000,00 € rein, 3.000,00 € raus, Saldo 2.000,00 €; Nov 2026: 1.000,00 € rein, 4.500,00 € raus, Saldo -3.500,00 €",
    );
  });
});

describe("expenses per category and month", () => {
  const CATEGORY = { type: "choice", label: "Kategorie", options: [{ value: "rent", label: "Miete" }, { value: "travel", label: "Reisen" }] };
  const ENTRIES = { ...BOOKINGS, fields: { ...BOOKINGS.fields, category: CATEGORY } } as unknown as Entity;
  const SPLIT: Chart = { title: "Ausgaben je Kategorie", entity: "entry", kind: "bar", metric: "sum", field: "amount", by: "day", period: "month", split: "category", where: { amount: { lt: 0 } } };
  const splits = [
    { key: "split_0", group: "rent", title: undefined },
    { key: "split_1", group: "travel", title: undefined },
  ];
  afterEach(cleanup);

  it("names each category in a row with its months and its sum, by size and in red", () => {
    const rows = [
      { group: "2026-10-01", split_0: -1200, split_1: -300 },
      { group: "2026-11-01", split_0: -1200, split_1: -650 },
    ];
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      disconnect() {}
    });
    render(<DashboardChart chart={SPLIT} entity={ENTRIES} rows={rows} splits={splits} />);

    expect(screen.getByRole("listitem", { name: /^Miete: Okt 2026 1\.200,00/ })).toBeTruthy();
    const travel = screen.getByRole("listitem", { name: /^Reisen/ });
    expect(travel.textContent).toContain("950,00");
    expect(travel.textContent).not.toContain("-");
    expect(travel.querySelector(".text-danger")).toBeTruthy();
    vi.unstubAllGlobals();
  });
});

describe("the new pictures of a start page", () => {
  const STATUS = { type: "choice", label: "Status", options: [{ value: "open", label: "Offen" }, { value: "done", label: "Erledigt", tone: "green" }] };
  const DAMAGES = { ...BOOKINGS, fields: { ...BOOKINGS.fields, status: STATUS } } as unknown as Entity;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T10:00:00"));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("draws the parts of a whole as a ring with each part's figure and share", () => {
    const donut: Chart = { title: "Anteile", entity: "entry", kind: "donut", metric: "count", by: "status" };
    render(<DashboardChart chart={donut} entity={DAMAGES} rows={[{ group: "open", count: 3 }, { group: "done", count: 1 }]} />);

    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Offen 75 %, Erledigt 25 %");
    expect(screen.getByLabelText("Erledigt: 1")).toBeTruthy();
  });

  it("tells a whole of millions in the ring's middle in short and every part in full beside it", () => {
    const donut: Chart = { title: "Umsatz", entity: "entry", kind: "donut", metric: "sum", field: "amount", by: "status" };
    const { container } = render(<DashboardChart chart={donut} entity={DAMAGES} rows={[{ group: "open", sum_amount: 12_500_000.5 }, { group: "done", sum_amount: 8_204_536 }]} />);

    const middle = container.querySelector("svg text");
    expect(middle?.textContent?.replace(/\s/g, " ")).toBe("20,7 Mio. €");
    expect(Number(middle?.getAttribute("font-size"))).toBeLessThan(11);
    expect(screen.getByLabelText(/^Offen: 12\.500\.000,50/)).toBeTruthy();
  });

  it("draws a day of the last weeks as a cell that says its figure", () => {
    const heat: Chart = { title: "Je Tag", entity: "entry", kind: "heatmap", metric: "count", by: "day" };
    render(<DashboardChart chart={heat} entity={BOOKINGS} rows={[{ group: "2026-12-02", count: 4 }]} />);

    expect(screen.getByLabelText("02.12.2026: 4")).toBeTruthy();
    // days after today are drawn empty
    expect(screen.getByLabelText("06.12.2026: 0").className).toContain("bg-transparent");
  });
});

describe("the charts of round one", () => {
  const CUSTOMER = { type: "ref", label: "Kunde", to: "customer" };
  const STAGE = { type: "choice", label: "Phase", options: [{ value: "lead", label: "Anfrage", tone: "yellow" }, { value: "offer", label: "Angebot", tone: "orange" }, { value: "won", label: "Gewonnen", tone: "green" }] };
  const SALES = { ...BOOKINGS, fields: { ...BOOKINGS.fields, customer: CUSTOMER, stage: STAGE, hours: { type: "decimal", label: "Stunden" }, margin: { type: "percent", label: "Marge" } } } as unknown as Entity;
  const chart = (more: Partial<Chart>): Chart => ({ title: "Umsatz", entity: "entry", kind: "bar", metric: "sum", field: "amount", by: "day", ...more });
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      disconnect() {}
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("ranks the groups from the largest down, each with its figure at the bar's end, as many as `limit`", () => {
    const rows = [{ group: "c1", title: "Nord GmbH", sum_amount: "900" }, { group: "c2", title: "Süd KG", sum_amount: "400" }, { group: "c3", title: "West AG", sum_amount: "100" }];
    render(<DashboardChart chart={chart({ kind: "ranking", by: "customer", limit: 3 })} entity={SALES} rows={rows.slice().reverse()} />);

    expect(screen.getAllByRole("listitem").map((item) => item.getAttribute("aria-label")?.replace(/\s/g, " "))).toEqual(["Nord GmbH: 900,00 €", "Süd KG: 400,00 €", "West AG: 100,00 €"]);
  });

  it("draws the parts of a whole as a treemap, what is left of the whole as „Sonstige“", () => {
    render(<DashboardChart chart={chart({ kind: "treemap", metric: "count", field: null, by: "stage" })} entity={SALES} rows={[{ group: "lead", count: 5 }, { group: "won", count: 3 }]} whole={10} />);

    expect(screen.getByRole("list").getAttribute("aria-label")).toBe("Anfrage 5, Gewonnen 3, Sonstige 2");
    expect(screen.getByText("Zusammen 10")).toBeTruthy();
  });

  // the chart measured at this size, as the browser does
  const sized = (width: number, height: number) =>
    vi.stubGlobal("ResizeObserver", class {
      seen: ResizeObserverCallback;
      constructor(seen: ResizeObserverCallback) {
        this.seen = seen;
      }
      observe() {
        this.seen([{ contentRect: { width, height } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      disconnect() {}
    });

  it("names a treemap's part inside only where its name fits, a smaller one at the pointer or a tap", () => {
    sized(400, 200);
    const rows = [{ group: "c1", title: "Nord GmbH", count: 90 }, { group: "c2", title: "Kleinkunde Süd", count: 2 }];
    render(<DashboardChart chart={chart({ kind: "treemap", metric: "count", field: null, by: "customer" })} entity={SALES} rows={rows} whole={92} />);

    expect(screen.getByLabelText("Nord GmbH: 90").textContent).toBe("Nord GmbH90");
    const small = screen.getByLabelText("Kleinkunde Süd: 2");
    expect(small.textContent).toBe("");
    // a finger's tap enters the part as the pointer does
    fireEvent.pointerEnter(small);
    expect(screen.getByText("Kleinkunde Süd: 2 · 2 %")).toBeTruthy();
  });

  it.each([
    ["half a page wide: more weeks fill it", 600, 150, "repeat(27, 19px)", "repeat(7, 18px)"],
    ["on a phone: the fewest weeks in smaller cells", 200, 150, "repeat(18, 8px)", "repeat(7, 8px)"],
    ["very wide: a year, its cells no taller than the largest", 2400, 300, "repeat(53, 42px)", "repeat(7, 24px)"],
  ])("fills a heatmap's width %s", (_, width, height, columns, rows) => {
    sized(width, height);
    const heat = chart({ kind: "heatmap", metric: "count", field: null, by: "day" });
    const { container } = render(<DashboardChart chart={heat} entity={SALES} rows={[]} />);

    const grid = container.querySelector<HTMLElement>("[style*='grid-template-columns']");
    expect([grid?.style.gridTemplateColumns, grid?.style.gridTemplateRows]).toEqual([columns, rows]);
  });

  it("counts a number's records per range and names the range with the most", () => {
    const rows = [{ group: "0", upto: "5", count: 2 }, { group: "5", upto: "10", count: 6 }, { group: "10", upto: "15", count: 1 }];
    render(<DashboardChart chart={chart({ kind: "histogram", metric: "count", field: null, by: "hours" })} entity={SALES} rows={rows} />);

    expect(screen.getByText("Am häufigsten 5 bis 10: 6 Einträge")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("0 bis 5: 2 Einträge, 5 bis 10: 6 Einträge, 10 bis 15: 1 Eintrag");
  });

  it("tells the ranges of an amount in whole euros, on the axis and above it", () => {
    const rows = [{ group: "0", upto: "2000", count: 2 }, { group: "2000", upto: "4000", count: 6 }, { group: "4000", upto: "6000", count: 1 }];
    const { container } = render(<DashboardChart chart={chart({ kind: "histogram", metric: "count", field: null, by: "amount" })} entity={SALES} rows={rows} />);
    const said = (selector: string) => container.querySelector(selector)?.textContent?.replace(/\s/g, " ");

    expect(said("figcaption")).toBe("Am häufigsten 2.000 € bis 4.000 €: 6 Einträge");
    expect(said("[aria-hidden]")).toBe("0 €2.000 €4.000 €6.000 €");
  });

  it("draws a combo's columns and its line, each named in the legend with its own unit", () => {
    const combo = chart({ kind: "combo", period: "month", line: { label: "Marge", metric: "avg", field: "margin" } });
    render(<DashboardChart chart={combo} entity={SALES} rows={[{ group: "2026-10-01", sum_amount: "1200", line: "18" }, { group: "2026-11-01", sum_amount: "1500", line: null }]} />);

    expect(screen.getByText("Betrag")).toBeTruthy();
    expect(screen.getByText("Marge")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")?.replace(/\s/g, " ")).toBe("Okt 2026: Betrag 1.200,00 €, Marge 18 %; Nov 2026: Betrag 1.500,00 €, Marge –");
  });

  const SPLITS = [
    { key: "split_0", group: "c1", title: "Nord GmbH" },
    { key: "split_1", group: "c2", title: "Süd KG" },
    { key: "rest", group: null, title: "Sonstige" },
  ];
  const SPLIT_ROWS = [{ group: "2026-10-01", split_0: 300, split_1: 200, rest: 50 }, { group: "2026-11-01", split_0: 400, split_1: 100, rest: 0 }];

  it.each([
    ["stacked", { kind: "bar", stack: true }],
    ["side by side", { kind: "bar", stack: false }],
    ["as areas", { kind: "area" }],
  ] as const)("draws a split %s, each group in the palette's colour named in the legend, the rest grey", (_, kind) => {
    const { container } = render(<DashboardChart chart={chart({ ...kind, period: "month", split: "customer" })} entity={SALES} rows={SPLIT_ROWS} splits={SPLITS} />);

    expect(screen.getByText("Nord GmbH")).toBeTruthy();
    expect(screen.getByText("Zusammen", { exact: false }).textContent?.replace(/\s/g, " ")).toContain("Nov 2026 · Zusammen 500,00 €");
    const colours = [...container.querySelectorAll<HTMLElement | SVGElement>("[style*='background'], polygon")].map((mark) => mark.getAttribute("fill") ?? mark.style.background);
    expect(new Set(colours)).toEqual(new Set(["var(--color-category-1)", "var(--color-category-2)", "var(--color-category-rest)"]));
  });

  it("draws every tone of a status in its own colour, yellow apart from orange", () => {
    const { container } = render(<DashboardChart chart={chart({ kind: "bar", metric: "count", field: null, by: "stage" })} entity={SALES} rows={[{ group: "lead", count: 2 }, { group: "offer", count: 1 }, { group: "won", count: 1 }]} />);

    const dots = [...container.querySelectorAll<HTMLElement>("li [aria-hidden]")].map((dot) => dot.style.background);
    expect(dots).toEqual(["var(--color-tone-yellow)", "var(--color-tone-orange)", "var(--color-tone-green)"]);
  });

  it.each([
    [75, 100, "75 % vom Ziel 100", "var(--color-brand-strong)"],
    [120, 100, "120 % vom Ziel 100", "var(--color-success)"],
  ])("draws %i of a goal of %i as a ring", (value, goal, said, stroke) => {
    const { container } = render(<ProgressRing value={value} goal={goal} unit={{ type: "int" }} />);

    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(said);
    expect(container.querySelectorAll("circle")[1]?.getAttribute("stroke")).toBe(stroke);
  });
});

describe("what a chart of round one asks the runtime", () => {
  const asking = (answers: AggregateRow[][]) => {
    const asked: AggregateQuery[] = [];
    const api = { aggregate: (_module: string, _entity: string, query: AggregateQuery) => (asked.push(query), Promise.resolve({ rows: answers[asked.length - 1] ?? [] })) } as unknown as Api;
    return { api, asked };
  };
  const signal = new AbortController().signal;

  it("asks a ranking's largest groups first, money going out by its size", async () => {
    const { api, asked } = asking([[{ group: "a", sum_amount: "-10" }], [{ group: "b", sum_amount: "-900" }]]);
    const ranking: Chart = { title: "Ausgaben", entity: "entry", kind: "ranking", metric: "sum", field: "amount", by: "customer", limit: 5 };

    const { rows } = await chartRows(api, "books", ranking, signal);

    expect(asked.map(({ sort, limit }) => [sort, limit])).toEqual([["-sum_amount", 5], ["sum_amount", 5]]);
    expect(rows).toEqual([{ group: "b", sum_amount: "-900" }]);
  });

  it("asks a treemap's twelve largest parts and the whole they are part of", async () => {
    const { api, asked } = asking([[{ group: "a", count: 3 }], [{ count: 9 }]]);
    const treemap: Chart = { title: "Anteile", entity: "entry", kind: "treemap", metric: "count", by: "stage", where: { open: true } };

    expect(await chartRows(api, "books", treemap, signal)).toEqual({ rows: [{ group: "a", count: 3 }], whole: 9 });
    expect(asked).toEqual([{ metrics: [{ op: "count" }], group_by: "stage", period: undefined, where: { open: true }, sort: "-count", limit: 12 }, { metrics: [{ op: "count" }], where: { open: true } }]);
  });

  it("asks a histogram's ranges", async () => {
    const { api, asked } = asking([[]]);
    await chartRows(api, "books", { title: "Dauer", entity: "entry", kind: "histogram", metric: "count", by: "hours" }, signal);
    expect(asked[0]?.ranges).toBe(true);
  });

  it("asks a combo's line with the chart's `where` and its own, beside the columns in each period", async () => {
    const { api, asked } = asking([[{ group: "2026-10-01", count: 4 }], [{ group: "2026-10-01", avg_margin: "18" }, { group: "2026-11-01", avg_margin: "21" }]]);
    const combo: Chart = { title: "Aufträge und Marge", entity: "entry", kind: "combo", metric: "count", by: "day", period: "month", where: { open: true }, line: { label: "Marge", metric: "avg", field: "margin", where: { won: true } } };

    const { rows } = await chartRows(api, "books", combo, signal);

    expect(asked[1]).toEqual({ metrics: [{ op: "avg", field: "margin" }], group_by: "day", period: "month", where: { open: true, won: true } });
    expect(rows).toEqual([{ group: "2026-10-01", count: 4, line: "18" }, { group: "2026-11-01", line: "21" }]);
  });
});
