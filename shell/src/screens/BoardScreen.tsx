import { ArrowRight, ArrowRightLeft, Plus } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Link, useNavigate } from "react-router";
import { messageOf, type BoardScreen as BoardSpec, type DataRecord, type Entity, type Field, type Value } from "../api";
import { copy } from "../copy";
import { ChoiceBadge, FieldValue } from "../fields/FieldValue";
import { formatValue } from "../lib/format";
import { boardColumns, boardKey, fieldMove, rowsThatFit, type BoardColumn, type FieldMove } from "../lib/screens";
import { fieldPathOf, useLiveEntity } from "../lib/livePaths";
import { useLoad } from "../lib/useLoad";
import { entityOf, listPath, openedAt, recordPath, useModule, useOrg } from "../org";
import { useActionFlow } from "../record/actions";
import { CreateDialog } from "../record/CreateDialog";
import { useStartCreate } from "../record/CreatePage";
import { Button, TEXT_LINK } from "../ui/Button";
import { cn } from "../ui/cn";
import { LoadProblem, SkeletonRows } from "../ui/layout";
import { Picker } from "../ui/Picker";
import { useToast } from "../ui/Toast";
import { useTouch } from "../ui/width";
import { ModuleBar } from "./ModuleBar";
import type { ScreenProps } from "./ModuleScreen";
import { boardReads } from "./reads";
import { COUNT, LINE } from "../sdk/ui/style";

const HEAD_PX = 58;
const CARD_PX = 62;

// The row's words, all of which open the record: its title with its figure beside it, and under it the subtitle.
const CARD_TEXT = "flex h-full min-w-0 flex-1 flex-col justify-center rounded-sm outline-offset-[-2px]";

function CardText({ entity, record, card: { title, subtitle, value } }: { entity: Entity; record: DataRecord; card: BoardSpec["card"] }) {
  const liveEntity = useLiveEntity();
  return (
    <>
      <span className="flex items-baseline justify-between gap-2">
        <span data-live-path={fieldPathOf(liveEntity, title)} className="min-w-0 truncate font-medium text-ink">
          <FieldValue field={entity.fields[title] as Field} name={title} record={record} />
        </span>
        {value && entity.fields[value] && (
          <span data-live-path={fieldPathOf(liveEntity, value)} className="shrink-0 text-ink">
            <FieldValue field={entity.fields[value]} name={value} record={record} />
          </span>
        )}
      </span>
      {subtitle && entity.fields[subtitle] && (
        <span title={formatValue(entity.fields[subtitle], record[subtitle], record, subtitle)} data-live-path={fieldPathOf(liveEntity, subtitle)} className="truncate text-small text-ink-muted">
          <FieldValue field={entity.fields[subtitle]} name={subtitle} record={record} rich />
        </span>
      )}
    </>
  );
}

// what a step's records sum, under its name as a column head or an overview's step says it („Tage: 17“)
export const stepSum = (entity: Entity, summed: string, value: Value): string => `${entity.fields[summed]?.label ?? summed}: ${formatValue(entity.fields[summed] as Field, value)}`;

