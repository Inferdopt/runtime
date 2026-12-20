import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { localDay } from "../../../lib/format";
import { textWidth } from "../../../lib/measure";
import { cn } from "../../../ui/cn";
import { useNarrow } from "../../../ui/width";
import { Card } from "../Card";
import { More } from "../More";
import { EmptyPicture, PICTURE, useBox } from "../plot/plot";
import { nameOf } from "../ranked";
import { fitToSpace } from "../space";
import { STRONG, type Row } from "../style";
import { anchorOf, Tip, type Anchor } from "../table/Popover";

export type GanttChartProps = {
  // one to four words („Bauphasen“)
  title: string;
  // the rows, one bar each; while they are not there yet (`undefined`) the chart is a ghost
  rows: Row[] | undefined;
  // the key of the day a row begins („2026-12-01“). Default: `start`
  start?: string;
  // the key of the day it ends, that day counted; a row without it lasts one day. Default: `end`
  end?: string;
  // the key that names a bar. Default: `_title` (a record's title from `useList`)
  label?: string;
  // the key whose rows share a line, their bars one after the other and named inside where they fit („monteur“: a
  // line per Monteur). Default: found where names repeat, whole or before „: “ („Anna Keller: Inventur 1“); `false` a
  // line per row
  lane?: string | false;
  // the key the rows belong to („baustelle“, „typ“). Where each row would have a line of its own, a line per value
  // with its rows as named bars (a Baustelle and its phases); where lines are shared, the value names the bars of the
  // rarer values (a „Sonderurlaub“ among Erholungsurlaub). Default: none
  group?: string;
  // moves a row by whole days when its bar is dragged (or nudged with the arrow keys): the row and its new first and
  // last day. Without it the bars stay where they are
  onMove?: (row: Row, start: string, end: string) => void;
  // how relevant a row is where not all fit (higher first). Default: what runs today, then what begins next, then
  // what ended last
  focus?: (row: Row) => number;
  // opens all rows where not all fit („+N weitere“). Default: a sheet over the whole screen with all of them
  onShowAll?: () => void;
  // what the (i) explains: what the bars are, how to move one; what the colours say is added
  info?: string;
  // its shape only, grey and breathing, before there is data
  ghost?: boolean;
};

// a row as a bar: `line` names the line it stands in, `name` what stands in the bar (empty where the line says it),
// `note` its group where lines are shared
type Entry = { key: string; row: Row; line: string; name: string; note: string; start: number; end: number };
// a line of bars; bars that overlap stand on tracks one under the other
type Bar = Entry & { track: number };
type Line = { key: string; label: string; bars: Bar[]; tracks: number };
// the window of days the plan shows: from a Monday, whole weeks
type Scale = { first: number; days: number; span: number; x: (time: number) => number };
type Size = "wide" | "narrow";

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
// the window: four to eight weeks around today, as far as the rows reach; at most a third of it before today, at most
// three weeks back, at least three days
const LEAST_DAYS = 28;
const MOST_DAYS = 56;
const PAST_MOST = 21;
const PAST_LEAST = 3;
// what ended this long before today is no reason to show the past
const RECENT_DAYS = 28;
// a day is at least this wide; where the card is narrower the plan scrolls sideways inside it (a phone)
const DAY_LEAST = { wide: 12, narrow: 16 } satisfies Record<Size, number>;
// from this width a day writes its number
const DAY_NUMBERS_PX = 18;
// a week's date stands where the week is this wide, else every other week's
const WEEK_WORDS_PX = 52;
// the header: the weeks' dates, and under them the days' numbers where they fit
const HEAD_ROW_PX = 20;
// a line (a Monteur, a Baustelle) and its bar; what overlaps in a line stands under it, 2 px apart, and the line grows
const ROW_PX = { wide: 30, narrow: 32 } satisfies Record<Size, number>;
const BAR_PX = { wide: 20, narrow: 22 } satisfies Record<Size, number>;
const TRACK_GAP = 2;
// „+N weitere“ under the lines
const MORE_PX = 24;
// the picture's least height (plot.tsx PICTURE); with more lines it grows by at most this much before „+N weitere“
const BASIS_PX = 168;
const GROW_MOST = { wide: 300, narrow: 240 } satisfies Record<Size, number>;
// the name column: as wide as the longest name, at most 10rem and a quarter of the card (5.5rem on a phone)
const LABEL_MOST = { wide: 160, narrow: 88 } satisfies Record<Size, number>;
const LABEL_SHARE = 0.24;
const LABEL_PAD = 16;
const LABEL_TEXT_PX = 13;
// a bar's name (12 px, 500): whole in the bar with 6 px on each side, else whole 4 px beside it where its track is
// free; never cut
const NAME_PX = 12;
const NAME_PAD = 6;
const BESIDE_GAP = 4;
// names repeat where at most this share of the rows has a name of its own; then a name's rows share a line
const REPEATS = 0.6;
// „Anna Keller: Inventur 1“, „Neubau – Rohbau“: the line's name, then the bar's
const TWO_NAMES = /^(.+?)(?::| –| ·| \|) (.+)$/;
// what the colours say, behind the (i)
const SAID = "Kräftig: läuft heute. Hell: geplant. Grau: vorbei. Die Linie ist heute, graue Spalten sind Wochenenden.";
// a bar by when it is: done grey, running strong, still to come pale
const STATES = {
  past: "bg-(--ui-ground) text-(--ui-muted) shadow-[inset_0_0_0_1px_var(--ui-line)]",
  now: "bg-(--ui-ramp-4) text-white",
  next: "bg-(--ui-ramp-1) text-(--ui-ramp-5) shadow-[inset_0_0_0_1px_var(--ui-ramp-2)]",
} as const;
const dayWords = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", timeZone: "UTC" });
const timeOf = (day: unknown) => Date.parse(`${String(day ?? "").slice(0, 10)}T00:00:00Z`);
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const mondayOf = (time: number) => time - ((new Date(time).getUTCDay() + 6) % WEEK_DAYS) * DAY_MS;
const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));
// a ghost's bars, from and to as shares of the window
const GHOST = [
  [0.04, 0.3],
  [0.22, 0.52],
  [0.4, 0.7],
  [0.58, 0.94],
  [0.08, 0.36],
  [0.32, 0.62],
];

