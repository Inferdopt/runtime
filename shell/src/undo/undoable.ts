import type { Api, DataRecord, Meta, Module, TimelineEntry, Value } from "../api";
import { copy } from "../copy";
import type { Undo } from "./stack";

// how many records the client remembers as last read, to know what a change replaces without asking again
const SEEN_MOST = 500;
// a record made anew carries nothing of what its timeline told beyond changes of records: no notes, files, mails,
// actions run on it
const PLAIN_HISTORY = new Set(["record.created", "record.updated", "record.deleted"]);
const plain = new WeakMap<Api, Api>();

// The client as it was, for a module's own screen: it says its own steps (sdk/data.ts).
export const withoutSteps = (api: Api): Api => plain.get(api) ?? api;

// What a deleted record is made anew from, or null when it would not come back as it was: children went with it, a
// value only the module sets (a number given by itself) cannot be written again, or its timeline holds more than
// changes. Fields hidden from the person are not in the record either way.
export function restorable(module: Module | undefined, entity: string, record: DataRecord, history: TimelineEntry[]): Record<string, Value> | null {
  const fields = Object.entries(module?.entities[entity]?.fields ?? {});
  const children = Object.values(module?.entities ?? {}).some((other) => other.parent === entity);
  const fixed = fields.some(([name, field]) => field.readonly && !field.formula && record[name] != null);
  if (!fields.length || children || fixed || history.some((entry) => !PLAIN_HISTORY.has(entry.type))) return null;
  const values = fields.filter(([name, field]) => !field.readonly && record[name] != null).map(([name]) => [name, record[name] as Value]);
  return Object.fromEntries(record.owner ? [...values, ["owner", record.owner]] : values);
}

// The shell's client with a step for each write it can take back (`steps`, undo/stack.ts): a change writes the values
// it replaced back, a new record is deleted again, a deleted record is made anew where `restorable` allows. Every other
// write clears the steps, so Ctrl+Z never takes back something older than the last thing done.
export function undoable(api: Api, meta: Meta, steps: Pick<Undo, "push" | "clear">): Api {
  const seen = new Map<string, DataRecord>();
  const key = (module: string, entity: string, id: string) => `${module}.${entity}:${id}`;
  const remember = (module: string, entity: string, record: DataRecord) => {
    const at = key(module, entity, record.id);
    seen.delete(at);
    seen.set(at, record);
    if (seen.size > SEEN_MOST) seen.delete(seen.keys().next().value as string);
    return record;
  };
  // a record made anew has a new id: older steps reach it under that one
  const renamed = new Map<string, string>();
  const idOf = (id: string): string => {
    const next = renamed.get(id);
    return next ? idOf(next) : id;
  };
  const what = (module: string, entity: string, record: DataRecord) => copy.undo.what(meta.modules[module]?.entities[entity]?.label.one ?? entity, record._title);
  // what a change replaces: the record as last read, else read now
  const before = async (module: string, entity: string, id: string, names: string[]) => {
    const known = seen.get(key(module, entity, id));
    return known && names.every((name) => name in known) ? known : remember(module, entity, await api.get(module, entity, id));
  };
  const final =
    <A extends unknown[], R>(write: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      const result = await write(...args);
      seen.clear();
      steps.clear();
      return result;
    };
  const wrapped: Api = {
    ...api,
    get: async (module, entity, id, signal) => remember(module, entity, await api.get(module, entity, id, signal)),
    list: async (module, entity, query, signal) => {
      const page = await api.list(module, entity, query, signal);
      page.items.forEach((record) => remember(module, entity, record));
      return page;
    },
    update: async (module, entity, id, values) => {
      const names = Object.keys(values);
      const was = await before(module, entity, id, names);
      const record = remember(module, entity, await api.update(module, entity, id, values));
      if (!names.every((name) => name in was)) {
        steps.clear();
        return record;
      }
      const previous = Object.fromEntries(names.map((name) => [name, was[name] as Value]));
      steps.push({ label: copy.undo.changed(what(module, entity, record)), back: async () => remember(module, entity, await api.update(module, entity, idOf(id), previous)) });
      return record;
    },
    create: async (module, entity, values) => {
      const record = remember(module, entity, await api.create(module, entity, values));
      if (record._can?.delete === false) steps.clear();
      else steps.push({ label: copy.undo.created(what(module, entity, record)), back: () => api.remove(module, entity, idOf(record.id)) });
      return record;
    },
    remove: async (module, entity, id) => {
      const [record, history] = await Promise.all([api.get(module, entity, id), api.timeline(module, entity, id)]);
      await api.remove(module, entity, id);
      seen.delete(key(module, entity, id));
      const values = restorable(meta.modules[module], entity, record, history);
      if (!values) {
        steps.clear();
        return;
      }
      steps.push({
        label: copy.undo.removed(what(module, entity, record)),
        back: async () => {
          const made = remember(module, entity, await api.create(module, entity, values));
          renamed.set(id, made.id);
        },
      });
    },
    createSeries: final(api.createSeries),
    runAction: final(api.runAction),
    addNote: final(api.addNote),
    upload: final(api.upload),
    importStart: final(api.importStart),
    cancelJob: final(api.cancelJob),
    saveSettings: final(api.saveSettings),
    subscribe: final(api.subscribe),
    revokeFeed: final(api.revokeFeed),
  };
  plain.set(wrapped, api);
  return wrapped;
}
