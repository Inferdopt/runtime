import { copy } from "./copy";
import { createCache, isPrefetch } from "./lib/cache";

// The shapes of docs/API.md, written by hand. Change the document and this file together.

export type FieldType =
  | "text" | "longtext" | "int" | "decimal" | "money" | "percent" | "bool" | "date" | "datetime"
  | "choice" | "email" | "phone" | "url" | "color" | "ref" | "person" | "file";

type Scalar = string | number | boolean;
export type Value = Scalar | null;
// `tone`: how the option is coloured wherever it shows (docs/SCREENS.md, "The look")
export type DeclaredTone = "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple";
export type Option = { value: string; label: string; tone?: DeclaredTone | null };

export type Field = {
  type: FieldType;
  // a reference picks among the records whose field (key) holds what this record's field (value) holds
  match?: Record<string, string>;
  // what a reference's picker offers of the target's records: only the active articles (`{active: true}`)
  where?: Where | null;
  label?: string | null;
  help?: string | null;
  required?: boolean;
  readonly?: boolean;
  default?: Value;
  to?: string | null;
  options?: Option[];
  sensitivity?: "personal" | "financial" | null;
  // a file field that holds a photo
  images?: boolean;
  // a number that runs both ways, money in and out: positive green, negative red
  signed?: boolean;
  // same-row arithmetic the database keeps; the shell shows it while a form is typed
  formula?: string | null;
  // how many places a decimal or percent field shows
  decimals?: number | null;
  // an int from 1 to 5 drawn as stars (a rating), a percent as a bar of how far it got (progress)
  look?: "stars" | "bar" | null;
  // a date field that holds a week or a month: any day is stored as its Monday or the 1st
  snap?: Snap | null;
  // a readonly text that shows two date fields of the record as one span: picked in one calendar where it can change
  dates?: [string, string] | null;
};

export type Snap = "week" | "month";

export type Entity = {
  label: { one: string; many: string };
  parent: string | null;
  list_screen?: string | null;
  record_screen?: string | null;
  titled_by?: string[];
  can: { read: boolean; create: boolean };
  fields: Record<string, Field>;
  // a CSV or Excel file can be imported into it
  import?: boolean;
};

export type Action = {
  label: string;
  entity?: string | null;
  confirm?: string | null;
  params?: Record<string, Field>;
  set?: Record<string, Value>;
  // the dialog first shows what the action will send: its params filled in and the file it made
  preview?: boolean;
  // the params the preview reads: changed in the dialog, the preview is asked again
  preview_with?: string[];
  // it makes a document from one of the module's templates: offered to look at and to download
  document?: boolean;
};