// Things with a first and a last day as a plan like a resource calendar (first ported from feat/app-ui-kit,
// components/core/gantt/Gantt.tsx): a line per Monteur, Baustelle or row, 30 px each, over a window of four to eight
// weeks around today with its weeks, days and grey weekends, today a thin ink line. A bar is grey when it is over,
// strong while it runs today, pale while it is still to come, and carries its name inside where it fits, else beside
// it, else at the pointer or a tap. The lines fill the card's height before the rest goes behind „+N weitere“, the
// most relevant first. A day keeps 12 px (16 on a phone): a narrower card scrolls sideways, today in view. With
// `onMove` a bar can be dragged by whole days.
export function GanttChart({ title, rows, start = "start", end = "end", label = "_title", lane, group, onMove, focus, onShowAll, info, ghost: asked = false }: GanttChartProps) {
  const ghost = asked || !rows;
  const narrow = useNarrow();
  const size: Size = narrow ? "narrow" : "wide";
  const [pointed, setPointed] = useState<string | null>(null);
  // a bar whose name stands nowhere tells it at the pointer or a tap
  const [tip, setTip] = useState<{ key: string; name: string; anchor: Anchor } | null>(null);
  useEffect(() => {
    if (!tip) return;
    const hide = (event: Event) => (event.target as Element | null)?.closest?.("[data-bar]")?.getAttribute("data-bar") !== tip.key && setTip(null);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("pointerdown", hide, true);
    return () => {
      document.removeEventListener("scroll", hide, true);
      document.removeEventListener("pointerdown", hide, true);
    };
  }, [tip]);
  const [drag, setDrag] = useState<{ key: string; from: number; by: number; dayPx: number } | null>(null);
  const { box: pictureBox, width: pictureWidth, height: pictureHeight } = useBox<HTMLDivElement>();
  const entries = entriesOf(ghost ? [] : (rows ?? []), { start, end, label, lane, group });
  if (!ghost && !entries.length)
    return (
      <Card title={title} statement="" info={info}>
        <EmptyPicture />
      </Card>
    );
  const today = timeOf(localDay(new Date()));
  const lines = linesOf(entries);
  const labelPx = labelWidth(lines, pictureWidth, size, ghost);
  const axisPx = Math.max(0, pictureWidth - labelPx);
  const scale = windowOf(entries, today, axisPx, size);
  const headPx = headOf(scale, axisPx, size);
  const rowPx = ROW_PX[size];
  const heightOf = (line: Line) => rowPx + (line.tracks - 1) * (BAR_PX[size] + TRACK_GAP);
  const relevance = (line: Line) => Math.max(...line.bars.map((one) => (focus ? focus(one.row) : relevanceOf(one, today))));
  const inWindow = lines.filter((line) => line.bars.some((one) => one.end + DAY_MS > scale.first && one.start < scale.first + scale.span));
  // the lines fill the card: first as many as its most height holds, then as many as stand in the height it took
  const tallest = BASIS_PX + GROW_MOST[size];
  const first = fitted(inWindow, tallest - headPx, heightOf, relevance);
  const needed = headPx + heightTogether(first.shown, heightOf) + (first.hidden + lines.length - inWindow.length ? MORE_PX : 0);
  const grow = ghost ? 0 : clamp(needed - BASIS_PX, 0, GROW_MOST[size]);
  const fit = fitted(inWindow, Math.max(pictureHeight, BASIS_PX + grow) - headPx, heightOf, relevance);
  const hidden = fit.hidden + lines.length - inWindow.length;
  const lasting = (one: Entry) => Math.round((one.end - one.start) / DAY_MS) + 1;
  const said = (one: Entry) => `${one.name ? `${one.line}, ${one.name}` : one.line}${one.note ? ` (${one.note})` : ""}: ${dayWords.format(one.start)} – ${dayWords.format(one.end)} · ${lasting(one)} ${lasting(one) === 1 ? "Tag" : "Tage"}`;
  const running = entries.filter((one) => one.start <= today && one.end >= today).length;
  const aimed = entries.find((one) => one.key === pointed);
  const statement = aimed ? (
    said(aimed)
  ) : (
    <>
      Heute laufen <span className={STRONG}>{running}</span> {`von ${entries.length}`}
    </>
  );
  const common = commonNote(entries);
  const move = (one: Entry, days: number) => days !== 0 && onMove?.(one.row, dayOf(one.start + days * DAY_MS), dayOf(one.end + days * DAY_MS));
  const hand: Hand = {
    today,
    size,
    ghost,
    title,
    pointed,
    movable: Boolean(onMove),
    shiftOf: (one) => (drag?.key === one.key ? drag.by : 0),
    nameOf: (one) => one.name || (one.note !== common ? one.note : ""),
    said,
    point: setPointed,
    tell: (one, name, event) => setTip({ key: one.key, name, anchor: anchorOf(event.currentTarget) }),
    untell: () => setTip(null),
    grab: (one, dayPx, event) => {
      if (!onMove || !dayPx) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDrag({ key: one.key, from: event.clientX, by: 0, dayPx });
    },
    drag: (one, event) => drag?.key === one.key && setDrag({ ...drag, by: event.clientX - drag.from }),
    release: (one) => {
      if (drag?.key === one.key) move(one, Math.round(drag.by / drag.dayPx));
      setDrag(null);
    },
    cancel: () => setDrag(null),
    nudge: (one, event: KeyboardEvent) => {
      const days = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!days) return;
      event.preventDefault();
      move(one, days);
    },
  };
  return (
    <Card title={title} statement={statement} info={info ? `${info} ${SAID}` : SAID} ghost={ghost}>
      <div ref={pictureBox} className={PICTURE} style={grow ? { minHeight: BASIS_PX + grow } : undefined} onPointerLeave={() => setPointed(null)}>
        <Plan lines={fit.shown} scale={scale} labelPx={labelPx} axisPx={axisPx} heightOf={heightOf} hand={hand} />
        <More hidden={hidden} title={title} onShowAll={onShowAll} all={() => <AllPlan lines={lines} entries={entries} heightOf={heightOf} hand={hand} />} />
      </div>
      {tip && <Tip anchor={tip.anchor}>{tip.name}</Tip>}
    </Card>
  );
}

