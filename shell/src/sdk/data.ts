import { useEffect, useMemo } from "react";
import type { AggregateQuery, AggregateRow, DataRecord, Entity, Job, ListQuery, Page, Person, RecordDocument, RelatedGroup, StoredFile, TimelineEntry, Value, Where } from "../api";
import { useLink as useLinkOf } from "../files/links";
import { useLoad } from "../lib/useLoad";
import { recordPath, screenPath } from "../org";
import { openPath } from "../lib/opens";
import { useSteps } from "../undo/Undo";
import { placeOf, useHost } from "./host";

// What a read gives a screen: the data once it is there (the last data stays while it loads again), the error of the
// last try, and `reload`. Every read loads again by itself after a write made through `useWrite`.
export type Loaded<T> = { data: T | undefined; error: unknown; loading: boolean; reload: () => void };

// What a module's own code reads cannot be told before it runs: the address remembers it, so the next visit's
// prefetch (frame/prefetch.ts) asks for the same.
function useRead<T>(key: string, load: (signal: AbortSignal) => Promise<T>): Loaded<T> {
  const { api, root, module, screen, recordId, failed } = useHost();
  const { data, error, loading, reload } = useLoad(key, load);
  useEffect(() => api.cache?.remember(screenPath(root, module, screen, recordId), key, load));
  useEffect(() => {
    if (error && failed) failed(readFailed(key, error));
  }, [error, failed, key]);
  return { data, error, loading, reload };
}

// „useAggregate("prueftermin"): Das Feld „x“ gibt es hier nicht.“ of a read's key (`aggregate:app.prueftermin:{…}`)
const HOOKS: Record<string, string> = { list: "useList", record: "useRecord", aggregate: "useAggregate", aggregates: "useAggregates" };
function readFailed(key: string, error: unknown): string {
  const [kind = "", place = ""] = key.split(":");
  const said = error instanceof Error ? error.message : String(error);
  return `${HOOKS[kind] ?? kind}("${place.split(".").pop()}"): ${said}`;
}

// A field asked to be one of no values: nothing matches, so nothing is asked (a screen looking up the articles of
// lines that have none would otherwise ask once per line).
const matchesNothing = (where: Where = {}) => Object.values(where).some((condition) => typeof condition === "object" && condition !== null && !Array.isArray(condition) && Array.isArray(condition.in) && condition.in.length === 0);

// Records of an entity as the person may see them: `where` in the data API's form, `sort` (`-due_date`), paging.
export function useList(entity: string, query: ListQuery = {}): Loaded<Page> {
  const { api, module } = useHost();
  const [owner, name] = placeOf(module, entity);
  return useRead(`list:${owner}.${name}:${JSON.stringify(query)}`, (signal) => (matchesNothing(query.where) ? Promise.resolve({ items: [], total: 0 }) : api.list(owner, name, query, signal)));
}

// Every record of an entity, page after page (the runtime gives at most `max_limit` at once), up to `most`: for
// screens that work out figures over all of them.
export function useAll(entity: string, query: Omit<ListQuery, "limit" | "offset"> = {}, most = 5000): Loaded<Page> {
  const { api, module } = useHost();
  const [owner, name] = placeOf(module, entity);
  return useRead(`all:${owner}.${name}:${JSON.stringify(query)}:${most}`, async (signal) => {
    if (matchesNothing(query.where)) return { items: [], total: 0 };
    const items: DataRecord[] = [];
    for (;;) {
      const page = await api.list(owner, name, { ...query, limit: most, offset: items.length }, signal);
      items.push(...page.items);
      if (page.items.length === 0 || items.length >= Math.min(page.total, most)) return { items: items.slice(0, most), total: page.total };
    }
  });
}

export function useRecord(entity: string, id: string | undefined): Loaded<DataRecord> {
  const { api, module } = useHost();
  const [owner, name] = placeOf(module, entity);
  return useRead(`record:${owner}.${name}:${id ?? ""}`, (signal) => (id ? api.get(owner, name, id, signal) : Promise.reject(new Error("no record id"))));
}

// What happened to a record, newest first: made, changed (which field from what to what), its actions, notes.
export function useHistory(entity: string, id: string | undefined): Loaded<TimelineEntry[]> {
  const { api, module } = useHost();
  const [owner, name] = placeOf(module, entity);
  return useRead(`timeline:${owner}.${name}:${id ?? ""}`, (signal) => (id ? api.timeline(owner, name, id, signal) : Promise.resolve([])));
}