// `empty`: the sentence the list shows while it has no records; `totals`: number fields summed under it
// `card`: the records as cards in a grid instead of rows (a gallery), each with its photo when `card.image` names one
// `group_by`: the rows under a heading per value, each with its count; `side`: on a wide screen a record opens beside the list
export type ListScreen = { kind: "list"; entity: string; title: string; columns: string[]; search: string[]; filters: string[]; where?: Where; sort: string; empty?: string | null; totals?: string[]; card?: Card | null; group_by?: string | null; side?: boolean };
// `check`: a yes/no field of the children, drawn as a checklist
export type Section = { title: string; fields?: string[]; children?: string | null; columns?: string[]; component?: string | null; photos?: boolean; check?: string | null };
// `header`: a band over the record (its title, a choice as a badge, key facts, a choice's options as the steps it goes
// through); `related`: the columns of the records that point here
export type RecordHeader = { badge?: string | null; fields: string[]; stages?: string | null };
// `when`: a condition on the record shown; new records of the group are offered only while it holds
export type RelatedSpec = { entity: string; via?: string | null; title?: string | null; columns: string[]; create?: boolean; header?: boolean; when?: string | null };
export type RecordScreen = { kind: "record"; entity: string; title: string; sections: Section[]; header?: RecordHeader | null; related?: RelatedSpec[]; others?: boolean };
export type Card = { title: string; subtitle?: string | null; value?: string | null; image?: string | null };
export type BoardScreen = { kind: "board"; entity: string; title: string; group_by: string; card: Card };
type Metric = "count" | "sum" | "avg" | "min" | "max";
// `goal`: a target the figure is measured against (a turnover goal, a capacity), drawn as how far it got: a bar under the
// figure, or with `look: ring` a ring with the share in its middle
export type Tile = { label: string; entity: string; metric: Metric; field?: string | null; where?: Where; goal?: number | null; look?: "bar" | "ring" | null };
export type DashboardList = { title: string; entity: string; where?: Where; sort: string; limit: number; columns: string[]; empty?: string | null };
export type Period = "day" | "week" | "month" | "year";
// `cashflow`: money in and out per period with its balance; in and out by the amount's sign, or by `income`/`expense`
// `split`: a chart over time broken down by a choice, reference or person (expenses per category and month)
// `donut`: the parts of a whole as a ring; `funnel`: a choice's stages in their order; `heatmap`: one cell per day of the
// last months, darker the more there was
// `area`: a line over a filled area, a split's groups stacked; `ranking`: lying bars from the largest down, `limit` of
// them; `combo`: columns per period and the `line` of a second figure on its own scale; `histogram`: how many records
// fall into each range of a number; `treemap`: the parts of a whole as rectangles. `stack` (with `split` on a bar
// chart): the groups as parts of one column (`true`) or side by side (`false`)
export type ChartKind = "bar" | "line" | "cashflow" | "donut" | "funnel" | "heatmap" | "area" | "ranking" | "combo" | "histogram" | "treemap";
export type ChartLine = { label: string; metric: Metric; field?: string | null; where?: Where };
export type Chart = { title: string; entity: string; kind: ChartKind; metric: Metric; field?: string | null; by: string; period?: Period | null; where?: Where; income?: Where; expense?: Where; split?: string | null; stack?: boolean | null; limit?: number | null; line?: ChartLine | null };
// `sections`: the parts in the order the manifest lists them; `tiles`, `charts` and `lists` hold every part of them too
export type DashboardSection = { title?: string | null; tiles: Tile[]; charts: Chart[]; lists: DashboardList[] };
// `create`: entities whose „… anlegen“ stands at the top right, before `actions`: module-level actions drawn as buttons
// there („Jetzt suchen“)
export type DashboardScreen = { kind: "dashboard"; title: string; tiles: Tile[]; charts?: Chart[]; lists: DashboardList[]; sections?: DashboardSection[]; create?: string[]; actions?: string[] };
// `feed`: people may subscribe to it in their calendar app, each by a link of their own
// `timeline`: each record a bar over the coming weeks and months (a project plan), in rows per `group_by` or one per record
// `view: "week"`: the hours of a week, each record from its `start` (a datetime) to its `end`; `view: "year"`: the
// months of a year as rows, each record a bar over its days
export type CalendarScreen = { kind: "calendar"; entity: string; title: string; start: string; end?: string | null; group_by?: string | null; color_by?: string | null; where?: Where; feed?: boolean; timeline?: boolean; view?: "month" | "week" | "year" };
export type CalendarFeed = { id: string; module: string; screen: string; created_at: string; path: string };
type ColumnType = "text" | "int" | "decimal" | "money" | "percent" | "date" | "bool";
export type TableColumn = { key: string; label: string; type: ColumnType };
export type TableScreen = { kind: "table"; title: string; route: string; columns: TableColumn[]; chart?: { kind: "bar" | "line" | "ranking"; x: string; y: string[] } | null };
export type CustomScreen = { kind: "custom"; title: string; component: string };
// `limit`: per week, a number, `settings.<name>` or `<rows>.<field>`; the runtime works out each cell's (GET /grid)
export type GridPeriod = "week" | "month";
export type GridScreen = { kind: "grid"; entity: string; title: string; rows: string; date: string; period: GridPeriod; value: { metric: "count" | "sum"; field?: string | null }; limit?: string | number | null; edit?: boolean; where?: Where };
export type GridCell = { value: number; count: number; limit: number | null };
export type GridRow = { key: string | null; title: string; limit: number | null; cells: GridCell[] };
export type Grid = { period: GridPeriod; periods: string[]; rows: GridRow[] };
// Records under records of the same entity through `parent`, a reference of the entity to itself.
export type TreeScreen = { kind: "tree"; entity: string; title: string; parent: string; columns: string[]; where?: Where };
// Records with a position (`lat`, `lng`) as pins on a street map, coloured by a choice; a pin's card shows `label` and `fields`.
export type MapScreen = { kind: "map"; entity: string; title: string; lat: string; lng: string; label?: string | null; color_by?: string | null; fields: string[]; where?: Where };
// A page put together from @inferdopt/ui's components (canvas/, docs/SCREENS.md "Canvas"): each place a component of
// sdk/ui/catalog.ts, its size and props, and the records it shows.
export type PlaceSize = "small" | "large" | "wide";
export type PlaceMetric = { op: "count" | "sum" | "avg" | "min" | "max"; field?: string | null; running?: boolean };
export type PlaceData = { source: string; fields: string[]; filter: Where; sort?: string | null; metric?: PlaceMetric | null; group_by?: string | null; line?: PlaceMetric | null; split?: string | null; key?: string | string[] | null };
export type Place = { id: string; component: string; size: PlaceSize; props: Record<string, unknown>; data?: PlaceData | null };
export type CanvasScreen = { kind: "canvas"; title: string; places: Place[] };
export type Screen = ListScreen | RecordScreen | BoardScreen | DashboardScreen | CalendarScreen | TableScreen | GridScreen | TreeScreen | MapScreen | CustomScreen | CanvasScreen;

