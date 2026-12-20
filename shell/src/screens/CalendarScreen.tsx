import { CalendarPlus, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router";
import type { CalendarScreen as CalendarSpec, DataRecord, Field } from "../api";
import { copy } from "../copy";
import { addDays, hoursOf, lanesOf, localDay, sameMonth, SHORTEST_MINUTES, sideBySide, spansOf, stacked, weekday, weekEntries, type Placed, type Span } from "../lib/calendar";
import { calendarWeek, formatDate, formatValue } from "../lib/format";
import { fieldPathOf } from "../lib/livePaths";
import { useLoad } from "../lib/useLoad";
import { entityOf, openedAt, useModule, useOrg } from "../org";
import { CreateDialog } from "../record/CreateDialog";
import { useStartCreate } from "../record/CreatePage";
import { Avatar } from "../ui/Avatar";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { LoadProblem, Notice } from "../ui/layout";
import { useNarrow } from "../ui/width";
import { TONE_DOTS, TONE_TINTS } from "../ui/tones";
import { FeedDialog } from "./FeedDialog";
import { ModuleBar } from "./ModuleBar";
import type { ScreenProps } from "./ModuleScreen";
import { calendarRead, calendarView } from "./reads";

// a timeline moves a month at a time
const TIMELINE_STEP_DAYS = 28;
const IN_A_DAY = 3;
// One quiet tint per option of `color_by`, in the order of the options.
const TINTS = ["bg-note text-navy", "bg-surface-tint text-ink", "bg-[#e6f3ee] text-success", "bg-[#fbeee2] text-warning", "bg-[#f9e6e2] text-danger"];
// the same options as a mark of their own (a dot on a day, the bar of an agenda row), where a tint would be too pale
const MARKS = ["bg-navy", "bg-ink-muted", "bg-success", "bg-warning", "bg-danger"];

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// Dated records on days: a month of weeks, or with `group_by` one row per machine, person or choice and two weeks
// side by side (the coming seven days where two weeks would leave a day no room for its words, lib/calendar), so
// that what overlaps and what is free shows at a glance. A click opens the record; a new one is planned right here and shows at once.
// Narrow, the plan is an agenda of the seven days, each entry a row under its day, and the month shows dots on its
// days with the entries of the day picked under it. With `view: week` a week of hours, narrow one day of it at a
// time. An entry shows whom it is with (the entity's first person) by their initials.
export function CalendarScreen({ module, name, screen }: ScreenProps<CalendarSpec>) {
  const org = useOrg();
  const navigate = useNavigate();
  const found = useModule(module);
  const entity = entityOf(found, screen.entity);
  const [anchor, setAnchor] = useState(today);
  const [creating, setCreating] = useState(false);
  const startCreate = useStartCreate();
  const create = () => startCreate(module, screen.entity) || setCreating(true);
  const [subscribing, setSubscribing] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  useEffect(() => {
    const element = area.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const narrow = useNarrow();
  const view = calendarView(screen, anchor, width);
  const { week, year, timeline, plan, days, first, last } = view;
  const records = useLoad(...calendarRead(org.api, module, name, screen, view));
  // whom an entry is with: the entity's first person, unless the calendar's rows are already its people
  const personName = Object.entries(entity.fields).find(([field, spec]) => spec.type === "person" && field !== screen.group_by)?.[0];
  const who = (record: DataRecord): Who => {
    const id = personName ? record[personName] : null;
    return id ? { id: String(id), name: record._refs?.[personName ?? ""]?.title ?? "" } : null;
  };
  const colorField = screen.color_by ? entity.fields[screen.color_by] : undefined;
  const tone = (record: DataRecord) => Math.max(0, colorField?.options?.findIndex((option) => option.value === record[screen.color_by ?? ""]) ?? -1);
  // a tone the option declares wins over its place among the options
  const declared = (record: DataRecord) => colorField?.options?.find((option) => option.value === record[screen.color_by ?? ""])?.tone;
  // a colour field paints each entry in its own colour; options tint by their tone or place
  const painted = colorField?.type === "color";
  const colorOf = (record: DataRecord) => (painted ? (record[screen.color_by ?? ""] as string | null) : null);
  const paint = (record: DataRecord): CSSProperties | undefined => {
    const color = colorOf(record);
    return color ? { backgroundColor: `${color}2e`, boxShadow: `inset 3px 0 0 ${color}, inset 0 0 0 1px rgb(0 0 0 / 0.06)` } : undefined;
  };
  const dot = (record: DataRecord): CSSProperties | undefined => {
    const color = colorOf(record);
    return color ? { backgroundColor: color } : undefined;
  };
  const tint = (record: DataRecord) => {
    if (painted) return "text-ink";
    const given = declared(record);
    return given ? TONE_TINTS[given] : TINTS[tone(record) % TINTS.length];
  };
  const mark = (record: DataRecord) => {
    if (painted) return "bg-ink-faint";
    const given = declared(record);
    return given ? TONE_DOTS[given] : MARKS[tone(record) % MARKS.length];
  };
  const open = (record: DataRecord) => {
    const to = openedAt(org, module, screen.entity, record);
    if (to) void navigate(to);
  };
  const step = (direction: number) => setAnchor((current) => (week ? addDays(current, direction * 7) : year ? `${Number(current.slice(0, 4)) + direction}-07-01` : timeline ? addDays(current, direction * TIMELINE_STEP_DAYS) : plan ? addDays(current, direction * days.length) : addDays(`${current.slice(0, 7)}-15`, direction * 30)));
  const month = (day: string) => new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric" }).format(new Date(`${day.slice(0, 7)}-15T12:00:00`));
  const range = week ? copy.calendar.week(calendarWeek(first), formatDate(first).slice(0, 6), formatDate(last)) : year ? anchor.slice(0, 4) : timeline ? `${month(first)} – ${month(last)}` : plan ? `${formatDate(first)} – ${formatDate(last)}` : month(anchor);
  const spans = records.data ? spansOf(records.data.items, screen.start, screen.end, days) : [];

  return (
    <>
      <ModuleBar
        module={module}
        screen={name}
        action={
          <>
            {screen.feed && (
              <Button onClick={() => setSubscribing(true)}>
                <CalendarPlus className="size-4" aria-hidden />
                {copy.feed.open}
              </Button>
            )}
            {entity.can.create && (
              <Button variant="primary" data-create={screen.entity} onClick={create}>
                <Plus className="size-4" aria-hidden />
                {copy.record.create(entity.label.one)}
              </Button>
            )}
          </>
        }
      />
      {subscribing && <FeedDialog module={module} screen={name} onClose={() => setSubscribing(false)} />}
      <div ref={area} className="flex h-12 shrink-0 items-center gap-2 border-b border-hairline px-6 narrow:h-14 narrow:px-4">
        <span className="text-body font-semibold text-ink">{range}</span>
        <span className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon" data-browse aria-label={copy.calendar.previous} onClick={() => step(-1)} className="size-8 touch:size-11">
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <Button variant="ghost" size="sm" data-browse onClick={() => setAnchor(today())}>
            {copy.calendar.today}
          </Button>
          <Button variant="ghost" size="icon" data-browse aria-label={copy.calendar.next} onClick={() => step(1)} className="size-8 touch:size-11">
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </span>
      </div>
      {records.error ? (
        <LoadProblem error={records.error} onRetry={records.reload} />
      ) : week ? (
        <Week days={days} anchor={anchor} onPick={setAnchor} records={records.data?.items ?? []} screen={screen} tint={tint} paint={paint} open={open} who={who} narrow={narrow} />
      ) : year ? (
        <Year days={days} records={records.data?.items ?? []} screen={screen} tint={tint} paint={paint} open={open} />
      ) : timeline ? (
        <Timeline days={days} spans={spans} screen={screen} group={entity.fields[screen.group_by ?? ""]} tint={tint} paint={paint} open={open} who={who} />
      ) : plan && narrow ? (
        <Agenda days={days} spans={spans} tint={mark} paint={dot} open={open} who={who} laneOf={laneName(screen, entity.fields[screen.group_by ?? ""])} />
      ) : plan ? (
        <Plan days={days} spans={spans} screen={screen} group={entity.fields[screen.group_by ?? ""]} tint={tint} paint={paint} open={open} who={who} />
      ) : narrow ? (
        <MonthDots days={days} anchor={anchor} spans={spans} tint={mark} paint={dot} open={open} who={who} />
      ) : (
        <Month days={days} anchor={anchor} spans={spans} tint={tint} paint={paint} open={open} who={who} />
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

// whom an entry is with, by the id and name of a person
type Who = { id: string; name: string } | null;

type Drawing = { days: string[]; spans: Span[]; tint: (record: DataRecord) => string | undefined; paint?: (record: DataRecord) => CSSProperties | undefined; open: (record: DataRecord) => void; who: (record: DataRecord) => Who };

// The initials of whom an entry is with, small enough for a line of a calendar.
function WhoMark({ who, className }: { who: Who; className?: string }) {
  return who ? <Avatar id={who.id} name={who.name} className={cn("size-4 text-[8px]", className)} /> : null;
}

function Month({ days, anchor, spans, tint, paint, open, who }: Drawing & { anchor: string }) {
  const now = today();
  return (
    <div className="grid min-h-0 flex-1 grid-cols-7 overflow-auto" style={{ gridTemplateRows: `auto repeat(${days.length / 7}, minmax(6rem, 1fr))` }}>
      {copy.calendar.weekdays.map((weekday) => (
        <span key={weekday} className="border-b border-hairline px-3 py-1.5 text-meta text-ink-muted">
          {weekday}
        </span>
      ))}
      {days.map((day, index) => {
        const here = spans.filter((span) => span.from <= index && span.to >= index);
        return (
          <div key={day} className={cn("flex min-w-0 flex-col gap-0.5 border-b border-hairline px-1.5 py-1", index % 7 > 0 && "border-l", !sameMonth(day, anchor) && "bg-surface-sunken")}>
            <span className={cn("px-1 text-meta", day === now ? "font-semibold text-brand-strong" : "text-ink-muted")}>{Number(day.slice(8))}</span>
            {here.slice(0, IN_A_DAY).map((span) => (
              <button key={span.record.id} type="button" data-browse onClick={() => open(span.record)} className={cn("flex min-w-0 items-center gap-1 rounded-inner px-1.5 py-0.5 text-left text-meta", tint(span.record))} style={paint?.(span.record)}>
                <WhoMark who={who(span.record)} className="-ml-0.5" />
                <span className="truncate">{span.record._title}</span>
              </button>
            ))}
            {here.length > IN_A_DAY && <span className="px-1 text-meta text-ink-muted">{copy.calendar.more(here.length - IN_A_DAY)}</span>}
          </div>
        );
      })}
    </div>
  );
}

// The lane a record of a plan is in (a person, a machine), by name.
function laneName(screen: CalendarSpec, group: Field | undefined): (record: DataRecord) => string {
  const by = screen.group_by ?? "";
  return (record) => (group ? formatValue(group, record[by], record, by) : "") || copy.calendar.without;
}

// The entries of one day as rows: the colour of their kind, what they are, and in a plan whose lane they are in.
function DayRows({ index, spans, tint, paint, open, who, laneOf }: { index: number; spans: Span[]; tint: Drawing["tint"]; paint?: Drawing["paint"]; open: Drawing["open"]; who: Drawing["who"]; laneOf?: (record: DataRecord) => string }) {
  const here = spans.filter((span) => span.from <= index && span.to >= index);
  if (!here.length) return <p className="px-4 py-2 text-small text-ink-faint">{copy.calendar.free}</p>;
  return (
    <ul>
      {here.map((span) => (
        <li key={span.record.id}>
          <button type="button" data-browse onClick={() => open(span.record)} className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left transition-colors duration-100 active:bg-surface-sunken">
            <span aria-hidden className={cn("h-8 w-1 shrink-0 rounded-full", tint(span.record))} style={paint?.(span.record)} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium text-ink [overflow-wrap:anywhere]">{span.record._title}</span>
              {/* the lane is said only where the title does not say it already */}
              {laneOf && !span.record._title.includes(laneOf(span.record)) && <span className="truncate text-small text-ink-muted">{laneOf(span.record)}</span>}
            </span>
            <WhoMark who={who(span.record)} className="size-6 text-[10px]" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function DayHead({ day, now }: { day: string; now: string }) {
  return (
    <h3 className={cn("sticky top-0 z-[1] border-b border-hairline bg-surface-raised px-4 pt-3 pb-1.5 text-small font-semibold", day === now ? "text-brand-strong" : "text-ink")}>
      {copy.calendar.weekdays[weekday(day)]} {formatDate(day).slice(0, 6)}
    </h3>
  );
}

function Agenda({ days, spans, tint, paint, open, who, laneOf }: Drawing & { laneOf: (record: DataRecord) => string }) {
  const now = today();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {days.map((day, index) => (
        <section key={day}>
          <DayHead day={day} now={now} />
          <DayRows index={index} spans={spans} tint={tint} paint={paint} open={open} who={who} laneOf={laneOf} />
        </section>
      ))}
    </div>
  );
}

const DOTS_AT_MOST = 3;

function MonthDots({ days, anchor, spans, tint, paint, open, who }: Drawing & { anchor: string }) {
  const now = today();
  const [picked, setPicked] = useState(() => (sameMonth(now, anchor) ? now : `${anchor.slice(0, 7)}-01`));
  const chosen = sameMonth(picked, anchor) ? picked : `${anchor.slice(0, 7)}-01`;
  const index = days.indexOf(chosen);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="grid shrink-0 grid-cols-7 border-b border-hairline px-2 pb-2">
        {copy.calendar.weekdays.map((name) => (
          <span key={name} className="py-1.5 text-center text-meta text-ink-muted">
            {name}
          </span>
        ))}
        {days.map((day, at) => {
          const here = spans.filter((span) => span.from <= at && span.to >= at);
          return (
            <button
              key={day}
              type="button"
              data-browse
              aria-pressed={day === chosen}
              aria-label={copy.calendar.day(copy.calendar.weekdays[weekday(day)] ?? "", formatDate(day), here.length)}
              onClick={() => setPicked(day)}
              className={cn("flex h-12 flex-col items-center justify-center gap-1 rounded-control", day === chosen && "bg-ink text-white", day !== chosen && !sameMonth(day, anchor) && "text-ink-faint")}
            >
              <span className={cn("text-small", day === now && day !== chosen && "font-semibold text-brand-strong")}>{Number(day.slice(8))}</span>
              <span className="flex h-1.5 gap-0.5" aria-hidden>
                {here.slice(0, DOTS_AT_MOST).map((span) => (
                  <span key={span.record.id} className={cn("size-1.5 rounded-full", day === chosen ? "bg-white" : tint(span.record))} style={day === chosen ? undefined : paint?.(span.record)} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <section>
        <DayHead day={chosen} now={now} />
        <DayRows index={index} spans={spans} tint={tint} paint={paint} open={open} who={who} />
      </section>
    </div>
  );
}

function Plan({ days, spans, screen, group, tint, paint, open, who }: Drawing & { screen: CalendarSpec; group: Field | undefined }) {
  const now = today();
  const by = screen.group_by ?? "";
  const lanes = lanesOf(spans, (record) => String(record[by] ?? ""), laneName(screen, group));
  if (!lanes.length) return <Notice title={copy.calendar.nothing} />;
  const columns = `minmax(9rem, 12rem) repeat(${days.length}, minmax(2.25rem, 1fr))`;
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="sticky top-0 z-10 grid border-b border-hairline bg-surface-raised" style={{ gridTemplateColumns: columns }}>
        <span />
        {days.map((day) => (
          <span key={day} className={cn("border-l border-hairline py-1.5 text-center text-meta", day === now ? "font-semibold text-brand-strong" : "text-ink-muted", weekday(day) > 4 && "bg-surface-sunken")}>
            {copy.calendar.weekdays[weekday(day)]} {Number(day.slice(8))}.
          </span>
        ))}
      </div>
      {lanes.map((lane) => (
        <div key={lane.key} className="grid border-b border-hairline" style={{ gridTemplateColumns: columns, gridTemplateRows: `repeat(${lane.rows.length}, 2.25rem)` }}>
          <span data-live-path={fieldPathOf(screen.entity, by)} className="flex min-w-0 items-start gap-2 px-6 py-2 text-body font-medium text-ink" style={{ gridRow: `1 / span ${lane.rows.length}` }}>
            {group?.type === "person" && lane.key && <Avatar id={lane.key} name={lane.name} className="mt-px" />}
            <span className="truncate">{lane.name}</span>
          </span>
          {days.map((day, index) => (
            <span key={day} aria-hidden className={cn("border-l border-hairline", weekday(day) > 4 && "bg-surface-sunken")} style={{ gridColumn: index + 2, gridRow: `1 / span ${lane.rows.length}` }} />
          ))}
          {lane.rows.flatMap((row, rowIndex) =>
            row.map((span) => (
              <button
                key={span.record.id}
                type="button"
                data-browse
                onClick={() => open(span.record)}
                title={span.record._title}
                className={cn("z-[1] m-1 flex min-w-0 items-center gap-1.5 rounded-inner px-2 text-left text-small", tint(span.record))}
                style={{ ...paint?.(span.record), gridColumn: `${span.from + 2} / ${span.to + 3}`, gridRow: rowIndex + 1 }}
              >
                <WhoMark who={who(span.record)} />
                <span className="truncate">{span.record._title}</span>
              </button>
            )),
          )}
        </div>
      ))}
    </div>
  );
}

const MONTH_NAMES = new Intl.DateTimeFormat("de-DE", { month: "short" });

// Each record a bar over the coming weeks (a project plan): in rows per group with `group_by`, else one row per record
// named by it; months and calendar weeks above, today as a blue line; a bar opens its record.
function Timeline({ days, spans, screen, group, tint, paint, open, who }: Drawing & { screen: CalendarSpec; group: Field | undefined }) {
  const now = today();
  const by = screen.group_by ?? "";
  const lanes = by ? lanesOf(spans, (record) => String(record[by] ?? ""), laneName(screen, group)) : spans.map((span) => ({ key: span.record.id, name: span.record._title, rows: [[span]] }));
  if (!lanes.length) return <Notice title={copy.calendar.nothing} />;
  const columns = `minmax(9rem, 14rem) repeat(${days.length}, minmax(0.5rem, 1fr))`;
  const weeks = days.filter((day) => weekday(day) === 0);
  const months = days.filter((day, index) => index === 0 || day.slice(8) === "01");
  const todayAt = days.indexOf(now);
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="sticky top-0 z-10 grid border-b border-hairline bg-surface-raised" style={{ gridTemplateColumns: columns }}>
        <span style={{ gridRow: "1 / span 2" }} />
        {months.map((day) => (
          <span key={day} className="truncate border-l border-hairline px-1.5 pt-1.5 text-meta font-medium text-ink" style={{ gridColumn: `${days.indexOf(day) + 2} / span ${Math.min(days.length - days.indexOf(day), 31)}`, gridRow: 1 }}>
            {MONTH_NAMES.format(new Date(`${day}T12:00:00`))}
          </span>
        ))}
        {weeks.map((day) => (
          <span key={day} className={cn("truncate border-l border-hairline px-1.5 pb-1.5 text-[11px]", day <= now && now < addDays(day, 7) ? "font-semibold text-brand-strong" : "text-ink-muted")} style={{ gridColumn: `${days.indexOf(day) + 2} / span 7`, gridRow: 2 }}>
            {`KW ${calendarWeek(day)}`}
          </span>
        ))}
      </div>
      {lanes.map((lane) => (
        <div key={lane.key} className="relative grid border-b border-hairline" style={{ gridTemplateColumns: columns, gridTemplateRows: `repeat(${lane.rows.length}, 2.25rem)` }}>
          {/* a long name takes two lines: sites often differ only at their end */}
          <span data-live-path={by ? fieldPathOf(screen.entity, by) : undefined} title={lane.name} className="flex min-w-0 items-center gap-2 self-center px-3 text-small leading-tight font-medium text-ink" style={{ gridRow: `1 / span ${lane.rows.length}` }}>
            {group?.type === "person" && lane.key && <Avatar id={lane.key} name={lane.name} />}
            <span className="line-clamp-2 hyphens-auto [overflow-wrap:break-word]">{lane.name}</span>
          </span>
          {weeks.map((day) => (
            <span key={day} aria-hidden className="border-l border-hairline" style={{ gridColumn: `${days.indexOf(day) + 2} / span 7`, gridRow: `1 / span ${lane.rows.length}` }} />
          ))}
          {todayAt >= 0 && <span aria-hidden className="z-[2] w-0.5 justify-self-start bg-brand-strong" style={{ gridColumn: todayAt + 2, gridRow: `1 / span ${lane.rows.length}` }} />}
          {lane.rows.flatMap((row, rowIndex) =>
            row.map((span) => (
              <button
                key={span.record.id}
                type="button"
                data-browse
                onClick={() => open(span.record)}
                title={span.record._title}
                className={cn("z-[1] my-1.5 flex min-w-0 items-center gap-1.5 rounded-inner px-2 text-left text-small", tint(span.record))}
                style={{ ...paint?.(span.record), gridColumn: `${span.from + 2} / ${span.to + 3}`, gridRow: rowIndex + 1 }}
              >
                {by && <WhoMark who={who(span.record)} />}
                <span className="truncate">{by ? span.record._title : ""}</span>
              </button>
            )),
          )}
        </div>
      ))}
    </div>
  );
}

const MONTH_LONG = new Intl.DateTimeFormat("de-DE", { month: "long" });
const DAY_NUMBERS = Array.from({ length: 31 }, (_, index) => index + 1);

// A year as a planner (`view: year`): a row per month, its days as columns 1 to 31, each record a bar over its days
// with its title, stacked where they overlap; weekends shaded, days a month lacks hatched, today marked; a bar opens
// its record.
function Year({ days, records, screen, tint, paint, open }: Omit<Drawing, "spans" | "who"> & { records: DataRecord[]; screen: CalendarSpec }) {
  const now = today();
  const months = [...new Set(days.map((day) => day.slice(0, 7)))].map((month) => days.filter((day) => day.startsWith(month)));
  const columns = "6.5rem repeat(31, minmax(0, 1fr))";
  // narrower than a month's 31 days fit, the year scrolls sideways
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="min-w-[56rem]">
      <div className="sticky top-0 z-10 grid border-b border-hairline bg-surface-raised" style={{ gridTemplateColumns: columns }}>
        <span />
        {DAY_NUMBERS.map((number) => (
          <span key={number} className="py-1.5 text-center text-[11px] text-ink-muted">
            {number}
          </span>
        ))}
      </div>
      {months.map((monthDays) => {
        const rows = stacked(spansOf(records, screen.start, screen.end, monthDays));
        const height = Math.max(rows.length, 1);
        const first = monthDays[0] ?? "";
        return (
          <div key={first} className="grid min-h-[3.25rem] border-b border-hairline" style={{ gridTemplateColumns: columns, gridTemplateRows: `repeat(${height}, minmax(1.75rem, 1fr))` }}>
            <span className={cn("self-center px-3 text-small font-medium", now.startsWith(first.slice(0, 7)) ? "text-brand-strong" : "text-ink")} style={{ gridRow: `1 / span ${height}` }}>
              {MONTH_LONG.format(new Date(`${first}T12:00:00`))}
            </span>
            {DAY_NUMBERS.map((number) => {
              const day = monthDays[number - 1];
              return (
                <span
                  key={number}
                  aria-hidden
                  className={cn("border-l border-hairline", !day ? "bg-[repeating-linear-gradient(135deg,transparent_0_4px,rgb(0_0_0/0.05)_4px_5px)]" : weekday(day) >= 5 && "bg-surface-sunken", day === now && "bg-note ring-1 ring-inset ring-brand-strong")}
                  style={{ gridColumn: number + 1, gridRow: `1 / span ${height}` }}
                />
              );
            })}
            {rows.flatMap((row, rowIndex) =>
              row.map((span) => (
                <button
                  key={span.record.id}
                  type="button"
                  data-browse
                  onClick={() => open(span.record)}
                  title={span.record._title}
                  className={cn("z-[1] mx-px flex h-6 min-w-0 items-center self-center rounded-inner px-1.5 text-left text-[11px]", tint(span.record))}
                  style={{ ...paint?.(span.record), gridColumn: `${span.from + 2} / ${span.to + 3}`, gridRow: rowIndex + 1 }}
                >
                  <span className="truncate">{span.record._title}</span>
                </button>
              )),
            )}
          </div>
        );
      })}
      </div>
    </div>
  );
}

// The least room an hour of a week takes; where its hours need more than there is, they scroll in their own area.
const HOUR_PX = 36;
const GUTTER = "3.5rem";

const clock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

// A week of hours: Monday to Sunday side by side, the hours from 7 to 19 (more where an entry needs them) down the
// side, each entry at its time and as long as it lasts; entries that overlap stand side by side. Entries over several
// days run as bars above the hours. Narrow, one day at a time, picked from the week's days above it.
function Week({ days, anchor, onPick, records, screen, tint, paint, open, who, narrow }: Omit<Drawing, "spans"> & { anchor: string; onPick: (day: string) => void; records: DataRecord[]; screen: CalendarSpec; narrow: boolean }) {
  const now = today();
  const { timed, long } = weekEntries(records, screen.start, screen.end, days);
  const [first, last] = hoursOf(timed);
  const picked = Math.max(0, days.indexOf(anchor));
  const shown = narrow ? [picked] : days.map((_, index) => index);
  const placed = sideBySide(timed.filter((entry) => shown.includes(entry.day)));
  const bars = stacked(long.filter((span) => shown.some((day) => span.from <= day && span.to >= day)).map((span) => (narrow ? { ...span, from: 0, to: 0 } : span)));
  // a weekend without entries keeps half the room of a working day
  const empty = (day: number) => !timed.some((entry) => entry.day === day) && !long.some((span) => span.from <= day && span.to >= day);
  const columns = `${GUTTER} ${shown.map((day) => `minmax(0, ${day > 4 && empty(day) && !narrow ? 0.5 : 1}fr)`).join(" ")}`;
  const minutes = (last - first) * 60;
  const at = (value: number) => `${((value - first * 60) / minutes) * 100}%`;
  const moment = new Date();
  const nowAt = moment.getHours() * 60 + moment.getMinutes();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {narrow ? (
        <div role="tablist" aria-label={copy.calendar.days} className="grid shrink-0 grid-cols-7 border-b border-hairline px-2">
          {days.map((day, index) => {
            const count = timed.filter((entry) => entry.day === index).length + long.filter((span) => span.from <= index && span.to >= index).length;
            return (
              <button key={day} type="button" role="tab" data-browse aria-selected={index === picked} aria-label={copy.calendar.day(copy.calendar.weekdays[index] ?? "", formatDate(day), count)} onClick={() => onPick(day)} className={cn("my-1 flex h-12 flex-col items-center justify-center rounded-control text-small", index === picked ? "bg-ink text-white" : day === now ? "font-semibold text-brand-strong" : "text-ink")}>
                <span className={cn("text-meta", index === picked ? "text-white/80" : "text-ink-muted")}>{copy.calendar.weekdays[index]}</span>
                <span>{Number(day.slice(8))}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="grid shrink-0 border-b border-hairline" style={{ gridTemplateColumns: columns }}>
          <span />
          {days.map((day, index) => (
            <span key={day} className={cn("border-l border-hairline py-1.5 text-center text-meta", day === now ? "font-semibold text-brand-strong" : "text-ink-muted", index > 4 && "bg-surface-sunken")}>
              {copy.calendar.weekdays[index]} {Number(day.slice(8))}.
            </span>
          ))}
        </div>
      )}
      {bars.length > 0 && (
        <div className="grid shrink-0 gap-y-1 border-b border-hairline py-1" style={{ gridTemplateColumns: columns }}>
          {bars.flatMap((row, rowIndex) =>
            row.map((span) => (
              <button key={span.record.id} type="button" data-browse onClick={() => open(span.record)} title={span.record._title} className={cn("mx-0.5 flex min-w-0 items-center gap-1 rounded-inner px-1.5 py-0.5 text-left text-meta", tint(span.record))} style={{ ...paint?.(span.record), gridColumn: `${span.from + 2} / ${span.to + 3}`, gridRow: rowIndex + 1 }}>
                <WhoMark who={who(span.record)} />
                <span className="truncate">{span.record._title}</span>
              </button>
            )),
          )}
        </div>
      )}
      <div data-scrolls className="min-h-0 flex-1 overflow-y-auto">
        <div className="relative grid h-full" style={{ gridTemplateColumns: columns, minHeight: (last - first) * HOUR_PX }}>
          {Array.from({ length: last - first }, (_, index) => (
            <span key={index} aria-hidden className="pointer-events-none absolute right-0 left-0 border-t border-line-soft" style={{ top: at((first + index) * 60) }}>
              {index > 0 && <span className="absolute -top-2 left-0 w-12 pr-2 text-right text-[11px] text-ink-faint">{clock((first + index) * 60)}</span>}
            </span>
          ))}
          <span />
          {shown.map((day) => (
            <div key={days[day]} className={cn("relative border-l border-hairline", day > 4 && "bg-surface-sunken")}>
              {days[day] === localDay(moment) && nowAt >= first * 60 && nowAt <= last * 60 && <span aria-hidden className="absolute right-0 left-0 z-[2] h-0.5 bg-brand-strong" style={{ top: at(nowAt) }} />}
              {placed
                .filter((entry) => entry.day === day)
                .map((entry) => (
                  <WeekEntry key={entry.record.id} entry={entry} top={at(entry.from)} height={at(first * 60 + Math.max(entry.to, entry.from + SHORTEST_MINUTES) - entry.from)} tint={tint} paint={paint} open={open} who={who} />
                ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// An entry in its hours: whom it is with, what it is (on as many lines as it is long), and its time. A short one is a
// single line, its name before its time; beside two others the initials give their room to the name.
function WeekEntry({ entry, top, height, tint, paint, open, who }: { entry: Placed; top: string; height: string; tint: Drawing["tint"]; paint: Drawing["paint"]; open: Drawing["open"]; who: Drawing["who"] }) {
  const { record, column, columns } = entry;
  const short = entry.to - entry.from < 45;
  const hours = copy.calendar.hours(clock(entry.from), clock(entry.to));
  const mark = columns < 3 && <WhoMark who={who(record)} className="mr-1 inline-grid align-[-3px]" />;
  return (
    <button
      type="button"
      data-browse
      onClick={() => open(record)}
      title={`${hours} ${record._title}`}
      className={cn("absolute z-[1] flex min-w-0 overflow-hidden rounded-inner px-1.5 text-left text-meta leading-tight shadow-[0_0_0_1.5px_var(--color-surface-raised)]", short ? "items-center gap-1.5" : "flex-col gap-0.5 py-1", tint(record))}
      style={{ ...paint?.(record), top, height, left: `calc(${(column / columns) * 100}% + 2px)`, width: `calc(${100 / columns}% - 4px)` }}
    >
      <span className={cn("min-w-0 font-medium", short ? "max-w-full shrink-0 truncate" : "hyphens-auto [overflow-wrap:anywhere]")}>
        {mark}
        {record._title}
      </span>
      <span className="min-w-0 truncate opacity-80">{hours}</span>
    </button>
  );
}
