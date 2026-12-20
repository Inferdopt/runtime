// Short lists that stand side by side (a dashboard) show whole values: each gets the columns its width has room
// for, and when a list would be left with too little, fewer lists stand in a row.
export type Measured = { name: string; width: number; keep: boolean; grows: boolean };
type Fitted = { name: string; width: number };

// A fitted table's cells have 10px on each side, the first and the last 24px towards the edge.
export const CELL = 20;
export const EDGE = 14;
const LONGEST_TEXT = 220;

const counted = (column: Measured) => Math.min(column.width, column.grows ? LONGEST_TEXT : Infinity);
const cost = (column: Measured) => counted(column) + CELL;

// `width` is what a column's content needs without padding. The first column always stays; then the ones marked
// `keep` (amounts, what names the record), then the others in their order, each only while it fits whole. Room that is left first lets
// long texts run out, then goes to the text columns after the first by their length (a number in front stays
// narrow), without one to the first column.
export function fitColumns(columns: Measured[], available: number): Fitted[] {
  let room = available - 2 * EDGE;
  // What the chosen long texts still lack to be whole: a further column may not take that from them.
  let lacking = 0;
  const chosen = new Set<string>();
  for (const column of [...columns.filter((one, index) => index === 0 || one.keep), ...columns.filter((one, index) => index > 0 && !one.keep)]) {
    if (chosen.size > 0 && cost(column) > room - lacking) continue;
    chosen.add(column.name);
    room -= cost(column);
    lacking += column.width - counted(column);
  }
  const shown = columns.filter((column) => chosen.has(column.name));
  const more = new Map<string, number>();
  for (const column of shown) {
    more.set(column.name, Math.max(0, Math.min(room, column.width - counted(column))));
    room -= more.get(column.name) ?? 0;
  }
  const growing = shown.filter((column, index) => index > 0 && column.grows);
  const takers = growing.length > 0 ? growing : shown.slice(0, 1);
  const weight = takers.reduce((sum, column) => sum + column.width, 0) || 1;
  return shown.map((column, index) => ({
    name: column.name,
    width: cost(column) + (more.get(column.name) ?? 0) + (index === 0 ? EDGE : 0) + (index === shown.length - 1 ? EDGE : 0) + (takers.includes(column) ? (room * column.width) / weight : 0),
  }));
}

// A list reads only with its second column, the one that says what the row is about (an offer's customer), and
// under its whole head (`heads`: the room its title, count and link need); so many lists share a row as still
// show both.
export function listsPerRow(lists: Measured[][], available: number, heads: number[] = [], most = 3): number {
  for (let side = Math.min(lists.length, most); side > 1; side -= 1) {
    const fits = (columns: Measured[], index: number) => (heads[index] ?? 0) <= available / side && (columns.length < 2 || fitColumns(columns, available / side).some((column) => column.name === columns[1]?.name));
    if (lists.every(fits)) return side;
  }
  return 1;
}
