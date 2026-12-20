import type { Meta, Where } from "../api";
import { listPath, recordPath, type Org } from "../org";
import { behindOf } from "./where";

// A row a module works out itself (a customer's revenue, an age of open items) may say what is behind it: `_open`
// names an entity (`module.entity`) and either one record (`id`) or the records a `where` finds, as a list.
export type Opens = { entity: string; id?: string; where?: Where; label?: string };

export function openPath(org: Pick<Org, "meta" | "root">, here: string, opens: unknown): string | null {
  if (!opens || typeof opens !== "object") return null;
  const { entity, id, where, label } = opens as Opens;
  if (typeof entity !== "string") return null;
  const [module, name] = entity.includes(".") ? (entity.split(".") as [string, string]) : [here, entity];
  if (id) return recordPath(org, module, name, id);
  return listPath(org as Org, module, name, behindOf(where, label ?? labelOf(org.meta, module, name)));
}

function labelOf(meta: Meta, module: string, entity: string): string {
  return meta.modules[module]?.entities[entity]?.label.many ?? entity;
}
