import { useContext, useEffect, useMemo, useState, type ComponentType, type ReactElement } from "react";
import { useInRouterContext } from "react-router";
import { messageOf, type AggregateMetric, type AggregateRow, type DataRecord, type Entity, type Field, type Period, type Place, type PlaceData, type PlaceMetric, type Value, type Where } from "../api";
import { copy } from "../copy";
import { listPath, OrgContext } from "../org";
import { ImportDialog } from "../record/ImportDialog";
import { useAggregate, useAggregates, useEntity, useList, usePeople, usePerson, useWrite } from "../sdk/data";
import { useActions } from "../sdk/actions";
import { useCreating, useOnPage, useSayOnPage } from "../sdk/creating";
import { placeOf, ScreenHost, useHost, WayInContext } from "../sdk/host";
import { DateInput, NumberInput, Select, TextInput, Toggle, type DataRow, type DataTableColumn, type RowAction } from "../sdk/ui";
import { catalog } from "../sdk/ui/catalog";
import { WorkList } from "../sdk/Screens";
import { FIELD_COLUMNS } from "../sdk/ui/table/icons";
import type { CatalogEntry } from "../sdk/ui/contract";
import { useToast } from "../ui/Toast";

// A canvas place drawn at run time (docs/SCREENS.md, "Canvas"): its component of @inferdopt/ui with the props the
// manifest gives, wired to its records through the SDK's data hooks, one way per kind of component. The kinds and
// what each wires itself are core's too (manifest/validate.py `WIRED_PROPS`, `FILLED_PROPS`).

type Kind = "rows" | "figure" | "table" | "form" | "import" | "plain";
type Drawn = ComponentType<Record<string, unknown>>;
type Wired = { place: Place; entry: CatalogEntry; data: PlaceData; height?: number };

const KINDS: Partial<Record<string, Kind>> = { DataTable: "table", Form: "form", BigNumber: "figure", FileImport: "import" };
const NUMBERS = new Set(["int", "decimal", "money", "percent"]);
const NAMED = new Set(["choice", "ref", "person"]);
const DATES = new Set(["date", "datetime"]);
const FORMATS: Partial<Record<Field["type"], string>> = { money: "money", percent: "percent", int: "number", decimal: "number" };
const ENOUGH_ROWS = 200;
const PERIODS: readonly Period[] = ["day", "week", "month", "year"];
const FIRST_COLUMNS = 6;
const FIRST_INPUTS = 4;
// what an import shows of the records it fills where nothing else on its page shows them
const IMPORTED_ROWS = 5;
const IMPORTED_COLUMNS = 4;

export const entryOf = (component: string) => catalog.find((entry) => entry.id === component);
export const kindOf = (entry: CatalogEntry): Kind => KINDS[entry.name] ?? ("rows" in entry.example ? "rows" : "plain");
// what a figure is called in the rows (data/query.py `metric_name`): `count`, `<op>_<field>`, a running one `running_…`
const metricKey = ({ op, field, running }: PlaceMetric) => `${running ? "running_" : ""}${op === "count" ? "count" : `${op}_${field}`}`;
const asked = ({ op, field, running }: PlaceMetric): AggregateMetric => ({ op, ...(field ? { field } : {}), ...(running ? { running } : {}) });
const formatOf = (metric: PlaceMetric, entity: Entity | undefined) => (metric.op === "count" ? "count" : (FORMATS[entity?.fields[metric.field ?? ""]?.type ?? "decimal"] ?? "number"));
// what a place adds up: its metric, or a count when it groups or shows one figure (validate.py `place_metric`)
const metricOf = (data: PlaceData, kind: Kind): PlaceMetric | null => data.metric ?? (data.group_by || kind === "figure" ? { op: "count" } : null);
const filled = (props: Record<string, unknown>, more: Record<string, unknown>) => ({ ...more, ...props });

export function PlaceView({ place, height }: { place: Place; height?: number }): ReactElement | null {
  const entry = entryOf(place.component);
  if (!entry) return null;
  const kind = kindOf(entry);
  const data = place.data;
  if (kind === "plain" || !data) return <Plain entry={entry} props={place.props} />;
  const Wire = WIRES[kind];
  const wired = <Wire place={place} entry={entry} data={data} height={height} />;
  // a form and an import bring a record in: among an empty module's examples they work for real
  if (kind === "form") return <Real written>{wired}</Real>;
  if (kind === "import") return <Real>{wired}</Real>;
  return wired;
}