// A file in a layout the module declares: made for a record of `for`, or for the list of `entity`.
export type ExportLayout = { label: string; entity: string; for: string | null; format: "xlsx" | "csv" };

// A module's own colour (index.css `[data-accent]`): buttons, links, selected tabs, focus rings, its charts' first series.
export type Accent = "blue" | "navy" | "teal" | "green" | "yellow" | "orange" | "red" | "pink" | "violet" | "gray";

export type Module = {
  title: string;
  description: string;
  version: string;
  // a lucide icon's name the manifest gives the module
  icon?: string | null;
  accent?: Accent | null;
  state: "ok" | "unavailable";
  reason?: string;
  entities: Record<string, Entity>;
  actions: Record<string, Action>;
  screens: Record<string, Screen>;
  exports?: Record<string, ExportLayout>;
  // whether this person changes the module's settings (an admin, a manager of its app)
  settings?: boolean;
  // its navigation leaves this person no entry: no place in the sidebar, its screens still open
  unlisted?: boolean;
  // the organization's admins did not open it to this person: none of its pages opens, a reference to its records is text
  closed?: boolean;
  // whether the person sees a record of it at all, counted as meta was asked (a module without one shows examples)
  has_records?: boolean;
};

// `icon`: a lucide icon's name for the tab; `entry`: the title of a further sidebar entry of the module (`navigation.more`)
export type NavItem = { module: string; screen: string; label: string; icon?: string; entry?: string };
type NavGroup = { group: string | null; items: NavItem[] };

export type Meta = {
  organization: { slug: string; name: string };
  me: { id: string; name: string; email: string; admin: boolean; positions: string[]; view_as: string | null };
  slot: { name: string; role: "live" | "draft"; package: string };
  navigation: NavGroup[];
  modules: Record<string, Module>;
};

export type RefTarget = { entity: string; id: string; title: string };
// A module's settings as an admin or the app's manager sees them: each with its kind, its default and what holds now.
// A file setting's `default` is the file that comes with the module; `file_name` names the organization's own one.
// A file setting that is a document's Word template names the text settings it prints (`texts`) and the action that
// makes it for a record (`print`), of the newest record `example` finds.
export type Setting = { key: string; type: FieldType; label: string; help?: string | null; default?: Value; value: Value; options?: Option[]; file_name?: string | null; texts?: string[]; print?: string; example?: Where };
export type ModuleSettings = { module: string; title: string; settings: Setting[] };

export type DataRecord = {
  id: string;
  created_at: string;
  created_by: string | null;
  updated_at: string;
  updated_by: string | null;
  owner: string | null;
  _title: string;
  _refs?: Record<string, RefTarget | null>;
  _actions?: string[];
  _can?: { update: boolean; delete: boolean };
  _locked?: boolean;
  // the first of its entity's `marks` that holds: stock below its minimum, overdue
  _mark?: { label: string; tone: DeclaredTone };
  _expand?: Record<string, DataRecord | null>;
  [field: string]: unknown;
};

export type Page = { items: DataRecord[]; total: number };
// a module's manifest as written and the workshop's example rows (frame/preview.tsx draws them through mock/)
export type ModuleExamples = { manifest: unknown; examples: unknown };

export type WhereOp = "eq" | "ne" | "in" | "lt" | "lte" | "gt" | "gte" | "contains" | "null";
export type Where = Record<string, Value | Partial<Record<WhereOp, Value | Value[]>>>;

