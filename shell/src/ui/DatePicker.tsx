import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState, type RefObject } from "react";
import { copy } from "../copy";
import { Button } from "./Button";
import { cn } from "./cn";
import { Popover } from "./Popover";

const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const two = (number: number) => String(number).padStart(2, "0");
const iso = (day: Date) => `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;

// The days of a month in weeks from Monday, the days of the months around it filling the first and last week.
function weeksOf(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, index) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + index));
}

// A month to pick from: `from` and `to` marked (one day, or the ends of a span with the days between tinted),
// today outlined.
function Month({ from, to, onPick, onHover }: { from: string | null; to: string | null; onPick: (day: string) => void; onHover?: (day: string | null) => void }) {
  const start = from ? new Date(`${from}T00:00:00`) : new Date();
  const [shown, setShown] = useState({ year: start.getFullYear(), month: start.getMonth() });
  const today = iso(new Date());
  const move = (step: number) => setShown(({ year, month }) => ({ year: year + Math.floor((month + step) / 12), month: (((month + step) % 12) + 12) % 12 }));
  return (
    <>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" aria-label={copy.picker.monthBefore} onClick={() => move(-1)} className="grid size-8 place-items-center rounded-control text-ink-muted hover:bg-surface-tint hover:text-ink">
          <ChevronLeft className="size-4" aria-hidden />
        </button>
        <span className="text-body font-medium text-ink">
          {MONTHS[shown.month]} {shown.year}
        </span>
        <button type="button" aria-label={copy.picker.monthAfter} onClick={() => move(1)} className="grid size-8 place-items-center rounded-control text-ink-muted hover:bg-surface-tint hover:text-ink">
          <ChevronRight className="size-4" aria-hidden />
        </button>
      </div>
      {/* the days between follow the pointer until it leaves the month */}
      <div onMouseLeave={() => onHover?.(null)}>
        <div className="grid grid-cols-7 gap-0.5 text-center" role="grid">
          {WEEKDAYS.map((weekday) => (
            <span key={weekday} className="py-1 text-meta text-ink-muted">
              {weekday}
            </span>
          ))}
          {weeksOf(shown.year, shown.month).map((day) => {
            const value = iso(day);
            const end = value === from || value === to;
            const between = Boolean(from && to && value > from && value < to);
            return (
              <button
                key={value}
                type="button"
                aria-label={`${day.getDate()}. ${MONTHS[day.getMonth()]} ${day.getFullYear()}`}
                aria-pressed={end}
                onClick={() => onPick(value)}
                onMouseEnter={() => onHover?.(value)}
                className={cn(
                  "h-8 rounded-control text-small transition-colors duration-100 hover:bg-surface-tint",
                  day.getMonth() !== shown.month ? "text-ink-faint" : "text-ink",
                  value === today && "ring-1 ring-line-strong",
                  between && "bg-surface-tint",
                  end && "bg-ink text-white hover:bg-ink-hover",
                )}
              >
                {day.getDate()}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

// A month to pick a day from, under the field it fills: the chosen day marked, today outlined.
export function DatePicker({ anchor, selected, onPick, onClose }: { anchor: RefObject<HTMLElement | null>; selected: string | null; onPick: (day: string) => void; onClose: () => void }) {
  return (
    <Popover anchor={anchor} onClose={onClose} width={272} label={copy.picker.day} className="p-3">
      <Month from={selected} to={null} onPick={onPick} />
    </Popover>
  );
}

// A span of days in two clicks: the first day, then the last (an earlier one turns them round, the same one is one
// day). While the last is pointed at, the days between are tinted.
export function SpanPicker({ anchor, from, to, onPick, onClose }: { anchor: RefObject<HTMLElement | null>; from: string | null; to: string | null; onPick: (from: string | null, to: string | null) => void; onClose: () => void }) {
  const [first, setFirst] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const shown = first ? [first, pointed ?? first].sort() : [from, to];
  const pick = (day: string) => {
    if (!first) return setFirst(day);
    const [earlier, later] = [first, day].sort();
    onPick(earlier ?? day, later ?? day);
  };
  return (
    <Popover anchor={anchor} onClose={onClose} width={288} label={copy.picker.span} className="p-3">
      <p className="mb-2 text-small text-ink-muted">{first ? copy.picker.spanLast : copy.picker.spanFirst}</p>
      <Month from={shown[0] ?? null} to={shown[1] ?? null} onPick={pick} onHover={setPointed} />
      {(from || to) && (
        <div className="mt-2 flex justify-end border-t border-hairline pt-2">
          <Button size="sm" variant="ghost" onClick={() => onPick(null, null)}>
            {copy.picker.spanClear}
          </Button>
        </div>
      )}
    </Popover>
  );
}
