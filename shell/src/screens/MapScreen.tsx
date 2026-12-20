import { ArrowRight, MapPin, Plus, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { messageOf, type DataRecord, type Field, type MapScreen as MapSpec } from "../api";
import { copy } from "../copy";
import { FieldValue } from "../fields/FieldValue";
import { isBlank } from "../lib/format";
import { isEditable, toneOf } from "../lib/screens";
import { useLoad } from "../lib/useLoad";
import { entityOf, openedAt, useModule, useOrg } from "../org";
import { CreateDialog } from "../record/CreateDialog";
import { useStartCreate } from "../record/CreatePage";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { LoadProblem } from "../ui/layout";
import { DOTS, Mark, StatusMark } from "../ui/StatusMark";
import { useToast } from "../ui/Toast";
import { ModuleBar } from "./ModuleBar";
import type { ScreenProps } from "./ModuleScreen";
import { mapRead } from "./reads";
import { StreetMap, type Pin } from "./StreetMap";

// a pin without `color_by` has the one blue
const PLAIN_DOT = "bg-brand-strong";

// Where a record is, if both its latitude and longitude hold a place on earth.
export function positionOf(record: DataRecord, lat: string, lng: string): { lat: number; lng: number } | null {
  if (isBlank(record[lat]) || isBlank(record[lng])) return null;
  const [y, x] = [Number(record[lat]), Number(record[lng])];
  return Number.isFinite(y) && Number.isFinite(x) && Math.abs(y) <= 90 && Math.abs(x) <= 180 ? { lat: y, lng: x } : null;
}

// Records with a position as pins on a street map (Germany until there are pins, then fitted to them), in the tones
// of their `color_by` option; a pin opens a small card with its name and `fields`, the card opens the record.
// Records without a position stand beside the map (under it on a phone): who may change one sets it with
// „Auf der Karte setzen“ and a click on its place. No address is looked up anywhere.
export default function MapScreen({ module, name, screen }: ScreenProps<MapSpec>) {
  const org = useOrg();
  const { api } = org;
  const toast = useToast();
  const found = useModule(module);
  const entity = entityOf(found, screen.entity);
  const [chosen, setChosen] = useState<string | null>(null);
  const [placing, setPlacing] = useState<DataRecord | null>(null);
  const [creating, setCreating] = useState(false);
  const startCreate = useStartCreate();
  const create = () => startCreate(module, screen.entity) || setCreating(true);

  const records = useLoad(...mapRead(api, module, screen));

  useEffect(() => {
    if (!placing) return;
    const cancel = (event: KeyboardEvent) => event.key === "Escape" && setPlacing(null);
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [placing]);

  const items = records.data?.items ?? [];
  const colorField = screen.color_by ? entity.fields[screen.color_by] : undefined;
  const toneOfRecord = (record: DataRecord) => (colorField && !isBlank(record[screen.color_by ?? ""]) ? toneOf(colorField, String(record[screen.color_by ?? ""])) : null);
  const placed = items.flatMap((record) => {
    const at = positionOf(record, screen.lat, screen.lng);
    const tone = toneOfRecord(record);
    // a ring has no fill to show on a map: the option where things start is a gray pin
    return at ? [{ record, pin: { id: record.id, ...at, dot: tone === null ? PLAIN_DOT : tone === "open" ? "bg-ink-faint" : DOTS[tone] } satisfies Pin }] : [];
  });
  const unplaced = items.filter((record) => !positionOf(record, screen.lat, screen.lng)).sort((one, other) => one._title.localeCompare(other._title, "de"));
  const mayPlace = (record: DataRecord) => Boolean(record._can?.update) && !record._locked && isEditable(entity.fields[screen.lat]) && isEditable(entity.fields[screen.lng]);
  const card = placed.find(({ record }) => record.id === chosen)?.record ?? null;
  const labelOf = (record: DataRecord) => (screen.label && !isBlank(record[screen.label]) ? String(record[screen.label]) : record._title);

  const place = async (lat: number, lng: number) => {
    const record = placing;
    if (!record) return;
    setPlacing(null);
    try {
      await api.update(module, screen.entity, record.id, { [screen.lat]: lat.toFixed(6), [screen.lng]: lng.toFixed(6) });
      toast({ message: copy.map.placed(record._title) });
      setChosen(record.id);
      records.reload();
    } catch (error) {
      toast({ message: messageOf(error), tone: "danger" });
    }
  };

  const total = records.data?.total ?? 0;
  return (
    <>
      <ModuleBar
        module={module}
        screen={name}
        onChanged={records.reload}
        action={
          entity.can.create && (
            <Button variant="primary" data-create={screen.entity} onClick={create}>
              <Plus className="size-4" aria-hidden />
              {copy.record.create(entity.label.one)}
            </Button>
          )
        }
      />
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-hairline px-6 py-2 text-small narrow:px-4" aria-live="polite">
        {colorField?.options?.map((option) => (
          <Mark key={option.value} tone={toneOf(colorField, option.value)} className="text-ink-body">
            {option.label}
          </Mark>
        ))}
        {records.data && <span className="ml-auto text-ink-muted">{items.length < total ? copy.map.loadedOf(items.length, total) : copy.map.shown(placed.length)}</span>}
      </div>
      {records.error ? (
        <LoadProblem error={records.error} onRetry={records.reload} />
      ) : (
        <div className="flex min-h-0 flex-1 narrow:flex-col">
          <div className="relative min-h-0 min-w-0 flex-1 narrow:min-h-64">
            <StreetMap pins={placed.map(({ pin }) => pin)} chosen={chosen} placing={placing !== null} label={copy.map.region(screen.title)} onPick={setChosen} onPlace={(lat, lng) => void place(lat, lng)} />
            {placing && (
              <div role="status" className="absolute inset-x-3 top-3 z-10 mx-auto flex w-fit max-w-full items-center gap-3 rounded-control bg-ink py-1.5 pr-1.5 pl-3 text-small text-white shadow-floating narrow:inset-x-2 narrow:top-2">
                <MapPin className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0">{copy.map.placing(placing._title)}</span>
                <Button variant="ghost" size="sm" onClick={() => setPlacing(null)} className="shrink-0 text-white hover:bg-white/10 hover:text-white">
                  {copy.record.cancel}
                </Button>
              </div>
            )}
            {card && !placing && <PinCard screen={screen} fields={entity.fields} record={card} label={labelOf(card)} to={openedAt(org, module, screen.entity, card)} onClose={() => setChosen(null)} />}
            <p className="pointer-events-none absolute right-0 bottom-0 z-10 rounded-tl-inner bg-surface-raised/85 px-1.5 py-0.5 text-[11px] text-ink-muted">{copy.map.credit}</p>
          </div>
          {unplaced.length > 0 && (
            <aside aria-label={copy.map.unplaced} className="flex w-80 shrink-0 flex-col border-l border-hairline narrow:max-h-[42%] narrow:w-auto narrow:border-t narrow:border-l-0">
              <h3 className="flex h-10 shrink-0 items-center gap-2 px-4 text-small font-semibold text-ink">
                {copy.map.unplaced}
                <span className="font-normal text-ink-muted tabular-nums">{unplaced.length}</span>
              </h3>
              <ul data-scrolls className="min-h-0 flex-1 overflow-y-auto border-t border-hairline">
                {unplaced.map((record) => {
                  const to = openedAt(org, module, screen.entity, record);
                  const tone = toneOfRecord(record);
                  return (
                    <li key={record.id} className={cn("flex min-h-14 items-center gap-2 border-b border-hairline py-1 pr-2 pl-4", placing?.id === record.id && "bg-note")}>
                      {to ? (
                        <Link to={to} className="flex min-h-12 min-w-0 flex-1 flex-col justify-center rounded-sm">
                          <UnplacedName label={labelOf(record)} mark={tone && colorField ? <StatusMark field={colorField} value={String(record[screen.color_by ?? ""])} className="text-small text-ink-muted" /> : null} />
                        </Link>
                      ) : (
                        <span className="flex min-w-0 flex-1 flex-col">
                          <UnplacedName label={labelOf(record)} mark={tone && colorField ? <StatusMark field={colorField} value={String(record[screen.color_by ?? ""])} className="text-small text-ink-muted" /> : null} />
                        </span>
                      )}
                      {mayPlace(record) && (
                        <Button size="sm" variant="ghost" aria-label={copy.map.placeTitle(record._title)} aria-pressed={placing?.id === record.id} onClick={() => setPlacing(placing?.id === record.id ? null : record)} className="shrink-0 text-ink-body">
                          <MapPin className="size-4" aria-hidden />
                          {copy.map.place}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </aside>
          )}
        </div>
      )}
      {creating && (
        <CreateDialog
          module={module}
          entityName={screen.entity}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            records.reload();
          }}
        />
      )}
    </>
  );
}

function UnplacedName({ label, mark }: { label: string; mark: ReactNode }) {
  return (
    <>
      <span className="truncate font-medium text-ink">{label}</span>
      {mark}
    </>
  );
}

// A pin's card: its name with its option, up to three of its fields, and the way into the record.
function PinCard({ screen, fields, record, label, to, onClose }: { screen: MapSpec; fields: Record<string, Field>; record: DataRecord; label: string; to: string | null; onClose: () => void }) {
  const colorField = screen.color_by ? fields[screen.color_by] : undefined;
  const shown = screen.fields.filter((name) => fields[name] && !isBlank(record[name]));
  return (
    <section aria-label={label} className="absolute top-3 left-3 z-10 flex w-80 flex-col gap-2 rounded-card bg-surface-raised p-4 shadow-floating narrow:top-auto narrow:right-2 narrow:bottom-7 narrow:left-2 narrow:w-auto narrow:gap-1 narrow:py-2.5">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{label}</h3>
          {colorField && !isBlank(record[screen.color_by ?? ""]) && <StatusMark field={colorField} value={String(record[screen.color_by ?? ""])} className="text-small text-ink-body" />}
        </div>
        <Button variant="ghost" size="smallIcon" aria-label={copy.record.close} onClick={onClose} className="-mt-1 -mr-2 text-ink-muted">
          <X className="size-4" aria-hidden />
        </Button>
      </div>
      {shown.length > 0 && (
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-small">
          {shown.map((name) => (
            <div key={name} className="contents">
              <dt className="text-ink-muted">{fields[name]?.label || name}</dt>
              <dd className="truncate text-ink">
                <FieldValue field={fields[name] as Field} name={name} record={record} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {to && (
        <Link to={to} className="mt-1 inline-flex min-h-9 items-center gap-1.5 self-start text-small font-medium text-brand-strong touch:mt-0 touch:min-h-11">
          {copy.map.open}
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      )}
    </section>
  );
}
