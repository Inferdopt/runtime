// How wide a piece of text will be drawn, so room can be shared by what there is to read before anything is laid
// out. Outside a browser (tests) it is an estimate from the number of characters.
const PER_CHAR = 0.52;
let context: CanvasRenderingContext2D | null | undefined;
let family = "sans-serif";

export function textWidth(text: string, px: number, weight = 400): number {
  if (context === undefined) {
    context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    if (context) family = getComputedStyle(document.body).fontFamily;
  }
  if (!context) return text.length * px * PER_CHAR;
  context.font = `${weight} ${px}px ${family}`;
  return context.measureText(text).width;
}

// A text that stands in `width`: as it is when it fits, else its longest start with „…“ (a label in an SVG, which
// cannot cut with CSS).
export function cutToWidth(text: string, px: number, width: number, weight = 400): string {
  if (textWidth(text, px, weight) <= width) return text;
  let [low, high] = [0, text.length];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (textWidth(`${text.slice(0, middle)}…`, px, weight) <= width) low = middle;
    else high = middle - 1;
  }
  return `${text.slice(0, low)}…`;
}