// A part among an empty module's examples (frame/preview.tsx) that brings the first record: it reads and writes
// through the frame's own API, stands unfaded (`data-way-in`, index.css) and takes presses; with `written` its write
// ends the examples (an import does so once its dialog closes, so the person sees what it took over first).
export function Real({ written = false, children }: { written?: boolean; children: ReactElement }) {
  const way = useContext(WayInContext);
  const host = useHost();
  const place = useMemo(() => way && { ...host, api: way.org.api, meta: way.org.meta }, [way, host]);
  useEffect(() => way?.shown(), [way]);
  if (!way || !place) return children;
  return (
    <OrgContext.Provider value={way.org}>
      <ScreenHost place={place} {...(written ? { onWrite: way.written } : {})}>
        <div data-way-in className="contents">
          {children}
        </div>
      </ScreenHost>
    </OrgContext.Provider>
  );
}

const WIRES: Record<Exclude<Kind, "plain">, ComponentType<Wired>> = { rows: Rows, figure: Figure, table: Table, form: Form, import: Import };

// a part without records: its props as given, the callbacks it needs doing nothing
function Plain({ entry, props }: { entry: CatalogEntry; props: Record<string, unknown> }) {
  const Drawn = entry.component as Drawn;
  return <Drawn {...entry.example} {...props} />;
}

// a chart, a plan: its rows, added up by a field, or as records (people and references by their name)
function Rows(props: Wired) {
  const metric = metricOf(props.data, "rows");
  return metric ? <Grouped {...props} metric={metric} /> : <Listed {...props} />;
}

function Grouped({ place, entry, data, metric }: Wired & { metric: PlaceMetric }) {
  const entity = useEntity(data.source);
  // rows grouped by a day are added up per month (or the period the place names), in the order of time
  const dated = DATES.has(entity?.fields[data.group_by ?? ""]?.type ?? "");
  const period = dated ? ((PERIODS as readonly unknown[]).includes(place.props.period) ? (place.props.period as Period) : "month") : null;
  const grouped = { ...(data.group_by ? { group_by: data.group_by } : {}), ...(period ? { period } : {}) };
  const parts = partsOf(data, metric, entity);
  const columns = parts.map(({ where }) => ({ metrics: [asked(metric)], ...grouped, where: { ...data.filter, ...where } }));
  const lines = data.line ? [{ metrics: [asked(data.line)], ...grouped, where: data.filter }] : [];
  const { data: found } = useAggregates(data.source, [...columns, ...lines]);
  const rows = found && (found.length === 1 ? found[0] : joined(found, [...parts.map(({ key }) => key), ...lines.map(() => null)], metricKey(metric)));
  const label = NAMED.has(entity?.fields[data.group_by ?? ""]?.type ?? "") ? "title" : "group";
  const key = metricKey(metric);
  const Drawn = entry.component as Drawn;
  return <Drawn {...filled(place.props, { title: entity?.label.many ?? entry.title, x: label, label, axis: label, y: key, value: key, format: formatOf(metric, entity) })} rows={rows} />;
}

// The columns a place asks for: one series, or with `split` two, by the amount's sign (what came in, what went out) or
// by the options of a choice; each its key's end (validate.py `figure_keys`) and what it adds to the filter.
function partsOf(data: PlaceData, metric: PlaceMetric, entity: Entity | undefined): { key: string | null; where: Where }[] {
  if (!data.split) return [{ key: null, where: {} }];
  if (data.split === "sign") {
    const field = metric.field ?? "";
    return [
      { key: "plus", where: { [field]: { ...opsOf(data.filter[field]), gt: 0 } } },
      { key: "minus", where: { [field]: { ...opsOf(data.filter[field]), lt: 0 } } },
    ];
  }
  const split = data.split;
  return (entity?.fields[split]?.options ?? []).map(({ value }) => ({ key: value, where: { [split]: value } }));
}

