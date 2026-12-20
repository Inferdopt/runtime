import { useEffect, useRef, useState } from "react";
import type { DataRecord, Entity, Field, FieldType } from "../api";
import { FieldValue } from "../fields/FieldValue";
import type { Measured } from "../lib/fit";
import { NUMERIC } from "../lib/format";
import { cn } from "../ui/cn";
import { RecordMark } from "../ui/StatusMark";
import { useInPage } from "../sdk/host";
import { FieldIcon } from "../sdk/ui/table/icons";

// Free text and references shorten with an ellipsis when room runs out; numbers, dates and choices never do.
export const SHARING = new Set<FieldType>(["text", "longtext", "email", "phone", "url", "ref", "file"]);

export type Room = { width: number; height: number; natural: number[][] };
export type Probed = { key: string; entity: Entity; columns: string[]; items: DataRecord[] };

function sameRoom(one: Room | null, other: Room): boolean {
  return one !== null && one.width === other.width && one.height === other.height && JSON.stringify(one.natural) === JSON.stringify(other.natural);
}

// What each column of each table needs, read from a copy of the tables that is laid out but not shown (`Probe`),
// and the room the tables have. Both change with the window, the data and the font.
export function useRoom(drawn: boolean) {
  const area = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Room | null>(null);
  useEffect(() => {
    const [shown, laidOut] = [area.current, probe.current];
    if (!shown || !laidOut) return;
    const observer = new ResizeObserver(() => {
      const { width, height } = shown.getBoundingClientRect();
      const next = { width, height, natural: [...laidOut.querySelectorAll("table")].map((table) => [...table.querySelectorAll("th")].map((cell) => Math.ceil(cell.getBoundingClientRect().width))) };
      setRoom((last) => (sameRoom(last, next) ? last : next));
    });
    observer.observe(shown);
    observer.observe(laidOut);
    return () => observer.disconnect();
  }, [drawn]);
  return { area, probe, room };
}

// The columns of one probed table as `fitColumns` weighs them: amounts, choices (a record's status, in a word) and
// what names the record stay, texts may run out. `heading` is what a column's heading has beyond its label (a list's sort arrow), which the probe does
// not draw.
export function measured(entity: Entity, columns: string[], natural: number[] | undefined, heading = 0): Measured[] {
  return columns.map((column, index) => ({
    name: column,
    width: (natural?.[index] ?? 0) + heading,
    keep: NUMERIC.has(entity.fields[column]?.type as FieldType) || entity.fields[column]?.type === "choice" || Boolean(entity.titled_by?.includes(column)),
    grows: SHARING.has(entity.fields[column]?.type as FieldType),
  }));
}

export function Probe({ tables, probe }: { tables: Probed[]; probe: React.RefObject<HTMLDivElement | null> }) {
  // on a page the tables draw their headings with an icon and their values as the catalog's table (ListScreen.tsx)
  const rich = useInPage();
  return (
    <div ref={probe} aria-hidden className="pointer-events-none invisible absolute top-0 left-0 h-0 w-max overflow-hidden">
      {tables.map(({ key, entity, columns, items }) => (
        <table key={key} className="border-collapse text-body whitespace-nowrap">
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column} className="p-0 text-meta font-medium">
                  {rich ? (
                    <span className="inline-flex items-center gap-1.5">
                      <FieldIcon type={entity.fields[column]?.type ?? "text"} />
                      {entity.fields[column]?.label || column}
                    </span>
                  ) : (
                    entity.fields[column]?.label || column
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((record) => (
              <tr key={record.id}>
                {columns.map((column, index) => (
                  <td key={column} className={cn("p-0", index === 0 && "font-medium")}>
                    {/* the first column holds the record's mark beside its value, as the list draws it */}
                    <span className="inline-flex items-center gap-2">
                      <FieldValue field={entity.fields[column] as Field} name={column} record={record} rich={rich && (index > 0 || entity.fields[column]?.type === "person")} />
                      {index === 0 && <RecordMark record={record} />}
                    </span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}