// What points at a record, as its record screen lists it: one group per entity and reference (`via`) of any module,
// also of a module this one does not use, with how many there are and the newest few.
export function useRelated(entity: string, id: string | undefined): Loaded<RelatedGroup[]> {
  const { api, module } = useHost();
  const [owner, name] = placeOf(module, entity);
  return useRead(`related:${owner}.${name}:${id ?? ""}`, (signal) => (id ? api.related(owner, name, id, signal) : Promise.resolve([])));
}

export type { AggregateQuery };

// Counts and sums: one row without `group_by`, else one per value (or per period of a date, or per range of a number).
// A sum is named `sum_<field>`, a count `count`.
export function useAggregate(entity: string, query: AggregateQuery): Loaded<AggregateRow[]> {
  const { api, module } = useHost();
  const [owner, name] = placeOf(module, entity);
  return useRead(`aggregate:${owner}.${name}:${JSON.stringify(query)}`, async (signal) => byField(query, (await api.aggregate(owner, name, query, signal)).rows));
}

// A row's group under `group`, and under the field it is grouped by too, where no metric holds that name: a chart
// given x="wartungsfirma" draws the same as one given x="group".
export function byField(query: AggregateQuery, rows: AggregateRow[]): AggregateRow[] {
  const field = query.group_by;
  return field ? rows.map((row) => (field in row ? row : { ...row, [field]: row.group })) : rows;
}

// Several of them over one entity at once (the columns of each part of a chart and its line), each query's rows in
// the order asked.
export function useAggregates(entity: string, queries: AggregateQuery[]): Loaded<AggregateRow[][]> {
  const { api, module } = useHost();
  const [owner, name] = placeOf(module, entity);
  return useRead(`aggregates:${owner}.${name}:${JSON.stringify(queries)}`, (signal) => Promise.all(queries.map(async (query) => byField(query, (await api.aggregate(owner, name, query, signal)).rows))));
}

// What one of the module's own signed-in GET routes answers (`routes.py`), such as figures worked out in code. Not
// remembered for the next prefetch: the route may write, so only the person opening the screen runs it.
export function useRoute<T>(path: string): Loaded<T> {
  const { api, module } = useHost();
  return useLoad(`route:${module}${path}`, (signal) => api.moduleGet<T>(module, path, signal));
}

// Writes with the person's rights. A refusal throws an ApiError whose message is a German sentence to show. A write
// leaves the screen's own steps to take back (useUndo) and drops everyone else's.
export function useWrite() {
  const { api, module, changed } = useHost();
  const steps = useSteps();
  return useMemo(() => {
    const done = async <T>(write: Promise<T>): Promise<T> => {
      const result = await write;
      steps?.keep(module);
      changed();
      return result;
    };
    return {
      create: (entity: string, values: Record<string, Value>) => done(api.create(...placeOf(module, entity), values)),
      update: (entity: string, id: string, values: Record<string, Value>) => done(api.update(...placeOf(module, entity), id, values)),
      remove: (entity: string, id: string) => done(api.remove(...placeOf(module, entity), id)),
      // a button of a module (`module.action` for another module's): on a record with `record`, else module-wide
      run: (action: string, { record = null, params = {} }: { record?: string | null; params?: Record<string, Value> } = {}) => {
        const [owner, name] = placeOf(module, action);
        return done(api.runAction(owner, name, record, params));
      },
    };
  }, [api, module, changed, steps]);
}

// The screen's own steps the person takes back with Ctrl+Z (Cmd+Z on a Mac) or a toast's „Rückgängig“, newest first.
// `push` after a write that can be taken back (`back` undoes it, by the screen's own writes) gives back what takes
// this step back, for `toast({message, undo})`; `clear` after one that cannot.
export function useUndo() {
  const { module } = useHost();
  const steps = useSteps();
  return useMemo(
    () => ({
      push: (label: string, back: () => Promise<unknown> | void): (() => void) => steps?.push({ label, back }, module) ?? (() => {}),
      clear: () => steps?.clear(),
    }),
    [module, steps],
  );
}