const opsOf = (wanted: Where[string] | undefined) => (wanted !== null && typeof wanted === "object" && !Array.isArray(wanted) ? wanted : wanted === undefined ? {} : { eq: wanted });

// The rows of several queries over the same periods as one row per period, in the order of time: a column series'
// figure under `<metric>_<part>`, the line's under its own key.
function joined(found: AggregateRow[][], parts: (string | null)[], key: string): AggregateRow[] {
  const rows = new Map<string, AggregateRow>();
  found.forEach((one, at) => {
    const part = parts[at];
    for (const { group, title, ...figures } of one) {
      const row = rows.get(String(group)) ?? { group, ...(title === undefined ? {} : { title }) };
      rows.set(String(group), part === null || part === undefined ? { ...row, ...figures } : { ...row, [`${key}_${part}`]: figures[key] });
    }
  });
  return [...rows.values()].sort((one, other) => String(one.group).localeCompare(String(other.group)));
}

function Listed({ place, entry, data }: Wired) {
  const entity = useEntity(data.source);
  const listed = useList(data.source, { where: data.filter, ...(data.sort ? { sort: data.sort } : {}), limit: ENOUGH_ROWS });
  const { update } = useWrite();
  const toast = useToast();
  const fields = Object.entries(entity?.fields ?? {});
  const named = fields.filter(([, field]) => field.type === "person" || field.type === "ref").map(([name]) => name);
  const rows = listed.data?.items.map((row) => ({ ...row, ...Object.fromEntries(named.map((name) => [name, row._refs?.[name]?.title ?? row[name]])) }));
  const dates = fields.filter(([, field]) => field.type === "date").map(([name]) => name);
  const more: Record<string, unknown> = { title: entity?.label.many ?? entry.title };
  // a plan's bars run between its first two dates, named by its first person or text, and move by dragging
  if (entry.name === "GanttChart" && dates.length > 1) {
    const [start, end] = [String(place.props.start ?? dates[0]), String(place.props.end ?? dates[1])];
    const label = fields.find(([, field]) => field.type === "person" || field.type === "text")?.[0];
    const move = (row: DataRow, from: string, to: string) => void update(data.source, String(row.id), { [start]: from, [end]: to }).catch((error) => toast({ message: messageOf(error), tone: "danger" }));
    Object.assign(more, { start, end, ...(label ? { label } : {}), onMove: move });
  }
  const Drawn = entry.component as Drawn;
  return <Drawn {...filled(place.props, more)} rows={rows} />;
}

// one figure: a count or a sum of the records the filter holds
function Figure({ place, entry, data }: Wired) {
  const entity = useEntity(data.source);
  const metric = metricOf(data, "figure") ?? { op: "count" };
  const { data: found } = useAggregate(data.source, { metrics: [asked(metric)], where: data.filter });
  const Drawn = entry.component as Drawn;
  const value = found ? Number(found[0]?.[metricKey(metric)] ?? 0) : 0;
  return <Drawn {...filled(place.props, { title: entity?.label.many ?? entry.title, format: formatOf(metric, entity) })} value={value} ghost={!found} />;
}

// a table's columns for the fields shown, each as its field's type reads (a choice as its steps, a person as the team)
export function columnsOf(fields: Record<string, Field>, shown: string[], people: { id: string; name: string }[]): DataTableColumn[] {
  return shown.map((name) => {
    const field = fields[name]!;
    return {
      key: name,
      label: field.label || name,
      type: FIELD_COLUMNS[field.type] ?? "text",
      ...(field.options ? { options: field.options.map(({ value, label }) => ({ value, label })) } : {}),
      ...(field.type === "person" ? { people: people.map(({ id, name: who }) => ({ id, name: who })) } : {}),
    };
  });
}

// the records as a table people type into: each change, new row and deletion is a write with their rights; a click
// on a row's name opens its record over the page, and each row offers the steps its record allows now (outside the
// shell's router, in a module's own tests, without them)
function Table(props: Wired) {
  // a page's import leaves out its own short list of these records: this table shows them
  const host = useHost();
  const [owner, name] = placeOf(host.module, props.data.source);
  useSayOnPage("table", `${owner}.${name}`, "table");
  return useInRouterContext() ? <Acting {...props} /> : <Records {...props} />;
}

