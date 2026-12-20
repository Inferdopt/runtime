import type { Field, Value } from "../api";
import { formatDate, formatValue, parseNumber } from "../lib/format";
import { PALETTE, REST_COLOUR } from "../lib/charts";

// The UI SDK of a module's own screens (docs/SCREENS.md): `import { … } from "@inferdopt/ui"`. Everything a screen
// may use of the shell is here; the platform's build maps this import to the shell's own copy, so a screen brings no
// second React and no second set of parts.

export { downloads, messageOf, type DataRecord, type Entity, type Job, type Page as ListPage, type Person, type RecordDocument, type RelatedGroup, type Value, type Where } from "../api";
export { useAggregate, useAll, useEntity, useFiles, useHistory, useJobs, useLink, useList, useNavigate, usePeople, usePerson, useRecord, useRecordId, useRelated, useRoute, useUndo, useUpload, useWidth, useWrite, type AggregateQuery, type Loaded } from "./data";
// a short message at the bottom of the page, as the standard screens give after a step: `toast({ message, tone })`;
// `undo` (what `useUndo().push` gave back) puts „Rückgängig“ into it
export { useToast } from "../ui/Toast";
// a table that works like a spreadsheet, for screens where people type rows as in Excel
export { Sheet, type SheetColumn, type SheetGroup, type SheetOffer } from "./Sheet";
// a catalog part wired to its records as on a canvas page, and an entity's records as a file
export { Place, type PlaceProps } from "./Place";
export { DownloadButton, type DownloadButtonProps } from "./DownloadButton";
// a record over the page as the shell shows it (fields, its actions by their names, its history), the page's banner
// to add records (and drop a file), a longer form beside the page, and what a record may do now as a table's row buttons
export { RecordView, type RecordViewProps } from "./RecordView";
export { CreateBanner, type CreateBannerProps } from "./CreateBanner";
export { SideSheet, type SideSheetProps } from "./SideSheet";
export { useActions } from "./actions";
// the shell's screens as parts of the page, as the app's standard modules draw them: an overview of figures and work
// lists, a work list, a board, a list
export { Board, List, Overview, WorkList, type BoardProps, type ListProps, type OverviewProps, type WorkListProps } from "./Screens";
// the frame of a page written as code: its parts in twelve columns, the page as tall as the screen
export { PageGrid, PagePart, type Look, type PageGridProps, type PagePartProps } from "./PageGrid";
// The component library (ui/README.md): typed components in the standard look, each described in ui/catalog.ts.
export * from "./ui";
export { Chart, Choice, ConfirmDialog, Dialog, Failed, Figures, FileImage, FilePages, Input, Labeled, Loading, Notice, ProgressRing, SectionHead, Switch, Table, Textarea, WhenLoaded, type Column, type Part } from "./parts";
// how things hang together: a mind map around one of them, and a process from left to right with bands by amount
export { Mindmap, type Certainty, type Legend, type MapLink, type MapNode } from "./Mindmap";
export { Chain, type ChainFlow, type ChainNode, type ChainStage } from "./Chain";
export { Hover } from "./Hover";
export { TileMap, type MapTile, type TileLegend } from "./TileMap";
export { useRoomBelow } from "./room";

// Values as the standard screens write them: amounts as "1.234,50 €", days as "21.11.2026", numbers German.
// A row's value comes typed `unknown` from code that reads it by name: what is no value of a field is none.
const valueOf = (value: unknown): Value => (typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : null);
const as = (type: Field["type"]) => (value: unknown) => formatValue({ type }, valueOf(value));
const MONTH = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric" });

export const format = {
  money: as("money"),
  number: as("decimal"),
  whole: as("int"),
  percent: as("percent"),
  date: (iso: unknown) => (typeof iso === "string" && iso ? formatDate(iso) : ""),
  // a month by its name („Dezember 2026“), of an ISO day or month; without one the current month
  month: (iso?: unknown) => MONTH.format(typeof iso === "string" && iso ? new Date(`${iso.slice(0, 7)}-01T00:00:00`) : new Date()),
  // a value of a field as the runtime describes it (`useEntity(…).fields.status`): a choice by its label
  value: (field: Field | undefined, value: unknown) => (field ? formatValue(field, value) : String(value ?? "")),
};

// "1.234,5" or "1234.5" as typed into an input; null when it is no number.
export { parseNumber };

// Puts a text on the clipboard (a screen may not reach `navigator` itself); false when the browser or the platform's
// frame does not allow it, so the screen can show the text to copy by hand instead.
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// The colours of series and groups without a tone of their own, in this order and never cycled (the module's accent
// first); what does not fit in six is `rest`, grey („Sonstige“).
export const palette = { series: PALETTE, rest: REST_COLOUR } as const;

// The shell's design tokens for what Tailwind classes cannot say (an SVG's colour, a computed width). Classes
// (`text-ink`, `border-hairline`, `bg-surface-raised`, `rounded-card`) are the first choice.
export const tokens = {
  ink: "var(--color-ink)",
  body: "var(--color-ink-body)",
  muted: "var(--color-ink-muted)",
  faint: "var(--color-ink-faint)",
  surface: "var(--color-surface)",
  raised: "var(--color-surface-raised)",
  tint: "var(--color-surface-tint)",
  sunken: "var(--color-surface-sunken)",
  hairline: "var(--color-hairline)",
  line: "var(--color-line-strong)",
  brand: "var(--color-brand-strong)",
  success: "var(--color-success)",
  warning: "var(--color-warning)",
  danger: "var(--color-danger)",
  note: "var(--color-note)",
} as const;
