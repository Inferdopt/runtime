// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CellValue } from "./Cell";
import { DataTable } from "./DataTable";
import { fitWidth, PAD, spread } from "./fit";
import { formatMoney } from "./format";
import { forgetWidths, textWidth } from "./lines";
import type { Row, TableColumn } from "./types";
import { toneOf, wordTone } from "./values";

// How wide the columns stand: amounts measured as the cell draws them (`tabular-nums`), and the room of a wide card
// shared out to the columns of words.

const BOOKINGS: TableColumn[] = [
  { key: "datum", label: "Datum", type: "date" },
  { key: "bezeichnung", label: "Bezeichnung" },
  { key: "betrag", label: "Betrag", type: "money" },
];
const ROWS: Row[] = [
  { id: "1", datum: "2026-11-03", bezeichnung: "Abschlag Heizungstausch", betrag: 10_300 },
  { id: "2", datum: "2026-11-07", bezeichnung: "Material", betrag: -5_400 },
  { id: "3", datum: "2026-11-21", bezeichnung: "Leasing", betrag: -12_150 },
];

describe("an amount in a cell", () => {
  it("has a sign only below zero as shown", () => {
    expect([-0, -0.004, -12.5, 790].map(formatMoney)).toEqual(["0,00 €", "0,00 €", "-12,50 €", "790,00 €"]);
  });
});

describe("spread", () => {
  it.each([
    ["the words take what is over, the rest keep theirs", [100, 200, 120], 620, [false, true, false], [false, false, false], [100, 400, 120]],
    ["two word columns by their share", [100, 100, 300, 100], 900, [true, false, true, false], [false, false, false, false], [175, 100, 525, 100]],
    ["without words every column takes its share", [100, 100], 300, [false, false], [false, false], [150, 150]],
    ["a column widened by hand keeps its width", [100, 200, 120], 620, [true, true, false], [false, true, false], [300, 200, 120]],
    ["too little room: as they are, to scroll", [100, 200, 120], 300, [false, true, false], [false, false, false], [100, 200, 120]],
    ["every column by hand: as they are", [100, 200], 500, [true, true], [true, true], [100, 200]],
    ["the rounding's pixels go to the last", [100, 100, 100], 401, [true, true, true], [false, false, false], [133, 133, 135]],
  ])("%s", (_, widths, room, grow, held, expected) => {
    expect(spread(widths, room, grow, held)).toEqual(expected);
  });
});

// a canvas that knows no `font-variant-numeric` (as the browsers' do): a digit 6 px; the cell's `tabular-nums` makes
// every digit 8.5 px
const PROPORTIONAL = 6;
const TABULAR = 8.5;
const drawn = (text: string, tabular: boolean) => [...text].reduce((sum, char) => sum + (/\d/.test(char) ? (tabular ? TABULAR : PROPORTIONAL) : 4), 0);

describe("an amount's width", () => {
  beforeEach(() => {
    forgetWidths();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ font: "", measureText: (text: string) => ({ width: drawn(text, false) }) } as never);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { width: drawn(this.textContent ?? "", this.style.fontVariantNumeric === "tabular-nums") } as DOMRect;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    forgetWidths();
  });

  it("is measured as the cell draws it, with every digit as wide as the widest", () => {
    expect(textWidth("-12.150,00 €", 13.5, 400, true)).toBe(drawn("-12.150,00 €", true));
    expect(textWidth("-12.150,00 €", 13.5, 400, true)).toBeGreaterThan(textWidth("-12.150,00 €", 13.5));
  });

  it("fits its column, and the footer's sum, so neither is cut", () => {
    const money = BOOKINGS[2] as TableColumn;
    const width = fitWidth(money, false, ROWS, new Map());
    // the widest value and the sum (-7.250,00 €, 600) both stand whole
    expect(width - PAD).toBeGreaterThanOrEqual(drawn("-12.150,00 €", true));
    for (const value of [10_300, -5_400, -12_150]) {
      const { container, unmount } = render(<CellValue value={value} column={money} first={false} room={width - PAD} />);
      expect(container.querySelector("[data-cut]")).toBeNull();
      unmount();
    }
  });
});

describe("DataTable in a wide card", () => {
  const room = (width: number) => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
    // the observer is told the room at once, as the browser's is
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly told: () => void) {}
        observe() {
          this.told();
        }
        disconnect() {}
      },
    );
  };
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const heads = () => screen.getAllByRole("columnheader").map((head) => parseFloat(head.style.width));

  it("spans the card: the words take what is over, the day and the amount keep their fitted width", () => {
    room(1200);
    render(<DataTable title="Buchungen" columns={BOOKINGS} rows={ROWS} />);
    const fitted = BOOKINGS.map((column, index) => fitWidth(column, index === 0, ROWS, new Map()));
    const [datum, bezeichnung, betrag] = heads();
    expect(datum).toBe(fitted[0]);
    expect(betrag).toBe(fitted[2]);
    // the gutter's 20 px (every card's padding) and the three columns fill the 1200
    expect(20 + (datum ?? 0) + (bezeichnung ?? 0) + (betrag ?? 0)).toBe(1200);
  });

  it("scrolls sideways at the fitted widths where the card is narrower than the columns", () => {
    room(200);
    render(<DataTable title="Buchungen" columns={BOOKINGS} rows={ROWS} />);
    expect(heads()).toEqual(BOOKINGS.map((column, index) => fitWidth(column, index === 0, ROWS, new Map())));
  });
});

// a step's word gives its tone where its option brings none: done green, rejected red, under way blue, the rest grey
describe("a step's tone by its word", () => {
  const column = { key: "status", label: "Status", type: "status" as const, options: [{ value: "offen", label: "Offen" }, { value: "genehmigt", label: "Genehmigt" }, { value: "storniert", label: "Storniert" }, { value: "in_bearbeitung", label: "In Bearbeitung" }, { value: "eigen", label: "Erledigt", tone: "blue" as const }] };
  it.each([
    ["offen", "gray"],
    ["genehmigt", "green"],
    ["storniert", "red"],
    ["in_bearbeitung", "blue"],
    ["eigen", "blue"],
    ["done", "green"],
  ])("%s is %s", (value, tone) => expect(toneOf(column, value)).toBe(tone));
  it("reads a word only whole where it would be good", () => expect([wordTone("inaktiv"), wordTone("nicht erledigt"), wordTone("aktiv")]).toEqual([null, null, "good"]));
});
