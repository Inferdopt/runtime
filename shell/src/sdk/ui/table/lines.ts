// Text on at most two lines of a cell, broken only between whole words, never inside one (after the shell's
// lib/lines.ts and lib/measure.ts, proto/workshop-overhaul 2026-12-10: „Arbeitsplatz 4 (Schrauber-Zuleit…“ was a
// word cut in a list cell). Measured on a canvas in the table's font, so nothing waits for layout and 5,000 rows cost
// only the rows on screen.

const PER_CHAR = 0.52;
let context: CanvasRenderingContext2D | null | undefined;
let family = "sans-serif";
const cache = new Map<string, number>();

// How wide a piece of text is drawn at `px` and `weight` in the page's font. `tabular`: as numbers stand in a cell
// (`tabular-nums`), where every digit is as wide as the widest. A canvas knows no `font-variant-numeric` (its
// „-12.150,00 €“ is 12 px narrower than the cell's, so amounts were cut), so these are measured on a hidden span.
export function textWidth(text: string, px: number, weight = 400, tabular = false): number {
  if (context === undefined) {
    context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    if (context) family = getComputedStyle(document.body).fontFamily;
  }
  if (!context) return text.length * px * PER_CHAR;
  const key = `${weight}|${px}|${tabular ? "t" : ""}|${text}`;
  const known = cache.get(key);
  if (known !== undefined) return known;
  context.font = `${weight} ${px}px ${family}`;
  const width = tabular ? spanWidth(text, context.font) : context.measureText(text).width;
  if (cache.size > 20000) cache.clear();
  cache.set(key, width);
  return width;
}

let ruler: HTMLSpanElement | null = null;
function spanWidth(text: string, font: string): number {
  if (!ruler?.isConnected) {
    ruler = document.createElement("span");
    ruler.setAttribute("aria-hidden", "true");
    ruler.style.cssText = "position:fixed;left:-10000px;top:0;visibility:hidden;white-space:pre;contain:layout style";
    document.body.append(ruler);
  }
  ruler.style.font = font;
  // after `font`, which sets every variant back to normal
  ruler.style.fontVariantNumeric = "tabular-nums";
  ruler.textContent = text;
  return ruler.getBoundingClientRect().width;
}

// once the page's own font is there, what was measured before it was another font's width
export function forgetWidths() {
  cache.clear();
  context = undefined;
}

// the pieces a line may end after: words with the space before them, a hyphenated word after its hyphen; words a
// no-break space holds together stay one piece while it fits a line
const piecesOf = (text: string) =>
  text
    .split(/[ \t\n\r]+/)
    .filter(Boolean)
    .flatMap((word, at) => word.split(/(?<=[\p{L}\d]-)(?=\p{L})|(?<=\d–)(?=\d)/u).map((part, inner) => (at > 0 && inner === 0 ? ` ${part}` : part)));
const loosened = (piece: string) => piecesOf(piece.replace(/\u00a0/g, " ")).map((part, at) => (at === 0 && piece.startsWith(" ") ? ` ${part}` : part));

// The widest piece of a text no line can break: the least room it needs.
export function longestPiece(text: string, px: number, weight = 400): number {
  return Math.max(0, ...piecesOf(text).map((piece) => textWidth(piece.trim(), px, weight)));
}

// The longest start of a piece that stands with „…“ in `width` (an address or an id no line can hold).
function cutInside(piece: string, width: number, measure: (text: string) => number): string {
  let low = 0;
  let high = piece.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(`${piece.slice(0, middle)}…`) <= width) low = middle;
    else high = middle - 1;
  }
  return `${piece.slice(0, low)}…`;
}

// A text on at most `most` lines of `width`, broken between words or after a word's hyphen; what does not fit ends
// after the last whole word with „ …“. Only a piece wider than a whole line (a link, an id) is cut inside, on a line of
// its own.
export function wordLines(text: string, width: number, measure: (text: string) => number, most: number): { lines: string[]; cut: boolean } {
  const pieces = piecesOf(text);
  const lines: string[][] = [];
  let next = 0;
  while (next < pieces.length && lines.length < most) {
    if (pieces[next]!.includes("\u00a0") && measure(pieces[next]!.trimStart().replace(/\u00a0/g, " ")) > width) pieces.splice(next, 1, ...loosened(pieces[next]!));
    const first = pieces[next]!.trimStart();
    if (measure(first) > width) return { lines: [...lines.map((line) => line.join("").replace(/\u00a0/g, " ")), cutInside(first, width, measure)], cut: true };
    const line = [first];
    next += 1;
    while (next < pieces.length && measure(line.join("") + pieces[next]) <= width) line.push(pieces[next++]!);
    lines.push(line);
  }
  const plain = (rows: string[]) => rows.map((line) => line.replace(/\u00a0/g, " "));
  if (next >= pieces.length) return { lines: plain(lines.map((line) => line.join(""))), cut: false };
  const placed = lines.flatMap((line, row) => line.map((piece) => ({ row, piece })));
  const ends = (at: number) => (pieces[at + 1] ?? " ").startsWith(" ") || /–$/.test(pieces[at]!);
  const bare = (line: string) => line.replace(/[\s\u00a0]*[·–-]$/, "");
  for (let keep = placed.length; keep > 0; keep -= 1) {
    if (!ends(keep - 1)) continue;
    const rows = placed.slice(0, keep).reduce<string[]>((made, { row, piece }) => {
      made[row] = made[row] === undefined ? piece.trimStart() : made[row] + piece;
      return made;
    }, []);
    const last = rows.length - 1;
    if (measure(`${bare(rows[last]!)} …`) <= width) return { lines: plain([...rows.slice(0, last), `${bare(rows[last]!)} …`]), cut: true };
    if (rows.length < most) return { lines: plain([...rows, "…"]), cut: true };
  }
  // no word ends where the room ends (an id joined by hyphens): the last line is cut inside
  const rows = lines.map((line) => line.join(""));
  const last = rows.length - 1;
  return { lines: plain([...rows.slice(0, last), cutInside(rows[last] + pieces.slice(next).join(""), width, measure)]), cut: true };
}