function Acting(props: Wired) {
  const { of, dialog } = useActions(props.data.source);
  return (
    <>
      <Records {...props} actions={of} />
      {dialog}
    </>
  );
}

function Records({ place, entry, data, height, actions }: Wired & { actions?: (row: DataRow) => RowAction[] }) {
  const { open, module } = useHost();
  const entity = useEntity(data.source);
  // a banner of the page adds these records: the table has no „anlegen“ line, and none at all in place of the banner
  const creating = useCreating(placeOf(module, data.source).join("."));
  const listed = useList(data.source, { where: data.filter, ...(data.sort ? { sort: data.sort } : {}), limit: ENOUGH_ROWS });
  const people = usePeople();
  const { create, update, remove } = useWrite();
  const toast = useToast();
  const told = (write: Promise<unknown>) => void write.catch((error) => toast({ message: messageOf(error), tone: "danger" }));
  const fields = entity?.fields ?? {};
  const shown = data.fields.length ? data.fields.filter((name) => name in fields) : Object.keys(fields).filter((name) => !["longtext", "file"].includes(fields[name]!.type)).slice(0, FIRST_COLUMNS);
  const columns = columnsOf(fields, shown, people.data ?? []);
  // a reference shows its record's name, which is not typed over; worked-out fields are only read
  const fixed = shown.filter((name) => fields[name]!.type === "ref" || fields[name]!.readonly);
  const rows = listed.data?.items.map((row) => ({ ...row, ...Object.fromEntries(fixed.filter((name) => fields[name]!.type === "ref").map((name) => [name, row._refs?.[name]?.title ?? row[name]])) }));
  const Drawn = entry.component as Drawn;
  if (creating === "hero" && rows?.length === 0) return null;
  return (
    <Drawn
      {...filled(place.props, { title: entity?.label.many ?? entry.title, noun: entity ? [entity.label.one, entity.label.many] : undefined, onOpen: entity?.record_screen ? (id: string) => open(data.source, id) : undefined, actions })}
      rows={rows}
      columns={columns}
      height={height}
      rights={{ columns: Object.fromEntries(fixed.map((name) => [name, "read"])), create: !creating && (entity?.can.create ?? false) }}
      onChange={(id: string, field: string, value: unknown) => told(update(data.source, id, { [field]: value as Value }))}
      onCreate={({ id, ...values }: DataRow) => told(create(data.source, values as Record<string, Value>))}
      onDelete={(ids: string[]) => ids.forEach((id) => told(remove(data.source, id)))}
    />
  );
}

// a new record: what the person types (the required fields unless the place names others); a required choice starts
// at its first step and a required person is whoever fills the form in
function Form({ place, entry, data }: Wired) {
  const { onCreated, ...own } = place.props as { onCreated?: (record: DataRecord) => void };
  const entity = useEntity(data.source);
  const me = usePerson();
  const people = usePeople();
  const { create } = useWrite();
  const [values, setValues] = useState<Record<string, Value>>({});
  const fields = entity?.fields ?? {};
  const typed = (name: string) => !["choice", "person", "file"].includes(fields[name]!.type);
  const required = Object.keys(fields).filter((name) => fields[name]!.required && !fields[name]!.readonly);
  const shown = data.fields.length ? data.fields.filter((name) => name in fields) : required.filter(typed).length ? required.filter(typed) : Object.keys(fields).slice(0, FIRST_INPUTS);
  const given = Object.fromEntries(required.filter((name) => !shown.includes(name)).map((name) => [name, fields[name]!.type === "person" ? me.id : (fields[name]!.options?.[0]?.value ?? null)]));
  const set = (name: string) => (value: Value) => setValues((now) => ({ ...now, [name]: value }));
  const Drawn = entry.component as Drawn;
  return (
    <Drawn
      {...filled(own, { title: entity?.label.one ?? entry.title, submitLabel: "Anlegen" })}
      disabled={shown.some((name) => fields[name]!.required && (values[name] ?? null) === null)}
      onSubmit={async () => {
        const record = await create(data.source, { ...given, ...values });
        setValues({});
        onCreated?.(record);
      }}
    >
      {shown.map((name) => (
        <Input key={name} field={fields[name]!} label={fields[name]!.label || name} value={values[name] ?? null} onChange={set(name)} people={people.data ?? []} />
      ))}
    </Drawn>
  );
}

