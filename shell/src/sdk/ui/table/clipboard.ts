// Ranges as tab-separated text, the way Excel, Numbers and Google Sheets copy and paste them: a cell with a tab,
// a line break or a quote is quoted, quotes inside doubled.

export function toTSV(matrix: string[][]): string {
  return matrix.map((line) => line.map(quoted).join("\t")).join("\n");
}

const quoted = (cell: string) => (/[\t\n\r"]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);

export function parseTSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let i = 0;
  const source = text.replace(/\r\n?/g, "\n");
  while (i < source.length) {
    const char = source[i] as string;
    if (inQuotes) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i += 2;
        continue;
      }
      if (char === '"') inQuotes = false;
      else cell += char;
      i += 1;
      continue;
    }
    if (char === '"' && cell === "") inQuotes = true;
    else if (char === "\t") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
    i += 1;
  }
  // Excel ends with a line break: no empty last row from it
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
