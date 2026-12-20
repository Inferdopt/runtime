import { Component, createElement, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { catalog } from "../catalog";
import { BASIC_GROUPS, type CatalogEntry } from "../contract";
import { casesOf, type Case } from "./cases";
import { measure, type Box, type CheckOptions } from "./checks";

// The Grenzfall-Bank's page (bank.html): one catalog entry with one hard case at a time, laid out as the gallery lays
// it out, so scripts/grenzfall-bank.mjs can draw, measure and photograph it. Everything it needs is on `window.bank`.

// parts that bring their own card stand without the white tile, as in the gallery
const OWN_CARD = new Set(["card", "form", "voice-recorder"]);
// the height grid of the design line (tokens.json `height`), chart cards 292 px under 720 px
const NARROW = 720;
function gridOf(entry: CatalogEntry): number | undefined {
  if (entry.group === "Diagramme" && entry.id !== "main") return innerWidth < NARROW ? 292 : 340;
  if (entry.group === "Kennzahlen") return 136;
  if (entry.group === "Ansichten") return 704;
  return undefined;
}

type Shown = { entry: CatalogEntry; item: Case; error?: string };
let setShown: (shown: Shown) => void = () => undefined;
let current: Shown | null = null;
const cases = new Map<string, Case[]>();
const casesFor = (entry: CatalogEntry) => {
  if (!cases.has(entry.id)) {
    cases.clear();
    cases.set(entry.id, casesOf(entry));
  }
  return cases.get(entry.id) ?? [];
};
const frames = (count: number) => new Promise<void>((done) => {
  const step = (left: number) => (left ? requestAnimationFrame(() => step(left - 1)) : done());
  step(count);
});
const byId = (id: string) => {
  const entry = catalog.find((one) => one.id === id);
  if (!entry) throw new Error(`unbekannt: ${id}`);
  return entry;
};

const bank = {
  list: () => catalog.map((entry) => ({ id: entry.id, name: entry.name, title: entry.title, group: entry.group, cases: casesFor(entry).map(({ id, title, many, today }) => ({ id, title, many, today })) })),
  async show(id: string, caseId: string) {
    const entry = byId(id);
    const item = casesFor(entry).find((one) => one.id === caseId);
    if (!item) throw new Error(`kein Fall ${caseId} für ${id}`);
    current = { entry, item };
    setShown(current);
    scrollTo(0, 0);
    await frames(3);
    await new Promise((done) => setTimeout(done, 60));
    await frames(2);
    return { error: current.error };
  },
  check(phone: boolean) {
    const article = document.querySelector("[data-bank]");
    if (!article || !current) throw new Error("nichts gezeichnet");
    const holder = article.firstElementChild ?? article;
    const card = holder.firstElementChild ?? holder;
    const tile = BASIC_GROUPS.includes(current.entry.group as (typeof BASIC_GROUPS)[number]) && !OWN_CARD.has(current.entry.id);
    const options: CheckOptions = { phone, grid: gridOf(current.entry) };
    return measure(article, tile ? holder : card, card, options);
  },
  // boxes drawn over the page for the photo, and the frame of the photo itself
  mark(boxes: Box[], frame: Box) {
    bank.unmark();
    const layer = document.createElement("div");
    layer.dataset.bankSkip = "";
    layer.id = "bank-marks";
    const place = (box: Box, look: string) => {
      const mark = document.createElement("div");
      mark.setAttribute("style", `position:absolute;left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px;pointer-events:none;${look}`);
      layer.append(mark);
      return mark;
    };
    for (const box of boxes) place({ x: box.x - 3, y: box.y - 3, w: box.w + 6, h: box.h + 6 }, "outline:2px solid #c2341f;outline-offset:0;border-radius:4px;background:rgb(194 52 31 / 0.08)");
    place(frame, "").id = "bank-frame";
    document.body.append(layer);
  },
  unmark: () => document.getElementById("bank-marks")?.remove(),
  article: () => {
    const rect = document.querySelector("[data-bank]")?.getBoundingClientRect();
    return rect ? { x: rect.left + scrollX, y: rect.top + scrollY, w: rect.width, h: rect.height } : null;
  },
};
(window as unknown as { bank: typeof bank }).bank = bank;

// a component that throws is a finding, not a white page
class Catch extends Component<{ children: ReactNode }, { error?: string }> {
  state: { error?: string } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  componentDidCatch(error: unknown) {
    if (current) current.error = error instanceof Error ? error.message : String(error);
  }
  render() {
    return this.state.error ? <p>{`Absturz: ${this.state.error}`}</p> : this.props.children;
  }
}

export function Bank() {
  const [shown, show] = useState<Shown | null>(null);
  useEffect(() => {
    setShown = show;
  }, []);
  if (!shown) return <p className="p-6">Grenzfall-Bank bereit</p>;
  const { entry, item } = shown;
  const basic = BASIC_GROUPS.includes(entry.group as (typeof BASIC_GROUPS)[number]);
  const tile = basic && !OWN_CARD.has(entry.id);
  return (
    <main className="mx-auto flex max-w-[1240px] flex-col gap-12 px-6 py-12 narrow:gap-8 narrow:px-4 narrow:py-6">
      <div className={cn("grid gap-6 narrow:grid-cols-1 narrow:gap-8", basic ? "grid-cols-3 max-[64rem]:grid-cols-2" : "grid-cols-2 min-[1600px]:grid-cols-3")}>
        <article data-bank={`${entry.id}:${item.id}`} className={cn("flex min-w-0 flex-col gap-3", entry.wide && "col-span-full")}>
          <div className={cn("flex min-h-0 flex-1 flex-col", tile && "justify-center rounded-card border border-(--ui-line) bg-(--ui-card) p-6 narrow:p-4", tile && entry.id === "page" && "bg-surface p-0 narrow:p-0")}>
            <Catch key={`${entry.id}:${item.id}`}>{createElement(entry.component as ComponentType<Record<string, unknown>>, item.props)}</Catch>
          </div>
        </article>
      </div>
    </main>
  );
}
