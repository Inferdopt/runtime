import { Check, Plus } from "lucide-react";
import { Fragment, useState } from "react";
import { messageOf, type DataRecord, type Entity, type Field } from "../api";
import { copy } from "../copy";
import { FieldValue } from "../fields/FieldValue";
import { isBlank } from "../lib/format";
import { isEditable } from "../lib/screens";
import { useOrg } from "../org";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { Notice } from "../ui/layout";
import { useToast } from "../ui/Toast";
import { LineDialog } from "./ChildTable";

const TEXT = "flex min-h-11 min-w-0 flex-1 items-baseline gap-2 self-stretch py-2.5 text-left narrow:flex-col narrow:items-start narrow:justify-center narrow:gap-0.5 narrow:py-1.5";

// A record's lines as a checklist (a section's `check`): how many are done over a thin bar, then each line with its
// box. Ticking saves at once, through the same change of the line as anywhere else, for whoever may change it; the
// line's name opens it to change. Its first column names it, the others follow it, quieter.
export function Checklist({ module, child, entity, parent, parentId, columns, check, items, canWrite, onChanged }: { module: string; child: string; entity: Entity; parent: string; parentId: string; columns: string[]; check: string; items: DataRecord[]; canWrite: boolean; onChanged: () => void }) {
  const { api } = useOrg();
  const toast = useToast();
  // what a tick changed, as long as the line is the one read before it
  const [ticked, setTicked] = useState<Record<string, { line: DataRecord; on: boolean }>>({});
  const [opened, setOpened] = useState<DataRecord | "new" | null>(null);
  const shown = columns.filter((column) => entity.fields[column] && column !== check);
  const [first, ...rest] = shown;
  const tickable = canWrite && isEditable(entity.fields[check]);
  const isDone = (line: DataRecord) => (ticked[line.id]?.line === line ? ticked[line.id]?.on : line[check] === true) ?? false;
  const done = items.filter(isDone).length;

  const tick = async (line: DataRecord) => {
    const next = !isDone(line);
    setTicked((current) => ({ ...current, [line.id]: { line, on: next } }));
    try {
      await api.update(module, child, line.id, { [check]: next });
      onChanged();
    } catch (error) {
      setTicked(({ [line.id]: _, ...others }) => others);
      toast({ message: messageOf(error), tone: "danger" });
    }
  };

  if (items.length === 0 && !canWrite) return <Notice title={copy.record.linesEmpty(entity.label.many)} />;
  return (
    <div className="flex flex-col">
      {items.length > 0 && (
        <div className="flex flex-col gap-1.5 pt-3 pb-2" aria-live="polite">
          <p className="text-small text-ink-muted">{copy.record.checked(done, items.length)}</p>
          <div className="h-1 overflow-hidden rounded-full bg-surface-tint" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} aria-label={copy.record.checked(done, items.length)}>
            <div className="h-full rounded-full bg-success transition-[width] duration-200" style={{ width: `${(done / items.length) * 100}%` }} />
          </div>
        </div>
      )}
      {canWrite && (
        <Button variant="ghost" onClick={() => setOpened("new")} className="-ml-2 mb-1 self-start text-ink-muted">
          <Plus className="size-4" aria-hidden />
          {copy.record.addLine(entity.label.one)}
        </Button>
      )}
      <ul>
        {items.map((line) => {
          const on = isDone(line);
          const mayTick = tickable && Boolean(line._can?.update);
          const mayOpen = canWrite && Boolean(line._can?.update);
          const others = rest.filter((name) => !isBlank(line[name]));
          const name = first ? <FieldValue field={entity.fields[first] as Field} name={first} record={line} /> : line._title;
          // narrow, what else the line holds stands under its name
          const text = (
            <>
              <span className={cn("min-w-0 truncate", on ? "text-ink-muted line-through decoration-line-strong" : "text-ink")}>{name}</span>
              {others.length > 0 && (
                <span className="min-w-0 shrink-0 truncate text-small text-ink-muted narrow:shrink">
                  {others.map((column, index) => (
                    <Fragment key={column}>
                      {index > 0 && <span aria-hidden> · </span>}
                      <FieldValue field={entity.fields[column] as Field} name={column} record={line} />
                    </Fragment>
                  ))}
                </span>
              )}
            </>
          );
          return (
            <li key={line.id} className="flex min-h-11 items-center gap-1 border-b border-hairline">
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-label={line._title}
                disabled={!mayTick}
                onClick={() => void tick(line)}
                className="-ml-2.5 grid size-11 shrink-0 place-items-center rounded-control disabled:cursor-default"
              >
                <span className={cn("grid size-[18px] place-items-center rounded-[5px] border transition-colors duration-100", on ? "border-success bg-success text-white" : "border-line-strong bg-surface-raised", !mayTick && !on && "bg-surface-sunken")}>
                  {on && <Check className="size-3.5" strokeWidth={3} aria-hidden />}
                </span>
              </button>
              {mayOpen ? (
                <button type="button" onClick={() => setOpened(line)} className={TEXT}>
                  {text}
                </button>
              ) : (
                <span className={TEXT}>{text}</span>
              )}
            </li>
          );
        })}
      </ul>
      {opened && (
        <LineDialog
          module={module}
          child={child}
          entity={entity}
          columns={[...shown, check].filter((column) => isEditable(entity.fields[column]))}
          line={opened === "new" ? null : opened}
          parent={parent}
          parentId={parentId}
          onClose={() => setOpened(null)}
          onDone={() => {
            setOpened(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