// a file brought into the records: the platform's „Prüfen, dann übernehmen“ (record/ImportDialog.tsx), as whoever may
// add records; `data.key` the fields rows are found again by. Once it wrote or took something back, every place reads
// again.
function Import({ place, entry, data }: Wired) {
  const host = useHost();
  const entity = useEntity(data.source);
  const [file, setFile] = useState<File | null>(null);
  // whether the dialog took something over, for the examples around the place to end when it closes
  const [imported, setImported] = useState(false);
  const way = useContext(WayInContext);
  const [owner, name] = placeOf(host.module, data.source);
  const { changed } = host;
  const Drawn = entry.component as Drawn;
  const may = entity?.import && entity.can.create;
  const key = Array.isArray(data.key) ? data.key.map(String) : typeof data.key === "string" && data.key ? [data.key] : undefined;
  // where nothing else on the page shows the records it fills, a few of them stand under it, with „Alle ansehen“ to
  // their list; a file taken over leads there (a run of 14 December: „was soll ich hier tun?“)
  const about = `${owner}.${name}`;
  // outside an app's pages (the catalog's gallery) there is no list to lead to
  const routed = useInRouterContext();
  const shown = [useOnPage("list", about), useOnPage("board", about), useOnPage("table", about)];
  // a banner of the page that adds these records takes a file too („Datei auswählen“): the import beside it is left out
  const bannered = useCreating(about) !== null;
  const listed = !routed || shown.some((one) => one !== null);
  const list = !listed && entity && entity.list_screen ? listPath(host, owner, name) : null;
  const columns = Object.entries(entity?.fields ?? {})
    .filter(([, field]) => field.type !== "longtext")
    .slice(0, IMPORTED_COLUMNS)
    .map(([field]) => field);
  if (bannered) return null;
  const withList = !listed && entity && columns.length > 0;
  const drawn = <Drawn {...filled(place.props, { title: entity?.label.many ?? entry.title, ...(entity ? { statement: copy.exchange.landsIn(entity.label.many) } : {}) })} ghost={!entity} {...(may ? { onFile: setFile } : {})} />;
  return (
    <>
      {/* with the list under it the field keeps its own height and the list takes the rest */}
      {withList ? <div className="mb-3 shrink-0">{drawn}</div> : drawn}
      {withList && (
        <div className="flex min-h-0 flex-1 flex-col">
          <WorkList id={`${place.id}-eintraege`} entity={data.source} title={entity.label.many} limit={IMPORTED_ROWS} columns={columns} />
        </div>
      )}
      {file && entity && (
          <ImportDialog
            module={owner}
            entityName={name}
            entity={entity}
            file={file}
            {...(key ? { importKey: key } : {})}
            onClose={() => {
              setFile(null);
              if (imported) way?.written();
              if (imported && list) host.go(list);
            }}
            onChanged={() => {
              setImported(true);
              changed();
            }}
          />
      )}
    </>
  );
}

type InputProps = { field: Field; label: string; value: Value; onChange: (value: Value) => void; people: { id: string; name: string }[] };

function Input({ field, label, value, onChange, people }: InputProps) {
  if (NUMBERS.has(field.type)) return <NumberInput label={label} format={(FORMATS[field.type] ?? "number") as "number"} value={typeof value === "number" ? value : null} onChange={onChange} />;
  if (field.type === "date") return <DateInput label={label} value={typeof value === "string" ? value : null} onChange={onChange} />;
  if (field.type === "bool") return <Toggle label={label} checked={value === true} onChange={onChange} />;
  if (field.type === "choice" || field.type === "person") {
    const options = field.type === "person" ? people.map(({ id, name }) => ({ value: id, label: name })) : (field.options ?? []).map(({ value: option, label: said }) => ({ value: option, label: said }));
    return <Select label={label} options={options} value={typeof value === "string" ? value : null} onChange={onChange} />;
  }
  return <TextInput label={label} multiline={field.type === "longtext"} value={typeof value === "string" ? value : ""} onChange={onChange} />;
}
