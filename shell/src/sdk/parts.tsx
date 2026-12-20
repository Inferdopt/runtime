import type { ReactNode } from "react";
import { downloads, type DeclaredTone, type Field, type TableColumn, type Value } from "../api";
import { copy } from "../copy";
import { tableChartOf } from "../lib/charts";
import { formatValue, NUMERIC } from "../lib/format";
import { Chart as Drawn } from "../screens/Chart";
import * as Dashboard from "../screens/DashboardParts";
import { cn } from "../ui/cn";
import { FIELD, FIELD_HEIGHT } from "../ui/controls";
import { LoadProblem, Notice, SkeletonRows } from "../ui/layout";
import { SimpleTable } from "../ui/SimpleTable";
import type { Loaded } from "./data";
import { useHost } from "./host";
import { useLink } from "../files/links";
import { PdfPages } from "../files/PdfPages";
import { Thumbnail, Viewer, type Shown } from "../files/Viewer";
import { useRef, useState } from "react";
import { Picker } from "../ui/Picker";

// The shell's own parts in the shapes a module's screen needs; what is shown as is comes straight from ui/.
export { ConfirmDialog, Dialog } from "../ui/Dialog";
export { Input, Switch, Textarea } from "../ui/controls";
export { Figures } from "../ui/Figures";
export { Notice, SectionHead } from "../ui/layout";

export type Column = { key: string; label: string; type?: TableColumn["type"] };

export function Loading({ rows = 4 }: { rows?: number }) {
  return <SkeletonRows rows={rows} className="px-6" />;
}

export function Failed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return <LoadProblem error={error} onRetry={onRetry} />;
}

// Draws what a read gave: the skeleton while it loads the first time, the problem with "Noch einmal versuchen" when it failed,
// else `children` with the data. `empty` is shown instead when `isEmpty` says there is nothing to show.
export function WhenLoaded<T>({ state, children, empty, isEmpty }: { state: Loaded<T>; children: (data: T) => ReactNode; empty?: string; isEmpty?: (data: T) => boolean }) {
  if (state.error) return <Failed error={state.error} onRetry={state.reload} />;
  if (state.data === undefined) return <Loading />;
  if (empty && isEmpty?.(state.data)) return <Notice title={empty} />;
  return <>{children(state.data)}</>;
}

// A label over its control, with the problem below it when there is one.
export function Labeled({ label, error, children, className }: { label: string; error?: string | null; children: ReactNode; className?: string }) {
  return (
    <label className={cn("flex flex-col gap-1.5", className)}>
      <span className="text-small font-medium text-ink">{label}</span>
      {children}
      {error && <span role="alert" className="text-small text-danger">{error}</span>}
    </label>
  );
}

// One of a few options, picked from the same list as every choice field of the standard screens.
export function Choice({ label, value, options, placeholder, onChange, className }: { label: string; value: string | null; options: { value: string; label: string }[]; placeholder?: string; onChange: (value: string | null) => void; className?: string }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const picked = options.find((option) => option.value === value);
  return (
    <>
      <button ref={anchor} type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(true)} className={cn(FIELD, FIELD_HEIGHT, "select-chevron w-auto max-w-full truncate pr-8 text-left", !picked && "text-ink-faint", className)}>
        {picked?.label ?? placeholder ?? copy.picker.choose}
      </button>
      {open && (
        <Picker
          anchor={anchor}
          label={label}
          options={options}
          selected={value}
          onClose={() => setOpen(false)}
          onClear={placeholder === undefined ? undefined : () => { onChange(null); setOpen(false); }}
          onPick={(option) => {
            onChange(option.value);
            setOpen(false);
            anchor.current?.focus();
          }}
        />
      )}
    </>
  );
}

// Rows of values under column names, each value formatted by its column's type (money, date, …) like the
// standard screens; `onOpen` makes a row clickable.
export function Table<Row extends Record<string, unknown>>({ columns, rows, rowKey, onOpen, className }: { columns: Column[]; rows: Row[]; rowKey: (row: Row, index: number) => string; onOpen?: (row: Row) => void; className?: string }) {
  return (
    <SimpleTable
      className={className}
      columns={columns.map((column) => ({ label: column.label, className: column.type && NUMERIC.has(column.type) ? "text-right tabular-nums" : undefined }))}
      rows={rows.map((row, index) => ({
        key: rowKey(row, index),
        cells: columns.map((column) => (column.type ? formatValue({ type: column.type }, row[column.key]) : (row[column.key] as ReactNode))),
        onOpen: onOpen && (() => onOpen(row)),
      }))}
    />
  );
}

// Bars or a line over rows: `x` names each bar, every `series` key is one row of bars on one scale from zero.
export function Chart({ rows, x, series, kind = "bar", unit = "decimal", className }: { rows: Record<string, Value>[]; x: Column; series: Column[]; kind?: "bar" | "line"; unit?: Field["type"]; className?: string }) {
  if (!rows.length) return <Notice title={copy.chart.empty} />;
  // a bar is named by a text unless `x` says it is a day or a number; what is drawn is a number
  const typed = (column: Column, type: TableColumn["type"]) => ({ key: column.key, label: column.label, type: column.type ?? type });
  const columns = [typed(x, "text"), ...series.map((column) => typed(column, "decimal"))];
  const drawn = tableChartOf({ x: x.key, y: series.map((one) => one.key) }, columns, rows);
  return <Drawn className={cn("h-64", className)} drawn={drawn} kind={kind} format={(value) => formatValue({ type: unit }, value)} />;
}

// A part of a whole as the SDK's older pictures take it (ui/legacy.tsx): figures in the unit of a field type, parts in
// the palette's colours in their order unless they bring a `tone`, „Sonstige“ grey.
export type Part = { label: string; value: number; tone?: DeclaredTone };
type Unit = Field["type"];

// How far a figure got towards its goal, the share in the middle (green once reached).
export function ProgressRing({ value, goal, unit = "int", className }: { value: number; goal: number; unit?: Unit; className?: string }) {
  return <Dashboard.ProgressRing value={value} goal={goal} unit={{ type: unit }} className={className} />;
}

// A kept PDF drawn page under page, as wide as the room it gets (an invoice beside what was read out of it).
export function FilePages(props: { file: string; label: string; className?: string }) {
  return <Pages key={props.file} {...props} />;
}

function Pages({ file, label, className }: { file: string; label: string; className?: string }) {
  const { api } = useHost();
  const link = useLink(api, downloads.file(file));
  // the link is taken again every minute; the pages are drawn once, from the first
  const [url, setUrl] = useState<string | null>(null);
  if (link && !url) setUrl(link);
  return url ? <PdfPages url={url} label={label} className={className} /> : <Loading />;
}

// A photo on a record as a small picture that opens large (with the others of `files`, paged); `size` in px.
export function FileImage({ file, files, size = 96, className }: { file: Shown; files?: Shown[]; size?: number; className?: string }) {
  const { api } = useHost();
  const [open, setOpen] = useState(false);
  const all = files ?? [file];
  return (
    <>
      <span style={{ width: size, height: size }} className={cn("inline-block", className)}>
        <Thumbnail api={api} file={file} className="size-full" onOpen={() => setOpen(true)} />
      </span>
      {open && <Viewer api={api} files={all} start={Math.max(0, all.findIndex((one) => one.id === file.id))} onClose={() => setOpen(false)} />}
    </>
  );
}