export function useNavigate() {
  const { meta, root, module, go, open } = useHost();
  return useMemo(
    () => ({
      // a screen of this module (or `module.screen`), with a record's id for a record screen
      toScreen: (screen: string, id?: string) => go(screenPath(root, ...placeOf(module, screen), id)),
      // the list of an entity (`module.entity` for another module's) with what a `where` finds, under `label`
      toList: (entity: string, where?: Where, label?: string) => {
        const path = openPath({ meta, root }, module, { entity: placeOf(module, entity).join("."), where, label });
        if (path) go(path);
      },
      // the record screen of a record; nothing when its entity has none
      toRecord: (entity: string, id: string) => {
        const path = recordPath({ meta, root }, ...placeOf(module, entity), id);
        if (path) go(path);
      },
      // a record in the shell's record view sliding in over the page (sdk/RecordView.tsx)
      openRecord: open,
    }),
    [meta, root, module, go, open],
  );
}

// How much room the screen has: its area's width in pixels, and whether the frame lays out for one column (below
// 720px, a phone). A screen that sets things side by side puts them under each other when `narrow`.
export function useWidth(): { width: number; narrow: boolean } {
  const { width, narrow } = useHost();
  return { width, narrow };
}

export function usePerson() {
  const { id, name, admin, positions } = useHost().meta.me;
  return { id, name, admin, positions };
}

// An entity as the runtime describes it to this person (labels, fields with their labels and choices); undefined
// when the person may not see it.
export function useEntity(entity: string): Entity | undefined {
  const { meta, module } = useHost();
  const [owner, name] = placeOf(module, entity);
  return meta.modules[owner]?.entities[name];
}

// The screen's own record id, when it was opened for a record (a panel on a record screen, `…/<screen>/<id>`).
export function useRecordId(): string | undefined {
  return useHost().recordId;
}

// The files on a record the person may see, newest first (photos carry their size and when they were taken).
export function useFiles(entity: string, id: string | undefined): Loaded<RecordDocument[]> {
  const { api, module } = useHost();
  const [owner, name] = placeOf(module, entity);
  return useRead(`files:${owner}.${name}:${id ?? ""}`, (signal) => (id ? api.documents({ entity: `${owner}.${name}`, id }, signal) : Promise.resolve([])));
}

// A link for what the browser opens by itself: `useLink(downloads.file(id))` for an <img> or an <a>; it holds for a
// minute and is taken again before it runs out. null until it is there.
export function useLink(path: string | null): string | null {
  return useLinkOf(useHost().api, path);
}

// Keeps a file (a photo from the camera) on a record of the person's, with their rights.
// Without a record (`upload(file)`) the file is kept for the person alone, and becomes the record's when its id is
// put into a file field of the record made afterwards (a photo taken before the site exists).
export function useUpload() {
  const { api, module, changed } = useHost();
  const steps = useSteps();
  return useMemo(
    () => async (file: File, entity?: string, id?: string): Promise<StoredFile> => {
      if (!entity || !id) return api.upload(file, [], "me");
      const [owner, name] = placeOf(module, entity);
      const stored = await api.upload(file, [{ entity: `${owner}.${name}`, id }]);
      steps?.keep(module);
      changed();
      return stored;
    },
    [api, module, changed, steps],
  );
}

// The organization's people for a person picker (team accounts are left out), found by what is typed.
export function usePeople(q = ""): Loaded<Person[]> {
  const { api } = useHost();
  return useRead(`people:${q}`, async (signal) => (await api.people(q, {}, signal)).items);
}

// how often long work that still runs is asked for again
const JOBS_POLL_MS = 2000;

// Long work of this module (an action declared `long`, an import) the person started, newest first; with a record,
// that record's; with `{module}`, another module's (a screen that runs `other.action`). While some still runs it is
// asked for again, so progress and the end show by themselves.
export function useJobs(about?: { entity: string; id: string } | { module: string }): Loaded<Job[]> {
  const { api, module } = useHost();
  const record = about && "entity" in about ? about : undefined;
  const [owner, name] = record ? placeOf(module, record.entity) : [module, ""];
  const target = record ? { entity: `${owner}.${name}`, id: record.id } : undefined;
  const of = about && "module" in about ? about.module : module;
  const read = useRead(`jobs:${of}:${target ? `${target.entity}:${target.id}` : ""}`, (signal) => api.jobs(target ? { about: target } : { module: of }, signal));
  const running = read.data?.some((job) => job.status === "queued" || job.status === "running");
  const { reload } = read;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(reload, JOBS_POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, reload]);
  return read;
}