// `screen`: a list screen of the entity; the server adds that screen's own `where` to the request.
export type ListQuery = { q?: string; where?: Where; sort?: string; limit?: number; offset?: number; expand?: string[]; screen?: string };
// `running`: each period's count or sum added to all before it (a balance), under `running_<op>_<field>`; only over a date
export type AggregateMetric = { op: Metric; field?: string; running?: boolean };
// `sort`: by a figure asked (`-count`: the most first), `limit`: only the first groups; `ranges`: a number's even ranges,
// each row's `group` where its range starts and `upto` where the next one does (docs/API.md)
export type AggregateQuery = { metrics: AggregateMetric[]; group_by?: string; period?: Period | null; where?: Where; sort?: string; limit?: number; ranges?: boolean };
// `title`: what a group by a reference, a person or a choice is called.
export type AggregateRow = { group?: Value; title?: Value } & Record<string, Value | undefined>;
// `opens`: another record the action made and gave back (a copy, a credit note); `follows`: listeners make more of it
// right after (the order of an accepted offer), records newer than this moment
export type ActionResult = { record?: DataRecord | null; message?: string | null; result?: unknown; job?: Job; opens?: { entity: string; id: string }; follows?: string };
export type RelatedGroup = { module: string; entity: string; via: string; label: string; total: number; items: DataRecord[] };
export type Person = { id: string; name: string; email?: string };
export type TimelineEntry = { id: string; time: string; type: string; person: { id: string; name: string } | null; text: string };
export type About = { entity: string; id: string };
export type StoredFile = { id: string; name: string; size: number; mime: string };
// `width`, `height`, `taken_at`: a photo's size and when it was taken; `original`: the upload as it came is kept beside it
// `latitude`, `longitude`: where a photo was taken, only for the records of a module that declares `photos: {position: …}`
export type RecordDocument = StoredFile & { uploaded_at: string; uploaded_by: { id: string; name: string } | null; width?: number | null; height?: number | null; taken_at?: string | null; latitude?: number; longitude?: number; original?: boolean };
// Long work a person started (an action declared `long`, an import), done by the runtime's job process step by step.
export type Job = {
  id: string;
  kind: "action" | "import";
  module: string;
  name: string;
  label: string;
  about: About | null;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  progress: { done: number | null; total: number | null; text: string | null };
  message: string | null;
  result: unknown;
  person: { id: string; name: string } | null;
  created_at: string;
  finished_at: string | null;
};
export type ImportChoice = { sheet?: string; key?: string[] };
export type ImportColumn = { index: number; header: string; samples: string[]; field: string | null };
// `values`: the row as the app will hold it (a link by the words the file found it with), for the preview to draw it.
// `before`: what a changed record's changed fields held; `spots`: where a PDF's value stands (page, line on it).
export type ImportLine = { line: number; outcome: "created" | "updated" | "unchanged" | "refused"; reason: string | null; field: string | null; cells: string[]; values?: Record<string, unknown>; before?: Record<string, unknown>; spots?: Record<string, { page: number; line: number }> };
// `kind`: a sheet or CSV (`table`), a PDF the model read (`pdf`), rows a connection read (`rows`); `sheets` of a workbook,
// `sheet` the one read.
export type ImportPreview = {
  file: { id: string | null; name: string | null };
  kind?: "table" | "pdf" | "rows";
  sheets?: string[];
  sheet?: string | null;
  rows: number;
  checked: number;
  key: string[];
  columns: ImportColumn[];
  fields: { name: string; label: string; type: FieldType; required: boolean }[];
  counts: Record<ImportLine["outcome"], number>;
  lines: ImportLine[];
};
// What a link is made for: a file (to see, to save, its small picture, the photo as it came), several files as a
// ZIP, a list as a file, a file in a declared layout. Each is an address of the runtime, made into a link by core.
export const downloads = {
  file: (id: string, as: "see" | "save" | "thumbnail" | "original" = "see") =>
    as === "thumbnail" ? `/api/files/${id}/thumbnail` : as === "save" ? `/api/files/${id}?download=1` : as === "original" ? `/api/files/${id}?download=1&original=1` : `/api/files/${id}`,
  zip: (ids: string[], name: string) => `/api/files/zip?${new URLSearchParams({ ids: ids.join(","), name })}`,
  list: (module: string, entity: string, format: "csv" | "xlsx", query: Record<string, string | undefined>) =>
    `/api/data/${module}/${entity}/export?${new URLSearchParams({ format, ...Object.fromEntries(Object.entries(query).filter((pair): pair is [string, string] => Boolean(pair[1]))) })}`,
  layout: (module: string, name: string, query: Record<string, string | undefined>) =>
    `/api/exports/${module}/${name}?${new URLSearchParams(Object.fromEntries(Object.entries(query).filter((pair): pair is [string, string] => Boolean(pair[1]))))}`,
  // what a file setting uses now: the organization's own file, else the module's
  setting: (module: string, key: string) => `/api/admin/settings/${module}/${key}/file`,
};
type Minted = { links: Record<string, string>; expires_at: string };
// a link is taken again this long before it runs out, so that one that was just shown still works when clicked
const LINK_MARGIN_MS = 15_000;
export type ActivityObject = { entity: string; id: string; role: "subject" | "parent" | "reference" | "result" };
export type ActivityEvent = { type: string; time: string; module?: string; screen?: string; objects?: ActivityObject[]; attrs?: Record<string, unknown> };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

