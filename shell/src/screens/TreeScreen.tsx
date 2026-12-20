import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { messageOf, type DataRecord, type Field, type TreeScreen as TreeSpec } from "../api";
import { copy } from "../copy";
import { alignOf, FieldValue } from "../fields/FieldValue";
import { isBlank } from "../lib/format";
import { fieldPathOf } from "../lib/livePaths";
import { childCounts, foundTree, treeRows, type TreeRow } from "../lib/tree";
import { useLoad } from "../lib/useLoad";
import { mergeWhere } from "../lib/where";
import { entityOf, openedAt, useModule, useOrg } from "../org";
import { CreateDialog } from "../record/CreateDialog";
import { useStartCreate } from "../record/CreatePage";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { LoadProblem, Notice, SkeletonRows } from "../ui/layout";
import { useToast } from "../ui/Toast";
import { useNarrow } from "../ui/width";
import { SearchBox } from "./ListFilters";
import { ModuleBar } from "./ModuleBar";
import type { ScreenProps } from "./ModuleScreen";
import { LEVEL_AT_MOST, treeReads } from "./reads";

// the most records of one level the runtime gives at once
// how far a level stands in from the one above it
const INDENT_PX = 20;

// Records that hang from each other (a bill of materials, cost centres, folders): those that hang from none at the
// top, each with how many hang from it; a row folds open to those, one step further in, all folded at first. A row
// opens its record. A search shows what it finds with every record on the way to it folded open.
export function TreeScreen({ module, name, screen }: ScreenProps<TreeSpec>) {
  const org = useOrg();
  const { api } = org;
  const navigate = useNavigate();
  const toast = useToast();
  const narrow = useNarrow();
  const found = useModule(module);
  const entity = entityOf(found, screen.entity);
  const columns = screen.columns.filter((column) => entity.fields[column]);
  const [first, ...rest] = columns;
  const [q, setQ] = useState("");
  // what the person folded open or shut, over what is open at first
  const [folded, setFolded] = useState<Map<string, boolean>>(new Map());
  const [loaded, setLoaded] = useState<Map<string, DataRecord[]>>(new Map());
  const [creating, setCreating] = useState(false);
  const startCreate = useStartCreate();
  const create = () => startCreate(module, screen.entity) || setCreating(true);

  const reads = treeReads(api, module, screen, entity, q);
  const { sort } = reads;
  const counts = useLoad(...reads.counts);
  const top = useLoad(...reads.top);
  const reload = () => {
    setLoaded(new Map());
    counts.reload();
    top.reload();
  };

  const tally = childCounts(counts.data?.rows ?? []);
  const search = top.data?.search ?? null;
  const tree = search ? foundTree(search.records, screen.parent, search.matches) : null;
  const isOpen = (id: string) => folded.get(id) ?? tree?.path.has(id) ?? false;
  const childrenOf = (id: string) => loaded.get(id) ?? tree?.children.get(id);
  const rows = top.data ? treeRows(tree ? tree.top : top.data.items, childrenOf, tally, isOpen, search?.matches) : [];

  const toggle = async (record: DataRecord) => {
    const open = !isOpen(record.id);
    setFolded((current) => new Map(current).set(record.id, open));
    if (!open || loaded.has(record.id)) return;
    try {
      const page = await api.list(module, screen.entity, { where: mergeWhere(screen.where, { [screen.parent]: record.id }), sort, limit: LEVEL_AT_MOST });
      setLoaded((current) => new Map(current).set(record.id, page.items));
    } catch (error) {
      setFolded((current) => new Map(current).set(record.id, false));
      toast({ message: messageOf(error), tone: "danger" });
    }
  };

  const shownAtTop = tree ? null : top.data;
  const more = shownAtTop ? shownAtTop.total - shownAtTop.items.length : 0;
  return (
    <>
      <ModuleBar
        module={module}
        screen={name}
        onChanged={reload}
        action={
          entity.can.create && (
            <Button variant="primary" data-create={screen.entity} onClick={create}>
              <Plus className="size-4" aria-hidden />
              {copy.record.create(entity.label.one)}
            </Button>
          )
        }
      />
      <div role="search" className="flex min-h-14 shrink-0 items-center gap-2 px-6 py-2.5 narrow:px-4">
        <SearchBox
          q={q}
          onSearch={(text) => {
            setFolded(new Map());
            setQ(text);
          }}
        />
      </div>
      {top.error || counts.error ? (
        <LoadProblem error={top.error ?? counts.error} onRetry={reload} />
      ) : !top.data ? (
        <SkeletonRows rows={8} className="px-6 narrow:px-4" />
      ) : rows.length === 0 ? (
        <Notice title={q ? copy.tree.nothingFound : copy.tree.empty(entity.label.many)} />
      ) : (
        <div data-scrolls className={cn("min-h-0 flex-1 overflow-y-auto transition-opacity duration-150", top.loading && "opacity-60")}>
          <table aria-label={screen.title ?? entity.label.many} className="w-full border-collapse text-body">
            <thead className="sticky top-0 z-[1] bg-surface-raised narrow:hidden">
              <tr className="h-9 border-b border-hairline">
                {(narrow ? columns.slice(0, 1) : columns).map((column) => (
                  <th key={column} scope="col" data-live-path={fieldPathOf(screen.entity, column)} className={cn("px-4 text-meta font-medium whitespace-nowrap text-ink-muted first:pl-6 last:pr-6", alignOf(entity.fields[column]))}>
                    {entity.fields[column]?.label || column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Row key={`${row.depth}:${row.record.id}`} row={row} columns={first ? [first, ...rest] : []} entity={entity.fields} searching={Boolean(search)} narrow={narrow} onToggle={() => void toggle(row.record)} onOpen={() => {
                  const to = openedAt(org, module, screen.entity, row.record);
                  if (to) void navigate(to);
                }} />
              ))}
              {more > 0 && (
                <tr>
                  <td colSpan={columns.length} className="px-6 py-3 text-small text-ink-muted narrow:px-4">
                    {copy.tree.more(more)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {creating && (
        <CreateDialog
          module={module}
          entityName={screen.entity}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            reload();
          }}
        />
      )}
    </>
  );
}

// A row: the fold (where records hang from it), what it is called, how many hang from it, then its other columns.
// Narrow, the other columns stand under its name.
function Row({ row, columns, entity, searching, narrow, onToggle, onOpen }: { row: TreeRow; columns: string[]; entity: Record<string, Field>; searching: boolean; narrow: boolean; onToggle: () => void; onOpen: () => void }) {
  const { record, depth, count, open, match } = row;
  const [first, ...rest] = columns;
  const name = first ? <FieldValue field={entity[first] as Field} name={first} record={record} /> : record._title;
  const under = rest.filter((column) => !isBlank(record[column]));
  return (
    <tr data-browse onClick={onOpen} className="h-11 cursor-pointer border-b border-hairline transition-colors duration-100 hover:bg-surface">
      <td className="py-1 pr-4 pl-6 narrow:pl-4">
        <div className="flex min-w-0 items-center gap-1" style={{ paddingLeft: depth * INDENT_PX }}>
          {count > 0 ? (
            <button
              type="button"
              aria-label={open ? copy.tree.close(record._title) : copy.tree.open(record._title)}
              onClick={(event) => {
                event.stopPropagation();
                onToggle();
              }}
              className="-ml-2 grid size-8 shrink-0 place-items-center rounded-control text-ink-muted transition-colors duration-100 hover:bg-surface-tint hover:text-ink touch:size-11"
            >
              <ChevronRight className={cn("size-4 transition-transform duration-150", open && "rotate-90")} aria-hidden />
            </button>
          ) : (
            <span aria-hidden className="-ml-2 size-8 shrink-0 touch:size-11" />
          )}
          <span className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className={cn("truncate", depth === 0 || match ? "font-medium text-ink" : "text-ink-body", searching && !match && "font-normal text-ink-muted")}>{name}</span>
              {count > 0 && <span className="shrink-0 text-small text-ink-faint tabular-nums">{copy.tree.count(count)}</span>}
            </span>
            {narrow && under.length > 0 && (
              <span className="truncate text-small text-ink-muted">
                {under.map((column, index) => (
                  <span key={column}>
                    {index > 0 && <span aria-hidden> · </span>}
                    <FieldValue field={entity[column] as Field} name={column} record={record} />
                  </span>
                ))}
              </span>
            )}
          </span>
        </div>
      </td>
      {!narrow &&
        rest.map((column) => (
          <td key={column} className={cn("px-4 whitespace-nowrap text-ink-body last:pr-6", alignOf(entity[column]))}>
            <FieldValue field={entity[column] as Field} name={column} record={record} />
          </td>
        ))}
    </tr>
  );
}
