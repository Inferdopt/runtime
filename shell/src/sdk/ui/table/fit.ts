import { CELL_PX, CHIP_EXTRA, CHIP_PX, FACE, PILL_GAP, PILL_PAD, PILL_PX, stackWidth } from "./Cell";
import { longestPiece, textWidth } from "./lines";
import type { Row, TableColumn } from "./types";
import { defaultTotal, formatNumberValue, listOf, numberKind, numericOf, optionLabel, textOf, totalText, typeOf, valueOf } from "./values";

// How wide a column starts: the room its content needs, as the shell's lists fit their columns (lib/fit.ts,
// ListScreen.tsx `needed`): its heading with the type icon and the sort arrow, folded onto two lines only between
// words; its widest value, a text up to 220 px on one line and then on two, never narrower than its longest word (up
// to 280 px: a link or an id longer than that is cut inside); a pill or a chip whole, two of several, a stack of
// faces; the footer's sum. Measured on the first rows, so 5,000 rows cost no more than 300; never wider than 340 px.

const SAMPLE = 300;
// a text keeps one line up to this, then runs onto two (the shell's LONGEST_TEXT)
const LONGEST_TEXT = 220;
// a word no line can break (a link, an id) widens its column up to this
const LONGEST_PIECE = 280;
const HEAD_PX = 12.5;
// the heading's icon and gap, the sort arrow and gap
const HEAD_EXTRA = 14 + 6 + 12 + 6;
// a cell's 16 px either side; the first column has its left in the gutter
export const PAD = 32;
const LEAST = 72;
const MOST = 340;

// a heading on one line, and folded onto two between its words (the narrower of its splits)
function headingNeeds(label: string): { one: number; two: number } {
  const words = label.split(" ").filter(Boolean);
  const width = (text: string) => textWidth(text, HEAD_PX, 500);
  const splits = words.slice(1).map((_, index) => Math.max(width(words.slice(0, index + 1).join(" ")), width(words.slice(index + 1).join(" "))));
  return { one: width(label) + HEAD_EXTRA, two: Math.min(width(label), ...splits) + HEAD_EXTRA };
}

function valueNeeds(value: unknown, column: TableColumn, first: boolean): number {
  const type = typeOf(column);
  const kind = numberKind(column);
  if (kind) {
    const number = numericOf(value);
    return number === null ? 0 : textWidth(formatNumberValue(kind, number, column), CELL_PX, 400, true);
  }
  const words = (text: string, px = CELL_PX, weight = 400) => Math.max(Math.min(textWidth(text, px, weight), LONGEST_TEXT), Math.min(longestPiece(text, px, weight), LONGEST_PIECE));
  if (first) return words(textOf(value, column), CELL_PX, 500) + (type === "person" ? FACE : 0);
  switch (type) {
    case "status":
      return textWidth(textOf(value, column), PILL_PX, 500) + PILL_PAD;
    case "labels": {
      const items = listOf(value);
      const plus = items.length > 2 ? textWidth(`+${items.length - 2}`, 12) + 6 : 0;
      return (
        items.slice(0, 2).reduce((sum, item, index) => {
          const option = column.options?.find((candidate) => candidate.value === item);
          return sum + textWidth(option ? optionLabel(option) : item, PILL_PX, 500) + PILL_PAD + (index ? PILL_GAP : 0);
        }, 0) + plus
      );
    }
    case "person": {
      const ids = listOf(value);
      const names = textOf(value, column);
      if (ids.length < 2) return words(names) + FACE;
      // two first names beside their faces; three and more as faces, the names under the pointer
      if (ids.length > 2) return stackWidth(ids.length);
      return stackWidth(2) + 6 + textWidth(names.split(", ").map((name) => name.split(/\s+/)[0]).join(", "), CELL_PX);
    }
    case "check":
      return 16;
    case "link": {
      const ids = listOf(value);
      if (ids.length < 2) return words(textOf(value, column), CHIP_PX) + CHIP_EXTRA;
      return Math.min(textWidth(column.targets?.find((target) => target.id === ids[0])?.title ?? String(ids[0]), CHIP_PX), LONGEST_TEXT) + CHIP_EXTRA + textWidth(`+${ids.length - 1}`, 12) + 6;
    }
    case "email":
    case "phone":
    case "url":
      return words(textOf(value, column).replace(/^https?:\/\//, "")) + 18;
    case "date":
      return textWidth(textOf(value, column), CELL_PX);
    default:
      return words(textOf(value, column));
  }
}

export function fitWidth(column: TableColumn, first: boolean, rows: Row[], columns: Map<string, TableColumn>): number {
  if (column.width) return column.width;
  let widest = 0;
  for (const row of rows.slice(0, SAMPLE)) widest = Math.max(widest, valueNeeds(valueOf(row, column, columns), column, first));
  // the footer's sum of all rows (a total of millions is wider than any of its values)
  const total = first ? "none" : defaultTotal(column, false);
  if (total === "sum" || total === "avg") widest = Math.max(widest, textWidth(totalText(rows.map((row) => valueOf(row, column, columns)), column, total, ["", ""]), CELL_PX, 600, true));
  // the heading folds onto two lines only where one line would make the column much wider than its values
  const heading = headingNeeds(column.label);
  const needs = Math.max(widest, Math.min(heading.one, Math.max(widest, heading.two) * 1.5)) + (first ? PAD / 2 : PAD);
  return Math.ceil(Math.min(MOST, Math.max(LEAST, needs)));
}

// columns of words take what a wide card has over; numbers, days, steps and ticks keep their fitted width
const GROWS = new Set(["text", "labels", "person", "link", "email", "url"]);
export const grows = (column: TableColumn) => GROWS.has(typeOf(column));

// The widths over the whole `room` where the columns need less: what is over goes to the columns that `grow` (else to
// every one not `held`), each by its share of their widths, so the table spans its card. Where they need more, they
// stay as they are and the table scrolls sideways. A column `held` (widened by hand) keeps its width.
export function spread(widths: number[], room: number, grow: boolean[], held: boolean[]): number[] {
  const over = Math.floor(room - widths.reduce((sum, width) => sum + width, 0));
  if (over <= 0) return widths;
  const free = widths.map((_, index) => !held[index]);
  const takers = free.some((open, index) => open && grow[index]) ? free.map((open, index) => open && grow[index]) : free;
  const share = widths.reduce((sum, width, index) => sum + (takers[index] ? width : 0), 0);
  if (!share) return widths;
  const wider = widths.map((width, index) => (takers[index] ? width + Math.floor((over * width) / share) : width));
  // the pixels the rounding left go to the last taker
  const last = takers.lastIndexOf(true);
  wider[last] = (wider[last] ?? 0) + over - wider.reduce((sum, width, index) => sum + width - (widths[index] ?? 0), 0);
  return wider;
}