export function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : copy.errors.unknown;
}

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

// The runtime restarts during a publish: core answers 502/503 for a moment (504 when it gave up holding). Nobody
// should notice, so calls wait and try again. A write is repeated only where it cannot have reached the runtime.
const RETRY_WAITS_MS = [250, 500, 1000, 2000, 4000];
const NEVER_ARRIVED = new Set([502, 503]);
const MAYBE_ARRIVED = new Set([504]);

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
type CallOptions = { body?: unknown; query?: Record<string, string | number | undefined>; signal?: AbortSignal; headers?: Record<string, string> };

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}

function errorFrom(status: number, body: unknown): ApiError {
  const fallback = copy.errors.byStatus[status] ?? copy.errors.unknown;
  const error = (body as { error?: { code?: string; message?: string; field?: string } } | null)?.error;
  return new ApiError(status, error?.code ?? "error", error?.message || fallback, error?.field);
}

async function errorOf(response: Response): Promise<ApiError> {
  return errorFrom(response.status, await response.json().catch(() => null));
}

// Refusals after which what was read before must not show any longer: the session ended, rights were taken away,
// the record is gone.
const GONE = new Set([401, 403, 404]);
export const isGone = (error: unknown): boolean => error instanceof ApiError && GONE.has(error.status);

function addressOf(url: string, query: CallOptions["query"]): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined && value !== "") search.set(key, String(value));
  return search.size ? `${url}?${search}` : url;
}

