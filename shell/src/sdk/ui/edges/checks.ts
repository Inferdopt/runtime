// What the Grenzfall-Bank looks for in one drawn component (scripts/grenzfall-bank.mjs): words on top of each other,
// words past their card or cut without „…“, marks too thin to see or tap, a card off the height grid, a page that
// scrolls sideways, text too faint, and whether many entries end in „+N weitere“. Boxes are in page coordinates.

export type Box = { x: number; y: number; w: number; h: number };
export type CheckId = "kollision" | "ragt-heraus" | "abgeschnitten" | "marke-klein" | "ziel-klein" | "hoehe" | "seitwaerts" | "kontrast";
// `sig` says which issues are the same across data: a text of the problem without its numbers, or empty when the data
// is what makes it
export type Issue = { check: CheckId; sentence: string; sig: string; boxes: Box[]; count: number };
export type Measured = { issues: Issue[]; tinyMarks: number; hasMore: boolean; cardHeight: number; texts: number };
export type CheckOptions = { phone: boolean; grid?: number };

const MAX_TEXTS = 4000;
const MAX_BOXES = 8;
const TARGET = 24;
const MIN_MARK = 3;
const MORE = /\+\s?[\d.]+\s+weitere|\d+\s+weitere/;
const TARGETS = "button,a[href],input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[role=checkbox],[role=switch],[role=radio],[role=option],[role=menuitem],[role=slider],[tabindex]:not([tabindex='-1'])";
const MARKS = ["--ui-ramp-1", "--ui-ramp-2", "--ui-ramp-3", "--ui-ramp-4", "--ui-ramp-5", "--ui-rest", "--ui-heat-1", "--ui-heat-2", "--ui-heat-3", "--ui-heat-4", "--ui-heat-5"];

type Rect = { left: number; top: number; right: number; bottom: number };
type Rgba = [number, number, number, number];
type Seen = { node: Text; element: Element; words: string; rects: Rect[]; seen: Rect[]; cutBy: Element | null; ellipsis: boolean };

const toBox = (rect: Rect): Box => ({ x: rect.left + scrollX, y: rect.top + scrollY, w: rect.right - rect.left, h: rect.bottom - rect.top });
const rectOf = (element: Element) => element.getBoundingClientRect();
const cut = (a: Rect, b: Rect): Rect => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
const width = (rect: Rect) => Math.max(0, rect.right - rect.left);
const height = (rect: Rect) => Math.max(0, rect.bottom - rect.top);
const snippet = (words: string) => (words.length > 36 ? `${words.slice(0, 34)}…` : words);
const more = (count: number, one: string, many: string) => (count > 2 ? ` und ${count - 1} weitere ${many}` : count === 2 ? ` und ein weiterer ${one}` : "");

// any CSS colour as numbers, through a canvas that knows every notation
const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
const colours = new Map<string, Rgba>();
function rgba(colour: string): Rgba {
  const known = colours.get(colour);
  if (known) return known;
  let found: Rgba = [0, 0, 0, 0];
  if (paint && colour && colour !== "none" && colour !== "transparent") {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = "rgba(0,0,0,0)";
    paint.fillStyle = colour;
    paint.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = paint.getImageData(0, 0, 1, 1).data;
    found = [r, g, b, a / 255];
  }
  colours.set(colour, found);
  return found;
}
const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgba) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const over = (top: Rgba, below: Rgba): Rgba => {
  const alpha = top[3];
  return [top[0] * alpha + below[0] * (1 - alpha), top[1] * alpha + below[1] * (1 - alpha), top[2] * alpha + below[2] * (1 - alpha), 1];
};
const ratioOf = (a: Rgba, b: Rgba) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};

