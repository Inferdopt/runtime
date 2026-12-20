import { createContext, useContext, useEffect } from "react";
import type { Api, DataRecord, Entity, Meta, Module } from "./api";
import type { Report } from "./activity";
import { writeListState, type Behind } from "./lib/where";

// What every screen of the app shares: its address root (live or draft), the API of that slot, what the runtime
// said about its modules, and where steps are reported.
export type Org = {
  root: string;
  api: Api;
  meta: Meta;
  report: Report;
  // on a page written as code, where a record opens: over the page (sdk/host.tsx), not on a page of its own
  openAt?: (module: string, entity: string, id: string) => string;
};

export const OrgContext = createContext<Org | null>(null);

// The app's name as the platform's frame shows it above the app (frame/Embedded.tsx): a bar under it does not name the
// app again. Null outside the platform's frame.
export const FramedName = createContext<string | null>(null);

export function useOrg(): Org {
  const org = useContext(OrgContext);
  if (!org) throw new Error("useOrg outside an organization");
  return org;
}

// What the browser tab and the history say: the place first, then whose it is. Without a place it is left alone.
export function useTitle(place: string | undefined): void {
  const { name } = useOrg().meta.organization;
  useEffect(() => {
    if (place) document.title = `${place} · ${name}`;
  }, [place, name]);
}

// A record's id is any text (an example's is what its workshop wrote): its part of the address is encoded.
export function screenPath(root: string, module: string, screen: string, id?: string): string {
  return `${root}/m/${module}/${screen}${id ? `/${encodeURIComponent(id)}` : ""}`;
}

export function recordPath(org: Pick<Org, "meta" | "root" | "openAt">, module: string, entity: string, id: string): string | null {
  const screen = org.meta.modules[module]?.entities[entity]?.record_screen;
  if (!screen) return null;
  return org.openAt ? org.openAt(module, entity, id) : screenPath(org.root, module, screen, id);
}

// The page of the record a reference of this record points at (`_refs`), if it has one.
export function refPath(org: Pick<Org, "meta" | "root" | "openAt">, record: DataRecord, name: string): string | null {
  const target = record._refs?.[name];
  if (!target) return null;
  const [module = "", entity = ""] = target.entity.split(".");
  return recordPath(org, module, entity, target.id);
}

// Where a record opens: its own page, or for a child without one the page of its parent, which lists it.
export function openedAt(org: Pick<Org, "meta" | "root" | "openAt">, module: string, entity: string, record: DataRecord): string | null {
  const own = recordPath(org, module, entity, record.id);
  const parent = org.meta.modules[module]?.entities[entity]?.parent;
  const parentId = parent ? record[parent] : null;
  return own ?? (parent && typeof parentId === "string" && parentId ? recordPath(org, module, parent, parentId) : null);
}

// The id a record screen's address carries while it makes a new record instead of showing one.
export const NEW_RECORD = "new";

// Where a new record of an entity is made: its record screen, empty; null when it has none.
export function createPath(org: Pick<Org, "meta" | "root">, module: string, entity: string): string | null {
  const screen = org.meta.modules[module]?.entities[entity]?.record_screen;
  return screen ? screenPath(org.root, module, screen, NEW_RECORD) : null;
}

export function listPath(org: Pick<Org, "meta" | "root">, module: string, entity: string, behind: Behind = { filters: {}, fixed: null }): string | null {
  const screen = org.meta.modules[module]?.entities[entity]?.list_screen;
  if (!screen) return null;
  const sort = (org.meta.modules[module]?.screens[screen] as { sort?: string } | undefined)?.sort ?? "";
  return `${screenPath(org.root, module, screen)}${writeListState({ q: "", sort, page: 1, ...behind }, sort)}`;
}

export function useModule(module: string): Module {
  const found = useOrg().meta.modules[module];
  if (!found) throw new Error(`module ${module} is not in meta`);
  return found;
}

export function entityOf(module: Module, name: string): Entity {
  const entity = module.entities[name];
  if (!entity) throw new Error(`entity ${name} is not in meta`);
  return entity;
}