// The answer once it is there, tried again while the runtime restarts; `read`: asking again changes nothing.
async function respond(fetcher: Fetcher, method: string, address: string, { body, signal, headers }: CallOptions, read: boolean, waits: number[]): Promise<Response> {
  const form = body instanceof FormData;
  const init: RequestInit = {
    method,
    signal,
    credentials: "same-origin",
    headers: { Accept: "application/json", ...(body !== undefined && !form ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
  };
  for (let attempt = 0; ; attempt++) {
    const waitMs = waits[attempt];
    let response: Response;
    try {
      response = await fetcher(address, init);
    } catch (error) {
      if (isAbort(error) || signal?.aborted) throw error;
      if (!read || waitMs === undefined) throw new ApiError(0, "offline", copy.errors.offline);
      await wait(waitMs, signal);
      continue;
    }
    const again = NEVER_ARRIVED.has(response.status) || (read && MAYBE_ARRIVED.has(response.status));
    if (again && waitMs !== undefined) {
      await wait(waitMs, signal);
      continue;
    }
    if (!response.ok) throw await errorOf(response);
    return response;
  }
}

export async function request<T>(fetcher: Fetcher, method: string, url: string, options: CallOptions = {}, waits = RETRY_WAITS_MS): Promise<T> {
  const response = await respond(fetcher, method, addressOf(url, options.query), options, method === "GET", waits);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

// Reads asked in the same moment (all of one screen's, as React draws it) go to the runtime as one request
// (`POST /api/batch`), which answers each as soon as it has it, one JSON line apiece.
const MOST_BATCHED = 20;
// a runtime from before batches answers these, during a release: its reads go one by one
const NO_BATCH = new Set([404, 405]);
type Waiting = { path: string; signal?: AbortSignal; resolve: (data: unknown) => void; reject: (error: unknown) => void };
type Line = { i: number; status: number; body: unknown };

function batcher(fetcher: Fetcher, base: string) {
  let batching = true;
  let queued = new Map<string, Waiting[]>();
  const alone = (one: Waiting, headers: Record<string, string>) => request(fetcher, "GET", `${base}${one.path}`, { signal: one.signal, headers }).then(one.resolve, one.reject);

  async function batch(waiting: Waiting[], headers: Record<string, string>) {
    const controller = new AbortController();
    const open = new Map(waiting.map((one, index) => [index, one]));
    // a caller that stops waiting is answered at once; its line is dropped, and the request ends when nobody waits
    for (const [index, one] of open) {
      if (one.signal?.aborted) {
        open.delete(index);
        one.reject(one.signal.reason);
        continue;
      }
      one.signal?.addEventListener(
        "abort",
        () => {
          if (!open.delete(index)) return;
          one.reject(one.signal?.reason);
          if (!open.size) controller.abort();
        },
        { once: true },
      );
    }
    if (!open.size) return;
    const answer = ({ i, status, body }: Line) => {
      const one = open.get(i);
      if (!one) return;
      open.delete(i);
      if (status >= 200 && status < 300) one.resolve(body);
      else if (NEVER_ARRIVED.has(status) || MAYBE_ARRIVED.has(status)) void alone(one, headers);
      else one.reject(errorFrom(status, body));
    };
    try {
      const response = await respond(fetcher, "POST", `${base}/batch`, { body: { requests: waiting.map((one) => ({ path: one.path })) }, signal: controller.signal, headers }, true, RETRY_WAITS_MS);
      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let rest = "";
      for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
        const lines = (rest + decoder.decode(part.value, { stream: true })).split("\n");
        rest = lines.pop() ?? "";
        lines.filter((line) => line.trim()).forEach((line) => answer(JSON.parse(line) as Line));
      }
      if (rest.trim()) answer(JSON.parse(rest) as Line);
    } catch (error) {
      if (isAbort(error) && !open.size) return;
      if (error instanceof ApiError && NO_BATCH.has(error.status)) batching = false;
      else if (error instanceof ApiError) return open.forEach((one) => one.reject(error));
    }
    // what the answer left out (the stream broke off) is asked alone
    open.forEach((one) => void alone(one, headers));
  }

  const flush = () => {
    const groups = queued;
    queued = new Map();
    for (const [sent, waiting] of groups) {
      const headers = JSON.parse(sent) as Record<string, string>;
      for (let at = 0; at < waiting.length; at += MOST_BATCHED) {
        const part = waiting.slice(at, at + MOST_BATCHED);
        if (part.length > 1 && batching) void batch(part, headers);
        else part.forEach((one) => void alone(one, headers));
      }
    }
  };

  // reads of different headers (a prefetch's) go apart
  return <T>(path: string, signal: AbortSignal | undefined, headers: Record<string, string>) =>
    new Promise<T>((resolve, reject) => {
      if (!queued.size) queueMicrotask(flush);
      const sent = JSON.stringify(headers);
      queued.set(sent, [...(queued.get(sent) ?? []), { path, signal, resolve: (data) => resolve(data as T), reject }]);
    });
}

export type Api = ReturnType<typeof createApi>;

// What only reads though it is sent as a POST: an aggregate, and the record, action, import or document as it would
// be. Only the platform's own addresses: a module's route may write whatever its name.
const AGGREGATE = /^\/data\/[^/]+\/[^/]+\/aggregate$/;
const READS = /^\/(data\/[^/]+\/[^/]+\/(aggregate|preview)|(actions|imports)\/[^/]+\/[^/]+\/preview|admin\/settings\/[^/]+\/[^/]+\/preview)$/;

// `headers` is asked at every call: which screen the person is on (X-Screen, for the activity log).
export function createApi(base: string, fetcher: Fetcher = (input, init) => fetch(input, init), headers: () => Record<string, string> = () => ({})) {
  const cache = createCache(isGone);
  const read = batcher(fetcher, base);
  const call = async <T>(method: string, path: string, options: CallOptions = {}): Promise<T> => {
    const prefetch = isPrefetch(options.signal);
    // a module's own route may write even on GET
    if (prefetch && (method === "GET" ? path.startsWith("/m/") : !AGGREGATE.test(path))) throw new Error(`A prefetch only reads, not ${method} ${path}`);
    const sent = { ...headers(), ...(prefetch ? { "X-Purpose": "prefetch" } : {}) };
    if (method === "GET") return read<T>(addressOf(path, options.query), options.signal, sent);
    if (READS.test(path)) return request<T>(fetcher, method, `${base}${path}`, { ...options, headers: sent });
    try {
      return await request<T>(fetcher, method, `${base}${path}`, { ...options, headers: sent });
    } finally {
      cache.clear();
    }
  };
  // Links for what the browser opens by a plain address (docs/API.md, "Links"): asked of core together for all
  // addresses wanted at the same moment, and kept until shortly before they run out.
  const linksAt = base.replace(/\/api$/, "/links");
  const kept = new Map<string, Promise<{ url: string; until: number }>>();
  let waiting: { path: string; settle: (minted: Promise<Minted>) => void }[] = [];
  const mint = (path: string) =>
    new Promise<Minted>((resolve, reject) => {
      if (!waiting.length)
        queueMicrotask(() => {
          const batch = waiting;
          waiting = [];
          const minted = request<Minted>(fetcher, "POST", linksAt, { body: { paths: [...new Set(batch.map((one) => one.path))] }, headers: headers() });
          batch.forEach((one) => one.settle(minted));
        });
      waiting.push({ path, settle: (minted) => minted.then(resolve, reject) });
    });
  const link = (path: string): Promise<{ url: string; until: number }> => {
    const known = kept.get(path);
    const fresh = known?.then((found) => (found.until - LINK_MARGIN_MS > Date.now() ? found : null), () => null);
    const next = (async () => {
      const reused = await fresh;
      if (reused) return reused;
      const minted = await mint(path);
      const url = minted.links[path];
      if (!url) throw new ApiError(422, "invalid", copy.errors.unknown);
      return { url, until: Date.parse(minted.expires_at) };
    })();
    kept.set(path, next);
    next.catch(() => kept.delete(path));
    return next;
  };
  const data = (module: string, entity: string, id?: string) => `/data/${module}/${entity}${id ? `/${encodeURIComponent(id)}` : ""}`;
  const record = (module: string, entity: string, id: string) => `/records/${module}/${entity}/${encodeURIComponent(id)}`;
  return {
    cache,
    meta: (signal?: AbortSignal) => call<Meta>("GET", "/meta", { signal }),
    // a module's manifest as written and the workshop's example rows, for the examples an empty module shows
    examples: (module: string, signal?: AbortSignal) => call<ModuleExamples>("GET", `/preview/${module}`, { signal }),
    list: (module: string, entity: string, { q, where, sort, limit, offset, expand, screen }: ListQuery = {}, signal?: AbortSignal) =>
      call<Page>("GET", data(module, entity), {
        signal,
        query: { q, sort, limit, offset, screen, expand: expand?.join(","), where: where && Object.keys(where).length ? JSON.stringify(where) : undefined },
      }),
    get: (module: string, entity: string, id: string, signal?: AbortSignal) => call<DataRecord>("GET", data(module, entity, id), { signal }),
    create: (module: string, entity: string, values: Record<string, Value>) => call<DataRecord>("POST", data(module, entity), { body: values }),
    // one record per week or month of a snapped date field, from values[field] to until: all of them or none
    createSeries: (module: string, entity: string, values: Record<string, Value>, field: string, until: string) =>
      call<{ items: DataRecord[] }>("POST", `${data(module, entity)}/series`, { body: { values, field, until } }),
    update: (module: string, entity: string, id: string, values: Record<string, Value>) => call<DataRecord>("PATCH", data(module, entity, id), { body: values }),
    // the record as it would be saved, nothing stored: what the module's code fills in while a form is typed
    preview: (module: string, entity: string, values: Record<string, Value>, id?: string, signal?: AbortSignal) =>
      call<Record<string, Value> & { _refs?: DataRecord["_refs"]; _refused?: string }>("POST", `${data(module, entity)}/preview`, { body: { values, ...(id ? { id } : {}) }, signal }),
    remove: (module: string, entity: string, id: string) => call<void>("DELETE", data(module, entity, id)),
    aggregate: (module: string, entity: string, body: AggregateQuery, signal?: AbortSignal) =>
      call<{ rows: AggregateRow[] }>("POST", `${data(module, entity)}/aggregate`, { body, signal }),
    previewAction: (module: string, action: string, recordId: string | null, params: Record<string, Value> = {}) =>
      call<ActionResult>("POST", `/actions/${module}/${action}/preview`, { body: { ...(recordId ? { record_id: recordId } : {}), params } }),
    runAction: (module: string, action: string, recordId: string | null, params: Record<string, Value>) =>
      call<ActionResult>("POST", `/actions/${module}/${action}`, { body: { ...(recordId ? { record_id: recordId } : {}), params } }),
    related: (module: string, entity: string, id: string, signal?: AbortSignal) => call<RelatedGroup[]>("GET", `${record(module, entity, id)}/related`, { signal }),
    timeline: (module: string, entity: string, id: string, signal?: AbortSignal) => call<TimelineEntry[]>("GET", `${record(module, entity, id)}/timeline`, { signal }),
    addNote: (about: About[], text: string) => call<unknown>("POST", "/notes", { body: { about, text } }),
    documents: (about: About, signal?: AbortSignal) => call<RecordDocument[]>("GET", "/documents", { signal, query: { about: `${about.entity}:${about.id}` } }),
    // `audience: "me"`: a file only its uploader sees (one brought in for an import)
    upload: (file: File, about: About[], audience?: "me") => {
      const form = new FormData();
      form.set("file", file);
      if (about.length) form.set("about", JSON.stringify(about));
      if (audience) form.set("audience", JSON.stringify(audience));
      return call<StoredFile>("POST", "/files", { body: form });
    },
    link,
    jobs: (query: { about?: About; module?: string; open?: boolean }, signal?: AbortSignal) =>
      call<Job[]>("GET", "/jobs", { signal, query: { about: query.about && `${query.about.entity}:${query.about.id}`, module: query.module, open: query.open ? "true" : undefined } }),
    cancelJob: (id: string) => call<Job>("POST", `/jobs/${id}/cancel`),
    // `chosen`: a workbook's sheet, the key rows are found again by (field names)
    importPreview: (module: string, entity: string, file: string, mapping?: Record<string, string | null>, chosen: ImportChoice = {}) =>
      call<ImportPreview>("POST", `/imports/${module}/${entity}/preview`, { body: { file, ...(mapping ? { mapping } : {}), ...chosen } }),
    importStart: (module: string, entity: string, file: string, mapping: Record<string, string | null>, chosen: ImportChoice = {}) => call<Job>("POST", `/imports/${module}/${entity}`, { body: { file, mapping, ...chosen } }),
    job: (id: string, signal?: AbortSignal) => call<Job>("GET", `/jobs/${encodeURIComponent(id)}`, { signal }),
    // a finished import taken back as a whole: what it made goes, what it changed gets its values back
    undoImport: (id: string) => call<{ removed: number; restored: number; message: string }>("POST", `/jobs/${encodeURIComponent(id)}/undo`),
    people: (q: string, { limit, offset }: Pick<ListQuery, "limit" | "offset"> = {}, signal?: AbortSignal) => call<{ items: Person[]; total: number }>("GET", "/people", { signal, query: { q, limit, offset } }),
    // A module's own screens as the platform built them (docs/SCREENS.md): JavaScript for the shell to import.
    bundle: async (module: string, packageSet: string, signal?: AbortSignal) => {
      const response = await fetcher(`${base}/ui/${module}?package=${encodeURIComponent(packageSet)}`, { signal, headers: headers() });
      if (!response.ok) throw await errorOf(response);
      return response.text();
    },
    // A list as a file (`downloads.list`), read with the session like every call: its bytes and the name the runtime
    // gives it, for a screen to save without a link (the live app has no runtime to open one).
    exported: async (module: string, entity: string, format: "csv" | "xlsx", query: Record<string, string | undefined> = {}) => {
      const response = await fetcher(`${base}${downloads.list(module, entity, format, query).replace(/^\/api/, "")}`, { headers: headers() });
      if (!response.ok) throw await errorOf(response);
      const named = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
      return { blob: await response.blob(), name: named ? decodeURIComponent(named) : `${entity}.${format}` };
    },
    feeds: (signal?: AbortSignal) => call<CalendarFeed[]>("GET", "/calendar/feeds", { signal }),
    subscribe: (module: string, screen: string) => call<CalendarFeed>("POST", `/calendar/${module}/${screen}/feeds`),
    revokeFeed: (id: string) => call<void>("DELETE", `/calendar/feeds/${id}`),
    grid: (module: string, screen: string, query: { period: GridPeriod; start?: string }, signal?: AbortSignal) => call<Grid>("GET", `/grid/${module}/${screen}`, { signal, query }),
    settings: (signal?: AbortSignal) => call<ModuleSettings[]>("GET", "/admin/settings", { signal }),
    saveSettings: (module: string, values: Record<string, Value>) => call<ModuleSettings>("PUT", `/admin/settings/${module}`, { body: values }),
    // a document as its template makes it for one record with the texts as typed, kept nowhere: its PDF in base64
    previewDocument: (module: string, key: string, body: { record_id: string; texts: Record<string, Value> }, signal?: AbortSignal) => call<{ name: string; pdf: string }>("POST", `/admin/settings/${module}/${key}/preview`, { body, signal }),
    // A module's own signed-in route that answers JSON, such as the rows of a table screen.
    moduleGet: <T>(module: string, path: string, signal?: AbortSignal) => call<T>("GET", `/m/${module}${path}`, { signal }),
    activityUrl: `${base}/activity`,
  };
}
