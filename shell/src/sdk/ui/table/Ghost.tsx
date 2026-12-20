import { useEffect, useRef, useState, type CSSProperties } from "react";
import { cn } from "../../../ui/cn";
import { CELL, FILLER, FOOT_CELL, FOOT_ROW, GHOST_BOX, GUTTER, HEADER_CELL, HEADER_ROW, RIGHT, ROW } from "./look";
import type { TableColumn } from "./types";
import { isRightAligned, typeOf } from "./values";

// The table before its data: the real header, rows and footer at their real sizes, every word and value a grey box,
// breathing together (tokens.css `.ui-ghost`). Widths vary a little from row to row so it reads as a table, the same
// on every draw. On its way out it fades over the real table at the same size.

type Shape = { column: TableColumn; width: number };

const spread = (row: number, column: number) => ((row * 7919 + column * 104729) % 97) / 97;
// the fade's length, and how long to wait for its end where no transition runs (reduced motion, tests)
const FADE_MS = 220;

export function GhostGrid({ shapes, gutter, rows, fading, onFaded }: { shapes: Shape[]; gutter: number; rows: number; fading?: boolean; onFaded?: () => void }) {
  const [gone, setGone] = useState(false);
  const faded = useRef(onFaded);
  useEffect(() => {
    faded.current = onFaded;
  });
  useEffect(() => {
    if (!fading) return;
    const frame = requestAnimationFrame(() => setGone(true));
    const timer = window.setTimeout(() => faded.current?.(), FADE_MS + 40);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [fading]);
  const cell = (extra?: string) => cn(CELL, "static", extra);
  return (
    <div data-table-ghost={fading ? "out" : ""} className={cn("pointer-events-none absolute inset-0 z-[5] flex flex-col overflow-hidden bg-(--ui-card)", fading && "transition-opacity duration-[220ms] ease-out motion-reduce:duration-0", gone && "opacity-0")} aria-hidden>
      <div className={cn(ROW, HEADER_ROW, "static")}>
        <div className={cell(cn(GUTTER, "static"))} style={{ width: gutter }} />
        {shapes.map(({ column, width }) => (
          <div key={column.key} className={cell(HEADER_CELL)} style={{ width }}>
            <span className={GHOST_BOX} style={{ width: 14, height: 14, marginRight: 6 }} />
            <span className={GHOST_BOX} style={{ width: Math.min(width - 56, 12 + column.label.length * 5) }} />
          </div>
        ))}
        <div className={cell(FILLER)} />
      </div>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className={cn(ROW, "static")}>
          <div className={cell(cn(GUTTER, "static"))} style={{ width: gutter }} />
          {shapes.map(({ column, width }, index) => (
            <div key={column.key} className={cell(cn(isRightAligned(column) && RIGHT, index === 0 && "pl-0"))} style={{ width }}>
              <GhostValue column={column} width={width} first={index === 0} share={spread(row, index)} />
            </div>
          ))}
          <div className={cell(FILLER)} />
        </div>
      ))}
      <div className="flex-1" />
      <div className={cn(ROW, FOOT_ROW, "absolute inset-x-0 bottom-0")}>
        <div className={cell(cn(GUTTER, FOOT_CELL, "static border-t-(--ui-line-soft)"))} style={{ width: gutter }} />
        {shapes.map(({ column, width }, index) => (
          <div key={column.key} className={cell(cn(FOOT_CELL, isRightAligned(column) && RIGHT))} style={{ width }}>
            {index === 0 && <span className={GHOST_BOX} style={{ width: Math.min(width - 24, 92) }} />}
          </div>
        ))}
        <div className={cell(cn(FOOT_CELL, FILLER))} />
      </div>
    </div>
  );
}

function GhostValue({ column, width, first, share }: { column: TableColumn; width: number; first: boolean; share: number }) {
  const room = width - 32;
  const bar = (part: number, extra?: CSSProperties) => <span className={GHOST_BOX} style={{ width: Math.max(16, Math.round(room * part)), ...extra }} />;
  if (first) return bar(0.4 + share * 0.35);
  switch (typeOf(column)) {
    case "status":
      return bar(0.45 + share * 0.25, { height: 24, borderRadius: 6 });
    case "labels":
      return bar(0.3 + share * 0.3, { height: 24, borderRadius: 6 });
    case "link":
      return bar(0.55 + share * 0.3, { height: 26, borderRadius: 6 });
    case "person":
      return (
        <>
          <span className={GHOST_BOX} style={{ width: 20, height: 20, borderRadius: 10, marginRight: 6 }} />
          {bar(0.35 + share * 0.25)}
        </>
      );
    case "check":
      return <span className={GHOST_BOX} style={{ width: 16, height: 16, borderRadius: 4 }} />;
    default:
      return bar(isRightAligned(column) ? 0.45 + share * 0.3 : 0.4 + share * 0.4);
  }
}
