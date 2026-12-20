// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { localDay } from "../../../lib/format";
import type { Row } from "../style";
import { GanttChart } from "./GanttChart";

const day = (offset: number) => new Date(Date.parse(`${localDay(new Date())}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
const shown = () => [...document.querySelectorAll("[data-label]")].map((one) => one.textContent);
const tips = () => screen.queryAllByRole("tooltip").filter((one) => !one.textContent?.startsWith("Kräftig"));
const more = () => screen.queryByRole("button", { name: /weitere$/ })?.textContent ?? null;

// a card `width` px wide whose picture is `height` px tall, wide or on a phone
const card = (narrow: boolean, width: number, height: number) => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: narrow && query.includes("<"), addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly told: ResizeObserverCallback) {}
      observe() {
        this.told([{ contentRect: { width, height } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      disconnect() {}
    },
  );
};

// `count` lines of one Einsatz each, all around today
const lanes = (count: number) => Array.from({ length: count }, (_, at) => ({ id: `l${at}`, _title: `Monteur ${at + 1}: Einsatz ${at + 1}`, start: day((at % 5) - 2), end: day((at % 5) + 1) }));

describe("the gantt chart", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("moves a bar by whole days only through its callback", () => {
    const moved: [Row, string, string][] = [];
    const row = { id: "p1", _title: "Estrich", start: day(0), end: day(9) };
    render(<GanttChart title="Bauphasen" rows={[row]} onMove={(...args) => moved.push(args)} />);
    fireEvent.keyDown(screen.getByRole("button", { name: /^Estrich:/ }), { key: "ArrowRight" });
    expect(moved).toEqual([[row, day(1), day(10)]]);
  });

  // a line's name stands in a narrow sticky column, cut with „…“, whole in a popover on a tap
  const rows = [{ id: "p1", _title: "Innenausbau mit Trockenbau und Estrich", start: day(0), end: day(9) }];
  const label = () => document.querySelector("[data-label]") as HTMLElement;

  it("keeps a line's name in a sticky column beside it, on one line", () => {
    render(<GanttChart title="Bauphasen" rows={rows} />);
    expect((label().parentElement as HTMLElement).className).toContain("sticky");
    expect(label().className).toContain("truncate");
  });

  it.each([
    ["shows the whole name after a tap where it is cut", 240, 1],
    ["shows nothing more where the name stands whole", 80, 0],
  ])("%s", (_, scrollWidth, count) => {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(scrollWidth);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(88);
    render(<GanttChart title="Bauphasen" rows={rows} />);
    fireEvent.click(label());
    expect(tips()).toHaveLength(count);
    if (count) expect(tips()[0]?.textContent).toBe(rows[0]?._title);
    fireEvent.pointerDown(document.body);
    expect(tips()).toHaveLength(0);
  });

  it.each([
    ["marks today as „Heute“ where the days have no room for their numbers", 300, "Heute", false],
    ["marks today by its number where every day writes its own", 2000, String(new Date(`${localDay(new Date())}T00:00:00Z`).getUTCDate()), true],
  ])("%s", (_, width, mark, numbers) => {
    card(false, width, 300);
    render(<GanttChart title="Urlaub" rows={rows} />);
    expect(screen.getByText(mark).className).toContain("bg-(--ui-ink)");
    expect(screen.queryByText("Heute") !== null).toBe(!numbers);
  });

  it("draws a bar by when it is: over, running today, still to come", () => {
    render(<GanttChart title="Einsätze" rows={[-9, 0, 5].map((from, at) => ({ id: `s${at}`, _title: `Einsatz ${at}`, start: day(from), end: day(from + 2) }))} />);
    expect([...document.querySelectorAll("[data-bar]")].map((one) => one.getAttribute("data-state"))).toEqual(["past", "now", "next"]);
  });

  // the card grows by its lines before „+N weitere“ takes the rest, counted in lines
  it.each([
    ["a wide card shows all lines that fit its most height", false, 0, 12, 12, null],
    ["then the most relevant, the rest behind „+N weitere“", false, 0, 20, 14, "+6 weitere"],
    ["a phone holds fewer, its lines a finger tall", true, 0, 20, 10, "+10 weitere"],
    ["a card made taller by its page shows as many as it holds", false, 900, 20, 20, null],
  ])("%s", (_, narrow, height, count, standing, rest) => {
    card(narrow, 600, height);
    render(<GanttChart title="Einsätze" rows={lanes(count)} />);
    expect(shown()).toHaveLength(standing);
    expect(more()).toBe(rest);
  });

  it("takes the host's relevance and opens all in a sheet, or through the host", () => {
    card(false, 600, 0);
    const late = (row: Row) => Number(String(row.id).slice(1));
    const { unmount } = render(<GanttChart title="Einsätze" rows={lanes(20)} focus={late} />);
    expect(shown()).toHaveLength(14);
    expect(shown()).toContain("Monteur 20: Einsatz 20");
    expect(shown()).not.toContain("Monteur 1: Einsatz 1");
    fireEvent.click(screen.getByRole("button", { name: "+6 weitere" }));
    expect(within(screen.getByRole("dialog")).getAllByRole("listitem")).toHaveLength(20);
    unmount();
    const asked = vi.fn();
    render(<GanttChart title="Einsätze" rows={lanes(20)} onShowAll={asked} />);
    fireEvent.click(screen.getByRole("button", { name: "+6 weitere" }));
    expect(asked).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // a workshop's Einsatzplanung: a row per Einsatz, named „Monteur: Ort“
  const einsaetze = [
    ["Ben Hoffmann", "Inventur 1", 8, 11],
    ["Anna Keller", "Einrichtung 2", 0, 10],
    ["Anna Keller", "Planung 4", 0, 1],
    ["Ben Hoffmann", "Abholung 18", -15, -9],
    ["Anna Keller", "Planung 17", 18, 25],
  ].map(([monteur, ort, from, to], at) => ({ id: `e${at}`, monteur: String(monteur), ort: String(ort), start: day(Number(from)), end: day(Number(to)) }));
  const bars = () => screen.getAllByRole("button", { name: /Tage?$/ }).map((one) => one.getAttribute("aria-label")?.split(":")[0]);

  it.each([
    ["shares a line where names repeat before „: “, named by what follows", { rows: einsaetze.map(({ monteur, ort, ...one }) => ({ ...one, _title: `${monteur}: ${ort}` })) }],
    ["shares a line by `lane`", { rows: einsaetze.map(({ ort, ...one }) => ({ ...one, _title: ort })), lane: "monteur" }],
  ])("%s", (_, props) => {
    render(<GanttChart title="Einsätze" {...props} />);
    expect(shown()).toEqual(["Anna Keller", "Ben Hoffmann"]);
    expect(bars()).toEqual(["Anna Keller, Einrichtung 2", "Anna Keller, Planung 4", "Anna Keller, Planung 17", "Ben Hoffmann, Abholung 18", "Ben Hoffmann, Inventur 1"]);
  });

  it("shares a line where whole names repeat, and keeps a line per row where none do or `lane` is false", () => {
    const { unmount } = render(<GanttChart title="Urlaub" rows={einsaetze} label="monteur" />);
    expect(shown()).toEqual(["Anna Keller", "Ben Hoffmann"]);
    unmount();
    const own = render(<GanttChart title="Urlaub" rows={einsaetze} label="monteur" lane={false} />);
    expect(shown()).toHaveLength(einsaetze.length);
    own.unmount();
    render(<GanttChart title="Einsätze" rows={einsaetze} label="ort" />);
    expect(shown()).toEqual(["Abholung 18", "Einrichtung 2", "Planung 4", "Inventur 1", "Planung 17"]);
  });

  it("draws a line per group where each row would have its own, its rows named in their bars", () => {
    const phases = [
      ["Neubau", "Rohbau", -10, -2],
      ["Neubau", "Fenster", -1, 6],
      ["Sanierung", "Estrich", 2, 9],
    ].map(([baustelle, phase, from, to], at) => ({ id: `p${at}`, _title: String(phase), baustelle: String(baustelle), start: day(Number(from)), end: day(Number(to)) }));
    render(<GanttChart title="Bauphasen" rows={phases} group="baustelle" />);
    expect(shown()).toEqual(["Neubau", "Sanierung"]);
    expect(bars()).toEqual(["Neubau, Rohbau", "Neubau, Fenster", "Sanierung, Estrich"]);
  });

  it("names only the bars of a rarer group where lines are shared", () => {
    const leave = [
      ["Lena", "Erholungsurlaub", 0, 4],
      ["Lena", "Sonderurlaub", 8, 12],
      ["Tim", "Erholungsurlaub", 2, 6],
      ["Tim", "Erholungsurlaub", 10, 12],
      ["Lena", "Erholungsurlaub", 14, 15],
    ].map(([wer, typ, from, to], at) => ({ id: `u${at}`, wer: String(wer), typ: String(typ), start: day(Number(from)), end: day(Number(to)) }));
    card(false, 2000, 300);
    render(<GanttChart title="Urlaub" rows={leave} label="wer" group="typ" />);
    expect(screen.getAllByRole("button", { name: /Tage?$/ }).map((one) => one.textContent)).toEqual(["", "Sonderurlaub", "", "", ""]);
  });

  it("stacks what overlaps in a shared line under the first, just as tall, and the line grows", () => {
    render(<GanttChart title="Einsätze" rows={einsaetze} label="ort" lane="monteur" />);
    const style = (name: string) => screen.getByRole("button", { name: new RegExp(`^Anna Keller, ${name}:`) }).style;
    expect([style("Einrichtung 2").top, style("Planung 4").top, style("Planung 17").top]).toEqual(["5px", "27px", "5px"]);
    expect([style("Einrichtung 2").height, style("Planung 4").height]).toEqual(["20px", "20px"]);
    const line = screen.getByRole("button", { name: /^Anna Keller, Planung 4:/ }).closest("li") as HTMLElement;
    expect(line.style.height).toBe("52px");
  });

  // on a track of four weeks at 12 px a day: a name stands whole in its bar, else beside it, else at the pointer or a
  // tap; never cut
  it("names a bar whole inside, beside it where its track is free, else in a tip at a tap", () => {
    card(false, 300, 300);
    const named = [
      ["Lange Montage", 0, 10],
      ["Kurz", 12, 12],
      ["Abnahme Lagerhalle Nordstadt", 14, 14],
      ["Ende", 18, 18],
    ].map(([ort, from, to], at) => ({ id: `n${at}`, monteur: "Anna Keller", ort: String(ort), start: day(Number(from)), end: day(Number(to)) }));
    render(<GanttChart title="Einsätze" rows={named} label="ort" lane="monteur" />);
    const bar = (name: string) => screen.getByRole("button", { name: new RegExp(`^Anna Keller, ${name}:`) });
    expect(bar("Lange Montage").textContent).toContain("Lange Montage");
    expect(bar("Kurz").textContent).toBe("");
    expect(screen.getByText("Ende").getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByText("Abnahme Lagerhalle Nordstadt")).toBeNull();
    expect(screen.queryByText("Kurz")).toBeNull();
    fireEvent.pointerDown(bar("Abnahme Lagerhalle Nordstadt"));
    expect(tips().map((one) => one.textContent)).toEqual(["Abnahme Lagerhalle Nordstadt"]);
    fireEvent.pointerDown(document.body);
    expect(tips()).toHaveLength(0);
  });

  // the window is four to eight weeks around today: what lies wholly outside it waits behind „+N weitere“
  it("leaves what lies outside the window for „+N weitere“, and the sheet shows it", () => {
    card(false, 600, 0);
    const spans = [[-60, -58], [-2, 3], [1, 5], [10, 20], [90, 95]];
    const far = spans.map(([from, to], at) => ({ id: `r${at}`, _title: `Einsatz ${at + 1}`, start: day(Number(from)), end: day(Number(to)) }));
    render(<GanttChart title="Einsätze" rows={far} />);
    expect(shown()).toEqual(["Einsatz 2", "Einsatz 3", "Einsatz 4"]);
    expect(more()).toBe("+2 weitere");
    fireEvent.click(screen.getByRole("button", { name: "+2 weitere" }));
    expect(within(screen.getByRole("dialog")).getAllByRole("listitem")).toHaveLength(far.length);
  });

  it("counts the lines it leaves out, not their bars", () => {
    card(false, 600, 0);
    const many = Array.from({ length: 60 }, (_, at) => ({ id: `m${at}`, _title: `Monteur ${at % 20}: Einsatz ${at}`, start: day(Math.floor(at / 20) * 3), end: day(Math.floor(at / 20) * 3 + 1) }));
    render(<GanttChart title="Einsätze" rows={many} />);
    expect(shown()).toHaveLength(13);
    expect(more()).toBe("+7 weitere");
  });
});