export function measure(article: Element, bound: Element, card: Element, options: CheckOptions): Measured {
  const styles = new Map<Element, CSSStyleDeclaration>();
  const style = (element: Element) => {
    let found = styles.get(element);
    if (!found) styles.set(element, (found = getComputedStyle(element)));
    return found;
  };
  const opacity = (element: Element) => {
    let product = 1;
    for (let node: Element | null = element; node && node !== document.body; node = node.parentElement) product *= Number(style(node).opacity);
    return product;
  };
  const issues: Issue[] = [];
  const add = (check: CheckId, sentence: string, sig: string, rects: Rect[], count = rects.length) => issues.push({ check, sentence, sig, boxes: rects.slice(0, MAX_BOXES).map(toBox), count });

  // every layer counts for what lies under a point, pointer-events or not
  const pointer = document.createElement("style");
  pointer.textContent = "*{pointer-events:auto!important}";
  document.head.append(pointer);

  // the texts a person sees, with what of them can be seen and what cuts them
  const texts: Seen[] = [];
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode() as Text | null; node && texts.length < MAX_TEXTS; node = walker.nextNode() as Text | null) {
    const words = (node.textContent ?? "").replace(/\s+/g, " ").trim();
    const element = node.parentElement;
    if (!words || !element || element.closest("[data-bank-skip]")) continue;
    if (style(element).visibility === "hidden" || opacity(element) < 0.05) continue;
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0.5 && rect.height > 0.5).map((rect) => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }));
    if (!rects.length) continue;
    let seen = rects;
    let cutBy: Element | null = null;
    let ellipsis = false;
    let hidden = false;
    for (let up: Element | null = element; up && up !== document.body; up = up.parentElement) {
      const look = style(up);
      if (look.textOverflow === "ellipsis" || (look.webkitLineClamp && look.webkitLineClamp !== "none")) ellipsis = true;
      if (look.clipPath !== "none" || (look.clip && look.clip !== "auto")) hidden = true;
      if (look.overflowX === "visible" && look.overflowY === "visible") continue;
      const frame = rectOf(up);
      if (width(frame) <= 2 || height(frame) <= 2) hidden = true;
      const next = seen.map((rect) => cut(rect, frame));
      const shorter = next.some((rect, at) => width(seen[at]!) - width(rect) > 2 || height(seen[at]!) - height(rect) > 2);
      // a box that scrolls keeps what it cuts reachable
      if (shorter && !/auto|scroll/.test(look.overflowX + look.overflowY)) cutBy ??= up;
      seen = next;
    }
    if (hidden) continue;
    seen = seen.filter((rect) => width(rect) > 0.5 && height(rect) > 0.5);
    if (!seen.length) continue;
    texts.push({ node, element, words, rects, seen, cutBy, ellipsis });
  }

  // cut without „…“
  const shortened = texts.filter((text) => text.cutBy && !text.ellipsis && !text.words.includes("…"));
  if (shortened.length) add("abgeschnitten", `„${snippet(shortened[0]!.words)}“${more(shortened.length, "Text", "Texte")} ${shortened.length > 1 ? "werden" : "wird"} abgeschnitten, ohne dass „…“ dasteht.`, "", shortened.map((text) => text.rects[0]!), shortened.length);

  // past the card
  const edge = rectOf(bound);
  const outside = texts.filter((text) => text.seen.some((rect) => rect.left < edge.left - 1 || rect.right > edge.right + 1 || rect.top < edge.top - 1 || rect.bottom > edge.bottom + 1));
  if (outside.length) {
    const far = Math.round(Math.max(...outside.flatMap((text) => text.seen.map((rect) => Math.max(edge.left - rect.left, rect.right - edge.right, edge.top - rect.top, rect.bottom - edge.bottom)))));
    add("ragt-heraus", `„${snippet(outside[0]!.words)}“${more(outside.length, "Text", "Texte")} ${outside.length > 1 ? "ragen" : "ragt"} bis ${far} px über die Karte hinaus.`, "", outside.map((text) => text.seen[0]!), outside.length);
  }

  // words on words: line boxes shrunk to the glyphs' middle, bucketed so thousands of texts stay quick
  const lines = texts.flatMap((text, owner) => text.seen.map((rect) => ({ owner, rect: { ...rect, top: rect.top + height(rect) * 0.15, bottom: rect.bottom - height(rect) * 0.15 } })));
  const buckets = new Map<string, number[]>();
  const CELL = 64;
  lines.forEach((line, at) => {
    for (let x = Math.floor(line.rect.left / CELL); x <= Math.floor(line.rect.right / CELL); x += 1)
      for (let y = Math.floor(line.rect.top / CELL); y <= Math.floor(line.rect.bottom / CELL); y += 1) {
        const key = `${x}:${y}`;
        buckets.set(key, [...(buckets.get(key) ?? []), at]);
      }
  });
  // both words are drawn at the point: the upper one is on top, and nothing opaque of its own lies over the lower one
  // (a sticky footer over a scrolled row is not a collision)
  const bothDrawn = (one: Element, two: Element, x: number, y: number) => {
    const stack = document.elementsFromPoint(x, y);
    const at = (element: Element) => stack.findIndex((layer) => layer === element || element.contains(layer));
    const [upper, lower] = at(one) <= at(two) ? [one, two] : [two, one];
    const from = at(upper);
    const to = at(lower);
    if (from < 0 || to < 0) return false;
    if (stack.slice(0, from).some((layer) => !layer.contains(upper) && rgba(style(layer).backgroundColor)[3] > 0.9)) return false;
    return !stack.slice(from, to).some((layer) => !layer.contains(lower) && !layer.closest("[data-bank-skip]") && rgba(style(layer).backgroundColor)[3] > 0.9);
  };
  const pairs = new Map<string, Rect>();
  for (const members of buckets.values())
    for (let i = 0; i < members.length; i += 1)
      for (let j = i + 1; j < members.length; j += 1) {
        const a = lines[members[i]!]!;
        const b = lines[members[j]!]!;
        if (a.owner === b.owner) continue;
        const both = cut(a.rect, b.rect);
        if (width(both) < 2 || height(both) < 2) continue;
        const key = `${Math.min(a.owner, b.owner)}:${Math.max(a.owner, b.owner)}`;
        if (pairs.has(key)) continue;
        if (!bothDrawn(texts[a.owner]!.element, texts[b.owner]!.element, both.left + width(both) / 2, both.top + height(both) / 2)) continue;
        pairs.set(key, { left: Math.min(a.rect.left, b.rect.left), top: Math.min(a.rect.top, b.rect.top), right: Math.max(a.rect.right, b.rect.right), bottom: Math.max(a.rect.bottom, b.rect.bottom) });
      }
  if (pairs.size) {
    const [first] = pairs.keys();
    const [a, b] = (first ?? "0:0").split(":").map(Number) as [number, number];
    add("kollision", `„${snippet(texts[a]!.words)}“ und „${snippet(texts[b]!.words)}“ liegen übereinander${pairs.size > 1 ? `, dazu ${pairs.size - 1} ${pairs.size > 2 ? "weitere Stellen" : "weitere Stelle"}` : ""}.`, "", [...pairs.values()], pairs.size);
  }

  // marks: data colours filling a shape or a box without words, thinner than 3 px
  const palette = new Set(MARKS.map((name) => rgba(getComputedStyle(document.documentElement).getPropertyValue(name).trim()).join(",")));
  const tiny: Rect[] = [];
  for (const element of article.querySelectorAll("rect,path,circle,ellipse,polygon,div,span")) {
    const look = style(element);
    const svg = element instanceof SVGElement;
    if (!svg && element.textContent?.trim()) continue;
    const fill = rgba(svg ? look.fill : look.backgroundColor);
    if (fill[3] < 0.05 || !palette.has([fill[0], fill[1], fill[2], 1].join(","))) continue;
    const rect = rectOf(element);
    if (rect.width <= 0 || rect.height <= 0 || look.visibility === "hidden") continue;
    if (Math.min(rect.width, rect.height) < MIN_MARK) tiny.push(rect);
  }

  // targets a finger cannot hit: under 24 px, unless a 24 px circle around it touches no other target
  if (options.phone) {
    const targets = [...article.querySelectorAll(TARGETS)].filter((element) => !element.matches(":disabled,[aria-disabled=true]") && style(element).visibility !== "hidden").map((element) => ({ element, rect: rectOf(element) })).filter(({ rect }) => rect.width > 0 && rect.height > 0).slice(0, 600);
    const small = targets.filter(({ element, rect }) => {
      if (rect.width >= TARGET && rect.height >= TARGET) return false;
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      return targets.some((other) => other.element !== element && !other.element.contains(element) && !element.contains(other.element) && Math.max(other.rect.left - x, 0, x - other.rect.right) ** 2 + Math.max(other.rect.top - y, 0, y - other.rect.bottom) ** 2 < (TARGET / 2) ** 2);
    });
    const byName = new Map<string, typeof small>();
    for (const target of small) {
      // one finding per size: the same control repeated is one thing to change
      const key = `${Math.round(target.rect.width)}×${Math.round(target.rect.height)}`;
      byName.set(key, [...(byName.get(key) ?? []), target]);
    }
    for (const [key, group] of byName) {
      const { element, rect } = group[0]!;
      const name = snippet((element.getAttribute("aria-label") || (element as HTMLElement).innerText || element.tagName.toLowerCase()).replace(/\s+/g, " ").trim());
      add("ziel-klein", `„${name}“ ist nur ${Math.round(rect.width)} × ${Math.round(rect.height)} px groß und liegt zu dicht an anderen Zielen${group.length > 1 ? `, wie ${group.length - 1} weitere` : ""}.`, key, group.map((target) => target.rect), group.length);
    }
  }

  // the card's height against the grid
  const cardHeight = Math.round(rectOf(card).height * 10) / 10;
  if (options.grid && Math.abs(cardHeight - options.grid) > 1.5) add("hoehe", `Die Karte ist ${Math.round(cardHeight)} px hoch statt ${options.grid} px.`, `${Math.round(cardHeight)}`, [rectOf(card)]);

  // the page scrolls sideways
  const page = document.documentElement;
  if (page.scrollWidth > innerWidth + 1) {
    const wide = [...article.querySelectorAll("*")].map(rectOf).filter((rect) => rect.right > innerWidth + 1).slice(-MAX_BOXES);
    add("seitwaerts", `Die Seite scrollt ${page.scrollWidth - innerWidth} px seitwärts.`, "", wide.length ? wide : [rectOf(article)]);
  }

  // contrast of each text against what lies under its middle (all layers, pointer-events or not)
  // one finding per needed ratio, told by its faintest text: the colours vary a little with what lies under them
  const faint = new Map<number, { rects: Rect[]; worst: number; words: string }>();
  for (const text of texts) {
    if (text.element.closest(":disabled,[aria-disabled=true]")) continue;
    const look = style(text.element);
    const svg = text.element instanceof SVGElement;
    const colour = rgba(svg ? look.fill : look.color);
    const rect = text.seen[0]!;
    const layers: Rgba[] = [];
    for (const below of document.elementsFromPoint(rect.left + width(rect) / 2, rect.top + height(rect) / 2)) {
      if (below.closest("[data-bank-skip]")) continue;
      const under = style(below);
      const shape = below instanceof SVGGeometryElement && !(below instanceof SVGTextContentElement);
      if (below instanceof SVGElement && !shape) continue;
      const fill = rgba(shape ? under.fill : under.backgroundColor);
      const alpha = fill[3] * (shape ? Number(under.fillOpacity) * Number(under.opacity) : Number(under.opacity));
      if (alpha < 0.02) continue;
      layers.push([fill[0], fill[1], fill[2], alpha]);
      if (alpha > 0.98) break;
    }
    const back = layers.reduceRight<Rgba>((below, layer) => over(layer, below), [255, 255, 255, 1]);
    const seenColour = over([colour[0], colour[1], colour[2], colour[3] * opacity(text.element)], back);
    const size = parseFloat(look.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(look.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    const ratio = ratioOf(seenColour, back);
    if (ratio >= need) continue;
    const known = faint.get(need) ?? { rects: [], worst: need, words: text.words };
    known.rects.push(rect);
    if (ratio < known.worst) Object.assign(known, { worst: ratio, words: text.words });
    faint.set(need, known);
  }
  pointer.remove();
  const decimal = (value: number) => value.toFixed(1).replace(".", ",");
  for (const [need, { rects, worst, words }] of faint) add("kontrast", `„${snippet(words)}“${more(rects.length, "Text", "Texte")} ${rects.length > 1 ? "haben" : "hat"} zu wenig Kontrast, am wenigsten ${decimal(Math.floor(worst * 10) / 10)} : 1 (nötig ${decimal(need)} : 1).`, `${need}`, rects, rects.length);

  const words = texts.map((text) => text.words).join(" ");
  if (tiny.length) add("marke-klein", `${tiny.length} ${tiny.length > 1 ? "Marken sind" : "Marke ist"} dünner als ${MIN_MARK} px.`, "", tiny, tiny.length);
  return { issues, tinyMarks: tiny.length, hasMore: MORE.test(words) || MORE.test((article as HTMLElement).innerText ?? ""), cardHeight, texts: texts.length };
}