// what a plan needs of the chart around it: what is pointed at, dragged and told, and how a bar is named and said
type Hand = {
  today: number;
  size: Size;
  ghost: boolean;
  title: string;
  pointed: string | null;
  movable: boolean;
  shiftOf: (one: Bar) => number;
  nameOf: (one: Bar) => string;
  said: (one: Entry) => string;
  point: (key: string | null) => void;
  tell: (one: Bar, name: string, event: PointerEvent<HTMLElement>) => void;
  untell: () => void;
  grab: (one: Bar, dayPx: number, event: PointerEvent<HTMLElement>) => void;
  drag: (one: Bar, event: PointerEvent<HTMLElement>) => void;
  release: (one: Bar) => void;
  cancel: () => void;
  nudge: (one: Bar, event: KeyboardEvent) => void;
};

// All lines over all their days, in the sheet „+N weitere“ opens: the same plan, scrolling sideways.
function AllPlan({ lines, entries, heightOf, hand }: { lines: Line[]; entries: Entry[]; heightOf: (line: Line) => number; hand: Hand }) {
  const { box, width } = useBox<HTMLDivElement>();
  const labelPx = labelWidth(lines, width, hand.size, false);
  const axisPx = Math.max(0, width - labelPx);
  const first = mondayOf(Math.min(hand.today, ...entries.map((one) => one.start)));
  const last = Math.max(hand.today + DAY_MS, ...entries.map((one) => one.end + DAY_MS));
  const days = Math.max(LEAST_DAYS, Math.ceil((last - first) / DAY_MS / WEEK_DAYS) * WEEK_DAYS);
  return (
    <div ref={box} className="min-w-0">
      {width > 0 && <Plan lines={lines} scale={scaleOf(first, days)} labelPx={labelPx} axisPx={axisPx} heightOf={heightOf} hand={hand} />}
    </div>
  );
}

