import { useEffect, useState, type RefObject } from "react";
import { Link } from "react-router";
import type { Card, DataRecord, Entity, Field } from "../api";
import { FieldValue } from "../fields/FieldValue";
import { Thumbnail } from "../files/Viewer";
import { fieldPathOf, useLiveEntity } from "../lib/livePaths";
import { useOrg } from "../org";
import { initialsOf } from "../ui/Avatar";
import { cn } from "../ui/cn";
import { RecordMark } from "../ui/StatusMark";

const GAP_PX = 16;
const PAD_PX = 24;
const CARD_MIN_PX = 208;
// a card's words under its picture, which is two fifths as high as the card is wide
const WORDS_PX = 76;
const PICTURE_SHARE = 0.4;
const MOST_CARDS = 48;

// How many cards fill the list's area without scrolling: as many columns as their least width allows, as many rows
// as their height.
export function useCardsThatFit(area: RefObject<HTMLDivElement | null>, pictured: boolean, on: boolean): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    const element = area.current;
    if (!element || !on) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      const inner = width - 2 * PAD_PX;
      const columns = Math.max(1, Math.floor((inner + GAP_PX) / (CARD_MIN_PX + GAP_PX)));
      const cardWidth = (inner - (columns - 1) * GAP_PX) / columns;
      const card = WORDS_PX + (pictured ? cardWidth * PICTURE_SHARE : 0);
      const rows = Math.max(1, Math.floor((height - 2 * PAD_PX + GAP_PX) / (card + GAP_PX)));
      setCount(Math.min(MOST_CARDS, columns * rows));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [area, pictured, on]);
  return count;
}

// The picture of a card: its photo, else its initials on the light blue, so a gallery without photos still reads at a
// glance.
function Picture({ card, record }: { card: Card; record: DataRecord }) {
  const { api } = useOrg();
  const liveEntity = useLiveEntity();
  const photo = card.image ? record[card.image] : null;
  const file = typeof photo === "string" && photo ? { id: photo, name: record._title } : null;
  return (
    <span data-live-path={card.image ? fieldPathOf(liveEntity, card.image) : undefined} className="block aspect-[5/2] w-full overflow-hidden bg-gradient-to-br from-viz-seq-100 to-viz-track">
      {file ? (
        <Thumbnail api={api} file={file} className="size-full rounded-none" />
      ) : (
        <span aria-hidden className="flex size-full items-center justify-center text-[22px] font-semibold tracking-wide text-viz-seq-500">
          {initialsOf(record._title)}
        </span>
      )}
    </span>
  );
}

// The records as cards in a grid (a gallery): the photo or the initials on top when the card names a photo, under it
// the title with its figure beside it and the subtitle; the whole card opens the record.
export function Gallery({ entity, card, items, onOpen }: { entity: Entity; card: Card; items: DataRecord[]; onOpen: (record: DataRecord) => string | null }) {
  const liveEntity = useLiveEntity();
  const field = (name: string | null | undefined): Field | undefined => (name ? entity.fields[name] : undefined);
  return (
    <ul className="grid gap-4 p-6 narrow:p-4" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_MIN_PX}px, 1fr))` }}>
      {items.map((record) => {
        const to = onOpen(record);
        const body = (
          <>
            {card.image && <Picture card={card} record={record} />}
            <span className="flex min-w-0 flex-col gap-1 p-4">
              <span className="flex items-baseline justify-between gap-3">
                <span data-live-path={fieldPathOf(liveEntity, card.title)} className="min-w-0 truncate font-medium text-ink">
                  {field(card.title) ? <FieldValue field={field(card.title) as Field} name={card.title} record={record} /> : record._title}
                </span>
                {field(card.value) && card.value && (
                  <span data-live-path={fieldPathOf(liveEntity, card.value)} className="shrink-0 font-medium text-ink">
                    <FieldValue field={field(card.value) as Field} name={card.value} record={record} />
                  </span>
                )}
              </span>
              {((field(card.subtitle) && card.subtitle) || record._mark) && (
                <span className="flex items-center justify-between gap-3">
                  {field(card.subtitle) && card.subtitle && (
                    <span data-live-path={fieldPathOf(liveEntity, card.subtitle)} className="min-w-0 truncate text-small text-ink-muted">
                      <FieldValue field={field(card.subtitle) as Field} name={card.subtitle} record={record} />
                    </span>
                  )}
                  <RecordMark record={record} />
                </span>
              )}
            </span>
          </>
        );
        const look = "flex h-full flex-col overflow-hidden rounded-lg bg-surface-raised shadow-raised transition-shadow duration-150";
        return (
          <li key={record.id} className="min-w-0">
            {to ? (
              <Link to={to} className={cn(look, "hover:shadow-floating focus-visible:outline-2 focus-visible:outline-brand-strong")}>
                {body}
              </Link>
            ) : (
              <span className={look}>{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