// One column per option of a choice field, for yes and no, or per record or person a reference or person field points
// at (`boardColumns`), the records as rows in their column. Dragging a row to another column
// changes the field the way `fieldMove` decides: through the action that stands for that step, or directly.
// Columns the dragged record cannot go to fade while it is held. A finger cannot drag: on a touch device every row
// has a button that offers the other columns instead. Narrow, a column takes most of the width and the board snaps
// from column to column, the next one showing at the edge.
export function BoardScreen({ module, name, screen }: ScreenProps<BoardSpec>) {
  const org = useOrg();
  const { api } = org;
  const found = useModule(module);
  const entity = entityOf(found, screen.entity);
  const field = entity.fields[screen.group_by] as Field;
  const { image } = screen.card;
  const reads = boardReads(api, module, name, screen, entity);
  const { summed } = reads;
  const navigate = useNavigate();
  const toast = useToast();
  const area = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(6);
  const [held, setHeld] = useState<DataRecord | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const startCreate = useStartCreate();
  const create = () => startCreate(module, screen.entity) || setCreating(true);
  const touch = useTouch();
  const moveButton = useRef<HTMLButtonElement | null>(null);
  const [moving, setMoving] = useState<DataRecord | null>(null);

  const cards = useLoad(...reads.cards);
  const totals = useLoad(...reads.totals);
  const refresh = () => {
    cards.reload();
    totals.reload();
  };
  const flow = useActionFlow(module, refresh);

  useEffect(() => {
    const element = area.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setFit(rowsThatFit(entry.contentRect.height - HEAD_PX, CARD_PX, 1)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const moveTo = (record: DataRecord, target: Value): FieldMove => fieldMove(found, screen.entity, screen.group_by, record, target);
  const columns = boardColumns(field, screen.group_by, cards.data?.items ?? [], copy.calendar.without);
  const keyOf = (record: DataRecord) => boardKey(field, record[screen.group_by]);
  // a step as the table shows it: its word on the tint its tone says (STYLE.md, badges)
  const mark = (column: BoardColumn) => (field.type === "choice" ? <ChoiceBadge field={field} value={column.key} /> : column.label);

  const drop = (event: DragEvent, target: Value) => {
    event.preventDefault();
    const record = held;
    setHeld(null);
    setOver(null);
    if (record) void move(record, target);
  };

  const move = async (record: DataRecord, target: Value) => {
    if (!cards.data || keyOf(record) === boardKey(field, target)) return;
    const move = moveTo(record, target);
    if (move.kind === "refused") return toast({ message: move.reason === "not_now" ? copy.board.notNow(move.action) : copy.board.notAllowed, tone: "danger" });
    if (move.kind === "action") return flow.start(move.action, record);
    const before = cards.data;
    const place = (next: DataRecord) => cards.set({ ...before, items: before.items.map((item) => (item.id === record.id ? next : item)) });
    place({ ...record, [screen.group_by]: target });
    try {
      place(await api.update(module, screen.entity, record.id, { [screen.group_by]: target }));
      totals.reload();
    } catch (error) {
      cards.set(before);
      toast({ message: messageOf(error), tone: "danger" });
    }
  };

  const error = cards.error ?? totals.error;
  return (
    <>
      <ModuleBar
        module={module}
        screen={name}
        action={
          entity.can.create && (
            <Button variant="primary" data-create={screen.entity} onClick={create}>
              <Plus className="size-4" aria-hidden />
              {copy.record.create(entity.label.one)}
            </Button>
          )
        }
      />
      {/* in a narrow frame the columns keep room for a card's title and the board scrolls sideways */}
      <div ref={area} className="flex min-h-0 flex-1 overflow-x-auto overflow-y-hidden narrow:snap-x narrow:snap-mandatory">
        {error && !cards.data ? (
          <LoadProblem error={error} onRetry={refresh} />
        ) : !cards.data ? (
          <SkeletonRows rows={5} className="flex-1 px-(--edge)" />
        ) : (
          columns.map((column) => {
            const items = cards.data?.items.filter((record) => keyOf(record) === column.key) ?? [];
            const total = totals.data?.rows.find((row) => boardKey(field, row.group) === column.key);
            const shown = items.length > fit ? items.slice(0, Math.max(1, fit - 1)) : items;
            const rest = Number(total?.count ?? items.length) - shown.length;
            const refused = held !== null && keyOf(held) !== column.key && moveTo(held, column.value).kind === "refused";
            const all = column.value === null ? null : listPath(org, module, screen.entity, { filters: { [screen.group_by]: column.key }, fixed: null });
            return (
              <section
                key={column.key}
                aria-label={column.label}
                onDragOver={(event) => {
                  if (!held) return;
                  // A faded column still takes the drop, so the person reads why it does not go there.
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setOver(column.key);
                }}
                onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node) && setOver(null)}
                onDrop={(event) => drop(event, column.value)}
                className={cn("@container flex min-w-44 flex-1 flex-col border-l narrow:w-[85%] narrow:flex-none narrow:snap-start border-hairline transition-[background-color,opacity] duration-150 first:border-l-0", refused && "opacity-40", over === column.key && !refused && held !== null && keyOf(held) !== column.key && "bg-surface-sunken")}
              >
                {/* The sum has a line of its own: beside the name it has no room once there are five columns. */}
                <div data-live-path={fieldPathOf(screen.entity, screen.group_by)} className="flex shrink-0 flex-col justify-center border-b border-hairline px-5 @max-[240px]:px-4" style={{ height: HEAD_PX }}>
                  <div className="flex items-center gap-2">
                    <h2 className="flex min-w-0 truncate text-body font-semibold text-ink">{mark(column)}</h2>
                    <span className={COUNT}>{Number(total?.count ?? items.length)}</span>
                  </div>
                  {summed && <p className={cn(LINE, "mt-0.5 truncate")}>{stepSum(entity, summed, total?.[`sum_${summed}`] ?? 0)}</p>}
                </div>
                {shown.map((record) => {
                  const to = openedAt(org, module, screen.entity, record);
                  return (
                    // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- the title is the link; dragging is the pointer's way; the keyboard changes the field on the record
                    <div
                      key={record.id}
                      data-browse
                      draggable={!touch && (Boolean(record._can?.update) || Boolean(record._actions?.length))}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", record.id);
                        setHeld(record);
                      }}
                      onDragEnd={() => {
                        setHeld(null);
                        setOver(null);
                      }}
                      onClick={() => to && navigate(to)}
                      className={cn("flex shrink-0 cursor-pointer items-center gap-1 border-b border-hairline px-5 transition-colors duration-100 hover:bg-surface @max-[240px]:px-4 touch:pr-1", held?.id === record.id && "opacity-40")}
                      style={{ height: CARD_PX }}
                    >
                      {image && entity.fields[image] && record[image] ? (
                        <span className="mr-2 shrink-0">
                          <FieldValue field={entity.fields[image]} name={image} record={record} />
                        </span>
                      ) : null}
                      {to ? (
                        <Link to={to} draggable={false} onClick={(event) => event.stopPropagation()} className={CARD_TEXT}>
                          <CardText entity={entity} record={record} card={screen.card} />
                        </Link>
                      ) : (
                        <span className={CARD_TEXT}>
                          <CardText entity={entity} record={record} card={screen.card} />
                        </span>
                      )}
                      {touch && (Boolean(record._can?.update) || Boolean(record._actions?.length)) && (
                        <Button
                          variant="quiet"
                          size="icon"
                          aria-label={copy.board.move(record._title)}
                          aria-haspopup="listbox"
                          onClick={(event) => {
                            event.stopPropagation();
                            moveButton.current = event.currentTarget;
                            setMoving(record);
                          }}
                        >
                          <ArrowRightLeft className="size-4" aria-hidden />
                        </Button>
                      )}
                    </div>
                  );
                })}
                {rest > 0 && all && (
                  <Link to={all} className={cn(TEXT_LINK, "mx-5 mt-3 self-start @max-[240px]:mx-4")}>
                    {copy.board.more(rest)}
                    <ArrowRight className="size-3.5" aria-hidden />
                  </Link>
                )}
              </section>
            );
          })
        )}
      </div>
      {creating && (
        <CreateDialog
          module={module}
          entityName={screen.entity}
          onClose={() => setCreating(false)}
          onCreated={(record) => {
            setCreating(false);
            const to = recordPath(org, module, screen.entity, record.id);
            if (to) navigate(to);
            else refresh();
          }}
        />
      )}
      {moving && (
        <Picker
          anchor={moveButton}
          label={copy.board.move(moving._title)}
          options={columns.filter((column) => column.key !== keyOf(moving)).map((column) => ({ value: column.key, label: column.label, mark: mark(column) }))}
          onPick={(option) => {
            setMoving(null);
            const column = columns.find((each) => each.key === option.value);
            if (column) void move(moving, column.value);
          }}
          onClose={() => setMoving(null)}
        />
      )}
      {flow.dialog}
    </>
  );
}