// The plan itself: the header with the weeks and days, the grid with its weekends and today, a line per lane with its
// name in a sticky column and its bars. It scrolls sideways where the days need more room than the card has.
function Plan({ lines, scale, labelPx, axisPx, heightOf, hand }: { lines: Line[]; scale: Scale; labelPx: number; axisPx: number; heightOf: (line: Line) => number; hand: Hand }) {
  const { size, ghost, today } = hand;
  const trackPx = Math.max(axisPx, scale.days * DAY_LEAST[size]);
  const dayPx = trackPx / scale.days;
  const weekPx = dayPx * WEEK_DAYS;
  const scroller = useRef<HTMLDivElement>(null);
  // where the days need more room than there is, today stands a third into the card
  useEffect(() => {
    const element = scroller.current;
    if (!element || trackPx <= axisPx) return;
    element.scrollLeft = Math.max(0, ((today - scale.first) / DAY_MS) * dayPx - axisPx / 3);
  }, [trackPx, axisPx, dayPx, scale.first, today]);
  const days = dayPx >= DAY_NUMBERS_PX;
  const todayPx = ((today - scale.first) / DAY_MS + 0.5) * dayPx;
  const showsToday = today >= scale.first && today < scale.first + scale.span;
  const grid: CSSProperties = {
    backgroundImage: [
      `linear-gradient(to right, var(--ui-line) 0 1px, transparent 1px)`,
      ...(dayPx >= 8 ? [`linear-gradient(to right, var(--ui-line-soft) 0 1px, transparent 1px)`] : []),
      `linear-gradient(to right, transparent 0 ${(5 / 7) * 100}%, var(--ui-ground) ${(5 / 7) * 100}% 100%)`,
    ].join(", "),
    backgroundSize: [`${weekPx}px 100%`, ...(dayPx >= 8 ? [`${dayPx}px 100%`] : []), `${weekPx}px 100%`].join(", "),
  };
  const ghostLines = GHOST.map((_, at) => at);
  return (
    <div ref={scroller} className={cn("min-w-0 overflow-y-hidden", trackPx > axisPx ? "overflow-x-auto" : "overflow-x-hidden")}>
      <div className="relative" style={{ width: labelPx + trackPx }}>
        {/* the header: the weeks' dates, the days' numbers where they fit, today as an ink mark */}
        <div aria-hidden className="flex border-b border-(--ui-line)">
          <span className="sticky left-0 z-[3] shrink-0 bg-(--ui-card)" style={{ width: labelPx }} />
          <div className="relative shrink-0 text-axis" style={{ width: trackPx, height: headOf(scale, axisPx, size) }}>
            {ghost ? (
              <span className="ui-ghost-text absolute top-1 left-1 inline-block w-24">&nbsp;</span>
            ) : (
              <>
                {weekWords(scale, dayPx, days || !showsToday ? null : todayPx).map(({ at, word }) => (
                  <span key={at} className="absolute top-0 pl-1 leading-5 whitespace-nowrap text-(--ui-muted)" style={{ left: ((at - scale.first) / DAY_MS) * dayPx }}>
                    {word}
                  </span>
                ))}
                {days &&
                  Array.from({ length: scale.days }, (_, at) => {
                    const time = scale.first + at * DAY_MS;
                    const weekend = at % WEEK_DAYS >= 5;
                    return (
                      <span key={at} className={cn("absolute grid place-items-center leading-5 tabular-nums", weekend ? "text-(--ui-faint)" : "text-(--ui-muted)")} style={{ top: HEAD_ROW_PX, left: at * dayPx, width: dayPx, height: HEAD_ROW_PX }}>
                        {time === today ? "" : new Date(time).getUTCDate()}
                      </span>
                    );
                  })}
                {showsToday && <TodayMark left={todayPx} top={days ? HEAD_ROW_PX : 0} word={days ? String(new Date(today).getUTCDate()) : "Heute"} />}
              </>
            )}
          </div>
        </div>
        {/* the grid under the lines: week and day lines, grey weekends, today */}
        <span aria-hidden className="pointer-events-none absolute bottom-0" style={{ left: labelPx, width: trackPx, top: headOf(scale, axisPx, size), ...grid }}>
          {!ghost && showsToday && <span className="absolute inset-y-0 w-px bg-(--ui-ink)" style={{ left: todayPx }} />}
        </span>
        <ol aria-label={hand.title} className="relative">
          {ghost
            ? ghostLines.map((at) => {
                const [from = 0, to = 0] = GHOST[at] ?? [];
                return (
                  <li key={at} className="flex border-b border-(--ui-line-soft)" style={{ height: ROW_PX[size] }}>
                    <span className="sticky left-0 z-[2] flex shrink-0 items-center bg-(--ui-card) pr-3" style={{ width: labelPx }}>
                      <span className="ui-ghost-text inline-block h-3.5 w-3/5" />
                    </span>
                    <span className="relative shrink-0" style={{ width: trackPx }}>
                      <span className="ui-ghost absolute top-1/2 -translate-y-1/2 rounded-[4px]" style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%`, height: BAR_PX[size] }} />
                    </span>
                  </li>
                );
              })
            : lines.map((line) => {
                const places = placesOf(line, scale, trackPx, today, hand.nameOf);
                const only = line.bars.length === 1 ? line.bars[0] : undefined;
                return (
                  <li key={line.key} className="flex border-b border-(--ui-line-soft)" style={{ height: heightOf(line) }} onPointerEnter={only ? () => hand.point(only.key) : undefined}>
                    <Label text={line.label} lit={line.bars.some((one) => one.key === hand.pointed)} width={labelPx} rowPx={ROW_PX[size]} />
                    <span className="relative shrink-0" style={{ width: trackPx }}>
                      {line.bars.map((one) => barOf(one, scale, places.get(one.key), dayPx, hand))}
                    </span>
                  </li>
                );
              })}
        </ol>
      </div>
    </div>
  );
}

// today in the header: a small ink mark over its line, its day's number or „Heute“
function TodayMark({ left, top, word }: { left: number; top: number; word: string }) {
  return (
    <span className="absolute z-[1] flex h-5 items-center" style={{ left, top }}>
      <span className="-translate-x-1/2 rounded-full bg-(--ui-ink) px-1.5 leading-4 font-semibold whitespace-nowrap text-white tabular-nums">{word}</span>
    </span>
  );
}

// a bar: where it is in the window, cut square where the window cuts it; its name inside, beside it, or nowhere
function barOf(one: Bar, scale: Scale, place: Place | undefined, dayPx: number, hand: Hand): ReactNode {
  const { size, today, pointed } = hand;
  const from = scale.x(one.start);
  const to = scale.x(one.end + DAY_MS);
  if (to <= 0 || from >= 100) return null;
  const left = Math.max(0, from);
  const right = Math.min(100, to);
  const state = one.end < today ? "past" : one.start <= today ? "now" : "next";
  const shift = hand.shiftOf(one);
  const name = hand.nameOf(one);
  const barPx = BAR_PX[size];
  const top = (ROW_PX[size] - barPx) / 2 + one.track * (barPx + TRACK_GAP);
  const tell = (event: PointerEvent<HTMLElement>) => name && !place && hand.tell(one, name, event);
  return [
    <button
      key={one.key}
      type="button"
      data-bar={one.key}
      data-state={state}
      aria-label={hand.said(one)}
      onPointerEnter={(event) => {
        hand.point(one.key);
        if (event.pointerType === "mouse") tell(event);
      }}
      onPointerLeave={(event) => event.pointerType === "mouse" && hand.untell()}
      onPointerDown={(event) => {
        hand.point(one.key);
        tell(event);
        hand.grab(one, dayPx, event);
      }}
      onPointerMove={(event) => hand.drag(one, event)}
      onPointerUp={() => hand.release(one)}
      onPointerCancel={hand.cancel}
      onFocus={() => hand.point(one.key)}
      onKeyDown={(event) => hand.nudge(one, event)}
      className={cn(
        "absolute min-w-1 touch-none overflow-hidden rounded-[4px] text-left outline-offset-2 transition-[filter] duration-150 focus-visible:outline-2 focus-visible:outline-(--ui-ramp-4)",
        STATES[state],
        from < 0 && "rounded-l-none",
        to > 100 && "rounded-r-none",
        pointed === one.key && "brightness-95",
        hand.movable ? "cursor-grab active:cursor-grabbing" : "cursor-default",
      )}
      // bars keep a px from the day lines, so bars that follow each other stand apart
      style={{ left: `calc(${left}% + 1px)`, width: `max(4px, calc(${right - left}% - 2px))`, top, height: barPx, translate: `${shift}px 0` }}
    >
      {place === "in" && (
        <span className={cn("block truncate px-1.5 text-meta whitespace-nowrap", state === "now" ? "font-semibold" : "font-medium")} style={{ lineHeight: `${barPx}px` }}>
          {name}
        </span>
      )}
    </button>,
    place === "after" || place === "before" ? (
      <span
        key={`${one.key}-name`}
        aria-hidden
        className={cn("pointer-events-none absolute text-meta font-medium whitespace-nowrap transition-colors duration-200", pointed === one.key ? "text-(--ui-ink)" : "text-(--ui-text)")}
        style={{ top, lineHeight: `${barPx}px`, translate: `${shift}px 0`, ...(place === "after" ? { left: `calc(${to}% + ${BESIDE_GAP}px)` } : { right: `calc(${100 - from}% + ${BESIDE_GAP}px)` }) }}
      >
        {name}
      </span>
    ) : null,
  ];
}

// The window of days: four to eight weeks from a Monday, as far as the rows that matter reach (what ended weeks ago
// does not), at most a third before today; on a card too narrow for its days at least four weeks, which then scroll.
// Where no row lies near today, the window stands around the nearest one instead.
function windowOf(entries: Entry[], now: number, axisPx: number, size: Size): Scale {
  // where nothing lies near today (a plan of last spring), the window stands around the rows nearest to it
  const near = (around: number) => entries.filter((one) => one.end >= around - RECENT_DAYS * DAY_MS && one.start < around + MOST_DAYS * DAY_MS);
  const nearest = [...entries].sort((left, right) => Math.abs(left.start - now) - Math.abs(right.start - now))[0];
  const today = near(now).length || !nearest ? now : nearest.start;
  const recent = near(today);
  const earliest = Math.min(today, ...recent.map((one) => one.start));
  const latest = Math.max(today + DAY_MS, ...recent.map((one) => one.end + DAY_MS));
  // as many whole weeks as the card holds at a day's least width, four to eight
  const room = axisPx > 0 ? Math.floor(axisPx / (DAY_LEAST[size] * WEEK_DAYS)) : MOST_DAYS / WEEK_DAYS;
  const most = clamp(room, LEAST_DAYS / WEEK_DAYS, MOST_DAYS / WEEK_DAYS);
  const days = clamp(Math.ceil((latest - earliest) / DAY_MS), LEAST_DAYS, most * WEEK_DAYS);
  const past = clamp(Math.round((today - earliest) / DAY_MS), PAST_LEAST, Math.min(PAST_MOST, Math.floor(days / 3)));
  const first = mondayOf(today - past * DAY_MS);
  const weeks = clamp(Math.ceil((latest - first) / DAY_MS / WEEK_DAYS), LEAST_DAYS / WEEK_DAYS, most);
  return scaleOf(first, weeks * WEEK_DAYS);
}

function scaleOf(first: number, days: number): Scale {
  const span = days * DAY_MS;
  return { first, days, span, x: (time) => ((time - first) / span) * 100 };
}

// how tall the header is: the weeks' row, and the days' row where a day has room for its number
function headOf(scale: Scale, axisPx: number, size: Size): number {
  const dayPx = Math.max(axisPx, scale.days * DAY_LEAST[size]) / scale.days;
  return dayPx >= DAY_NUMBERS_PX ? 2 * HEAD_ROW_PX : HEAD_ROW_PX;
}

// The weeks' dates over the plan („14. Dez.“) at their Monday: every week where a week has room, else every other;
// none past the end, none under today's mark (`todayPx`, where it stands in the same row).
function weekWords(scale: Scale, dayPx: number, todayPx: number | null): { at: number; word: string }[] {
  const every = dayPx * WEEK_DAYS >= WEEK_WORDS_PX ? 1 : 2;
  const trackPx = dayPx * scale.days;
  const mark = todayPx === null ? null : [todayPx - textWidth("Heute", 11.5, 600) / 2 - 10, todayPx + textWidth("Heute", 11.5, 600) / 2 + 10];
  const words: { at: number; word: string }[] = [];
  for (let week = 0; week * WEEK_DAYS < scale.days; week += every) {
    const at = scale.first + week * WEEK_DAYS * DAY_MS;
    const word = dayWords.format(at);
    const left = week * WEEK_DAYS * dayPx + 4;
    const right = left + textWidth(word, 11.5);
    if (right > trackPx) continue;
    if (mark && left < (mark[1] ?? 0) && right > (mark[0] ?? 0)) continue;
    words.push({ at, word });
  }
  return words;
}

// the name column: as wide as the longest name and its gap, at most 10rem and a quarter of the card (5.5rem on a phone)
function labelWidth(lines: Line[], width: number, size: Size, ghost: boolean): number {
  const most = size === "narrow" ? LABEL_MOST.narrow : Math.min(LABEL_MOST.wide, Math.max(80, width * LABEL_SHARE));
  if (ghost) return most;
  return Math.min(most, Math.ceil(Math.max(0, ...lines.map((line) => textWidth(line.label, LABEL_TEXT_PX)))) + LABEL_PAD);
}

// Where each bar's name stands, in px on a track `width` wide: whole in the bar where it fits, else whole after it,
// else before it, where its track is free of bars and of names placed before; else nowhere (a tip tells it).
type Place = "in" | "after" | "before";
function placesOf(line: Line, scale: Scale, width: number, today: number, named: (one: Bar) => string): Map<string, Place> {
  const px = (time: number) => (clamp(scale.x(time), 0, 100) / 100) * width;
  const spanOf = (one: Bar): [number, number] => [px(one.start), px(one.end + DAY_MS) - 2];
  const taken = new Map<number, [number, number][]>();
  for (const one of line.bars) taken.set(one.track, [...(taken.get(one.track) ?? []), spanOf(one)]);
  // the line for today runs through every track: a name beside a bar may stand next to it, never be crossed by it
  const todayPx = px(today + DAY_MS / 2);
  const crossed = ([from, to]: [number, number]) => from < todayPx + 3 && to > todayPx - 3;
  const free = (track: number, [from, to]: [number, number]) => from >= 0 && to <= width && !crossed([from, to]) && !(taken.get(track) ?? []).some(([left, right]) => from < right + BESIDE_GAP && to + BESIDE_GAP > left);
  const places = new Map<string, Place>();
  for (const one of line.bars) {
    const name = named(one);
    if (!name || !width) continue;
    const [from, to] = spanOf(one);
    if (to <= 0 || from >= width) continue;
    const need = textWidth(name, NAME_PX, 500);
    if (need + 2 * NAME_PAD <= to - from) {
      places.set(one.key, "in");
      continue;
    }
    const after: [number, number] = [to + BESIDE_GAP, to + BESIDE_GAP + need];
    const before: [number, number] = [from - BESIDE_GAP - need, from - BESIDE_GAP];
    const side = free(one.track, after) ? "after" : free(one.track, before) ? "before" : null;
    if (!side) continue;
    places.set(one.key, side);
    taken.get(one.track)?.push(side === "after" ? after : before);
  }
  return places;
}

// What stands where the lines have `room` px: all where they fit, else as many as fit with „+N weitere“, the most
// relevant first, in their order. Before the picture is measured, all.
function fitted(lines: Line[], room: number, heightOf: (line: Line) => number, relevance: (line: Line) => number) {
  if (room <= 0 || heightTogether(lines, heightOf) <= room) return { shown: lines, hidden: 0 };
  for (let capacity = lines.length - 1; capacity > 0; capacity--) {
    const fit = fitToSpace(lines, capacity, relevance);
    if (heightTogether(fit.shown, heightOf) <= room - MORE_PX) return fit;
  }
  return fitToSpace(lines, 0, relevance);
}

const heightTogether = (some: Line[], heightOf: (line: Line) => number) => some.reduce((sum, line) => sum + heightOf(line), 0);

// relevant first: what runs today, then what begins soonest, then what ended last (in days, so the tiers never meet)
function relevanceOf(one: Entry, today: number): number {
  if (one.start <= today && one.end >= today) return 2e6;
  return one.start > today ? 1e6 - (one.start - today) / DAY_MS : -(today - one.end) / DAY_MS;
}

// the group most rows have: its bars need no name, the rarer ones are named by it
function commonNote(entries: Entry[]): string {
  const counts = new Map<string, number>();
  for (const one of entries) counts.set(one.note, (counts.get(one.note) ?? 0) + 1);
  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0] ?? "";
}

// A line's name in the narrow column beside it, sticky where the plan scrolls, on one line and cut with „…“ where it
// is longer; then the whole name floats under it while the pointer rests on it or after a tap, as an (i)'s words do.
function Label({ text, lit, width, rowPx }: { text: string; lit: boolean; width: number; rowPx: number }) {
  const own = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const show = () => {
    const element = own.current;
    if (element && element.scrollWidth > element.clientWidth + 1) setAnchor(anchorOf(element));
  };
  useEffect(() => {
    if (!anchor) return;
    const hide = (event: Event) => event.target !== own.current && setAnchor(null);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("pointerdown", hide, true);
    return () => {
      document.removeEventListener("scroll", hide, true);
      document.removeEventListener("pointerdown", hide, true);
    };
  }, [anchor]);
  return (
    <span className="sticky left-0 z-[2] shrink-0 bg-(--ui-card)" style={{ width }}>
      <span
        ref={own}
        data-label=""
        className={cn("block min-w-0 truncate pr-3 text-small transition-colors duration-200", lit ? "text-(--ui-ink)" : "text-(--ui-text)")}
        style={{ lineHeight: `${rowPx}px` }}
        onPointerEnter={(event) => event.pointerType === "mouse" && show()}
        onPointerLeave={(event) => event.pointerType === "mouse" && setAnchor(null)}
        onClick={() => (anchor ? setAnchor(null) : show())}
        role="presentation"
      >
        {text}
        {anchor && <Tip anchor={anchor}>{text}</Tip>}
      </span>
    </span>
  );
}

// The rows as bars, and the lines they stand in: by `lane`; else where names repeat (Urlaub per Mitarbeiter), or
// where most names have two parts and the first repeats („Anna Keller: Inventur 1“, the bar then named „Inventur 1“);
// else by `group` (a Baustelle, its phases named in the bar); else a line per row. Where lines are shared, `group`
// stays as the bar's note.
function entriesOf(rows: Row[], { start, end, label, lane, group }: { start: string; end: string; label: string; lane?: string | false; group?: string }): Entry[] {
  const read = rows.flatMap((row, at) => {
    const from = timeOf(row[start]);
    const to = row[end] ? timeOf(row[end]) : from;
    if (Number.isNaN(from) || Number.isNaN(to)) return [];
    return [{ key: String(row.id ?? at), row, named: nameOf(row, label), group: group ? nameOf(row, group) : "", start: from, end: Math.max(from, to) }];
  });
  const repeat = (names: string[]) => names.length > 1 && new Set(names).size <= names.length * REPEATS;
  const parts = read.map((one) => TWO_NAMES.exec(one.named));
  const by = lane
    ? "lane"
    : lane === false
      ? "row"
      : repeat(read.map((one) => one.named))
        ? "name"
        : parts.filter(Boolean).length >= read.length * 0.8 && repeat(parts.map((two, at) => two?.[1] ?? read[at]?.named ?? ""))
          ? "first"
          : group
            ? "group"
            : "row";
  return read.map(({ named, group: note, ...one }, at): Entry => {
    const two = parts[at];
    const [line, name] = by === "lane" ? [nameOf(one.row, String(lane)), named] : by === "first" && two ? [two[1] ?? named, two[2] ?? ""] : by === "group" ? [note, named] : [named, ""];
    // a line per row keeps its own key, so rows of the same name stay apart
    return { ...one, key: one.key, line: by === "row" ? `${named}\u0000${one.key}` : line, name: name === line ? "" : name, note: by === "group" || by === "row" ? "" : note };
  });
}

// The bars in lines: one per lane (or per row); overlapping bars of a line on tracks under each other. Lines of a name
// by their name (a Monteur is found by name), a line per row by its start.
function linesOf(entries: Entry[]): Line[] {
  const lines = new Map<string, Line & { ends: number[] }>();
  const own = entries.some((one) => one.line.includes("\u0000"));
  for (const one of [...entries].sort((left, right) => left.start - right.start)) {
    const label = one.line.split("\u0000")[0] ?? one.line;
    const line = lines.get(one.line) ?? { key: one.line, label, bars: [], tracks: 0, ends: [] };
    lines.set(one.line, line);
    const free = line.ends.findIndex((last) => last < one.start);
    const track = free < 0 ? line.ends.length : free;
    line.ends[track] = one.end;
    line.tracks = line.ends.length;
    line.bars.push({ ...one, line: label, track });
  }
  const firstOf = (line: Line) => line.bars[0]?.start ?? 0;
  return [...lines.values()].map(({ ends: _, ...line }) => line).sort((left, right) => (own ? firstOf(left) - firstOf(right) : left.label.localeCompare(right.label, "de", { numeric: true })));
}
