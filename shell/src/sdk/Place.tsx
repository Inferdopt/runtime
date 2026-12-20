import type { DataRecord, PlaceData } from "../api";
import { PlaceView } from "../canvas/places";
import type { DataTableProps } from "./ui";

export type PlaceProps = {
  // the place's name on the page, as a canvas place's `id`. Default its component and source („table-auftrag“)
  id?: string;
  // an id of the library's catalog (`table`, `combo`, `figure`, …)
  component: string;
  // the part's own props (texts, formats), as a canvas place's
  props?: Record<string, unknown>;
  // its records, as a canvas place's `data`: `source` and, where wanted, `fields`, `filter`, `sort`, `metric`, …
  data?: Pick<PlaceData, "source"> & Partial<PlaceData>;
  // the px a part that fills (a table) takes; without it its catalog height
  height?: number;
  // a table: the first column's name was clicked (to show the entry beside it)
  onOpen?: DataTableProps["onOpen"];
  // a table: what a cell says by its colour, from its row and the field's name ("red", "green", "blue")
  tone?: DataTableProps["tone"];
  // a form: the record it made (to close the dialog it stands in, to open the record)
  onCreated?: (record: DataRecord) => void;
};

// A catalog part wired to its records as a canvas place is (docs/SCREENS.md, "Canvas"), for a page written as code:
// the same reads, writes and rights, drawn by the canvas's own PlaceView. What only code can give a table (a click, a
// colour by the row) or a form (what to do with its record) goes to it with its props. A table opens a record over the
// page by itself and offers what each row may do now.
export function Place({ id, component, props = {}, data, height, onOpen, tone, onCreated }: PlaceProps) {
  const own = { ...props, ...(onOpen ? { onOpen } : {}), ...(tone ? { tone } : {}), ...(onCreated ? { onCreated } : {}) };
  const place = { id: id ?? [component, data?.source].filter(Boolean).join("-"), component, size: "wide" as const, props: own, data: data ? { fields: [], filter: {}, ...data } : null };
  return <PlaceView place={place} height={height} />;
}
