import { ArrowUpRight, Check, Link2 } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { initialsOf } from "../../../ui/Avatar";
import { textWidth, wordLines } from "./lines";
import { FACE as FACE_LOOK, PILL, TONES } from "./look";
import { anchorOf, Tip, type Anchor } from "./Popover";
import type { Person, TableColumn, Tone } from "./types";
import { isEmpty, listOf, numberKind, numericOf, optionLabel, textOf, toneOf, typeOf, formatNumberValue } from "./values";

// How a value looks in its cell, after the shell's list (TableCells.tsx and ListScreen.tsx, proto/workshop-overhaul,
// 9./10.12.): a status as a soft pill in its tone, labels as grey pills, a linked entry as a chip with the link mark,
// people with a round face of initials (only people have one), a yes as a blue tick, amounts right aligned. No word is
// cut: text runs onto a second line between whole words and past it ends after its last whole word with „…“. A cell
// never shows more than its width holds and never grows taller: several values stand as many as fit, then „+N“; the
// whole value floats under the cell while the pointer is on it or the cell is the chosen one (Whole).

// the cell's type sizes (look.ts): values 14 px (the body size), the first column 500, a chip 13 px, a pill 12 px 500
export const CELL_PX = 14;
export const CHIP_PX = 13;
export const PILL_PX = 12;
// a pill's 8 px either side, the gap between pills
export const PILL_PAD = 16;
export const PILL_GAP = 4;
// a chip: 4 px, the link mark 14, the gap 6, 8 px after the words
export const CHIP_EXTRA = 32;
// a face: 20 px and the gap 6
export const FACE = 26;
// faces of several people overlap by 6 px; at most three stand, the rest is „+N“
const FACE_PX = 20;
const OVERLAP = 4;
const STACK = 3;
// „+N“ after pills, chips or faces: 12 px words and the 6 px before them (the row's 4 px gap and its own 2)
const PLUS_PX = 12;
const plusWidth = (rest: number) => (rest ? textWidth(`+${rest}`, PLUS_PX) + 6 : 0);
// the width of a stack of `count` faces
export const stackWidth = (count: number) => FACE_PX + (Math.min(STACK, count) - 1) * (FACE_PX - OVERLAP) + plusWidth(Math.max(0, count - STACK));

type Room = { room: number };

// True for the cell under the keys while the table has the focus and one cell is chosen: what it had no room for
// shows as it does under the pointer.
export const ActiveCell = createContext(false);
// how long the pointer rests before the whole value shows, so passing over a row stays calm
const REST_MS = 400;

// What a cell holds beyond its width: under the pointer or on the chosen cell, after a short rest, the whole value floats
// under the cell. It goes when the pointer leaves, on a press and when anything scrolls; on the chosen cell it comes back
// after the next rest where the cell then stands.
function Whole({ cut, full, children }: { cut: boolean; full: () => ReactNode; children: ReactNode }) {
  const own = useRef<HTMLSpanElement>(null);
  const active = useContext(ActiveCell);
  const [pointed, setPointed] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const wanted = cut && (pointed || active);
  useEffect(() => {
    if (!wanted) return;
    let timer = 0;
    const wait = () => {
      timer = window.setTimeout(() => {
        const element = own.current;
        const cell = element?.closest('[role="gridcell"]') ?? element;
        if (element && cell) setAnchor({ ...anchorOf(cell), left: element.getBoundingClientRect().left - 12 });
      }, REST_MS);
    };
    const away = () => {
      window.clearTimeout(timer);
      setAnchor(null);
    };
    const scrolled = () => {
      away();
      if (active) wait();
    };
    wait();
    document.addEventListener("scroll", scrolled, true);
    document.addEventListener("pointerdown", away, true);
    return () => {
      away();
      document.removeEventListener("scroll", scrolled, true);
      document.removeEventListener("pointerdown", away, true);
    };
  }, [wanted, active]);
  if (!cut) return children;
  return (
    <span ref={own} data-cut="" className="inline-flex max-w-full min-w-0 items-center" onMouseEnter={(event) => setPointed(event.buttons === 0)} onMouseLeave={() => setPointed(false)}>
      {children}
      {wanted && anchor && <Tip anchor={anchor}>{full()}</Tip>}
    </span>
  );
}

export function CellValue({ value, column, first, onOpen, room }: { value: unknown; column: TableColumn; first: boolean; onOpen?: () => void } & Room) {
  if (first) return <Lead value={value} column={column} onOpen={onOpen} room={room} />;
  if (isEmpty(value) && typeOf(column) !== "check") return null;
  const type = typeOf(column);
  const kind = numberKind(column);
  if (kind) {
    const number = numericOf(value);
    if (number === null) return null;
    const text = formatNumberValue(kind, number, column);
    return (
      <Whole cut={textWidth(text, CELL_PX, 400, true) > room + 1} full={() => text}>
        <span className="min-w-0 truncate">{text}</span>
      </Whole>
    );
  }
  const named = (item: string) => {
    const option = column.options?.find((candidate) => candidate.value === item);
    return option ? optionLabel(option) : item;
  };
  switch (type) {
    case "status": {
      const word = named(String(value));
      return (
        <Whole cut={textWidth(word, PILL_PX, 500) + PILL_PAD > room + 1} full={() => word}>
          <Pill tone={toneOf(column, String(value))} shrink>
            {word}
          </Pill>
        </Whole>
      );
    }
    case "labels":
      return <Pills words={listOf(value).map(named)} room={room} />;
    case "person":
      return <People ids={listOf(value)} people={column.people ?? []} room={room} />;
    case "check":
      return <CheckMark checked={Boolean(value)} />;
    case "link":
      return <Chips titles={listOf(value).map((id) => column.targets?.find((target) => target.id === id)?.title ?? id)} room={room} />;
    case "email":
    case "phone":
    case "url":
      return <Reach value={String(value)} type={type} room={room} />;
    default:
      return <Words text={textOf(value, column)} room={room} />;
  }
}

// A text on at most `lines` lines of `room` px, broken between whole words; cut, its whole text floats under the cell.
export function Words({ text, room, lines = 2, px = CELL_PX, weight = 400, tight = 1.3 }: { text: string; room: number; lines?: number; px?: number; weight?: number; tight?: number }) {
  const fit = wordLines(text, Math.max(8, room) + 1, (piece) => textWidth(piece, px, weight), lines);
  return (
    <Whole cut={fit.cut} full={() => text}>
      <span className="block min-w-0 overflow-hidden" style={fit.lines.length > 1 ? { lineHeight: tight } : undefined}>
        {fit.lines.map((line, at) => (
          <span key={at} className="block whitespace-nowrap">
            {line}
          </span>
        ))}
      </span>
    </Whole>
  );
}

// How many of `widths` stand whole in `room` side by side, `gap` apart, leaving room for „+N“ after them; at least one.
function fitting(widths: number[], room: number, gap: number): number {
  let used = 0;
  for (const [index, width] of widths.entries()) {
    const next = used + (index ? gap : 0) + width;
    if (next + plusWidth(widths.length - index - 1) > room + 1) return Math.max(1, index);
    used = next;
  }
  return widths.length;
}

// „+2“ after what stands, for what does not
const Plus = ({ rest }: { rest: number }) => (rest ? <span className="ml-0.5 flex-none text-meta text-(--ui-muted) tabular-nums">{`+${rest}`}</span> : null);

// The first column names the row in ink; a click on the name opens the entry (and also chooses the cell).
function Lead({ value, column, onOpen, room }: { value: unknown; column: TableColumn; onOpen?: () => void } & Room) {
  const text = textOf(value, column);
  if (!text) return null;
  const person = typeOf(column) === "person";
  const words = <Words text={text} room={room - (person ? FACE : 0)} weight={500} />;
  return (
    <span className="inline-flex min-w-0 items-center gap-2.5">
      {person && <Avatar name={text} />}
      {onOpen ? (
        <button
          type="button"
          className="min-w-0 cursor-pointer rounded-[2px] p-0 text-left hover:text-(--ui-ramp-4)"
          tabIndex={-1}
          onClick={(event) => {
            event.stopPropagation();
            onOpen();
          }}
        >
          {words}
        </button>
      ) : (
        <span className="min-w-0">{words}</span>
      )}
    </span>
  );
}

// A state in words on a soft tint of its tone, 6 px corners; it never shrinks below its words, but where it must
// (`shrink`, a cell narrower than one pill) and then ends with „…“.
export function Pill({ tone, children, shrink = false }: { tone: Tone; children: string; shrink?: boolean }) {
  return <span className={cn(PILL, TONES[tone], shrink && "max-w-full min-w-0 flex-shrink")}>{shrink ? <span className="min-w-0 truncate">{children}</span> : children}</span>;
}

// Grey pills side by side, as many as stand whole; the rest as „+2“, all of them under the pointer.
function Pills({ words, room }: { words: string[]; room: number }) {
  const shown = fitting(
    words.map((word) => textWidth(word, PILL_PX, 500) + PILL_PAD),
    room,
    PILL_GAP,
  );
  const cut = shown < words.length || textWidth(words[0] ?? "", PILL_PX, 500) + PILL_PAD > room + 1;
  return (
    <Whole
      cut={cut}
      full={() => (
        <span className="flex flex-wrap gap-1">
          {words.map((word, index) => (
            <Pill key={index} tone="gray">
              {word}
            </Pill>
          ))}
        </span>
      )}
    >
      <span className="inline-flex max-w-full min-w-0 items-center gap-1">
        {words.slice(0, shown).map((word, index) => (
          <Pill key={index} tone="gray" shrink>
            {word}
          </Pill>
        ))}
        <Plus rest={words.length - shown} />
      </span>
    </Whole>
  );
}

const LINKED = "box-border inline-flex min-h-[26px] max-w-full min-w-0 items-center gap-1.5 rounded-inner bg-(--ui-tint)/70 py-0.5 pr-2 pl-1 text-small text-(--ui-ink)";
const LinkMark = () => <Link2 className="flex-none text-(--ui-muted)" size={14} strokeWidth={2} aria-hidden />;

// Entries another one points at, as chips with the mark of a link: one with its title on up to two lines between its
// words, several on one line each, as many as stand, then „+N“.
function Chips({ titles, room }: { titles: string[]; room: number }) {
  if (titles.length === 1)
    return (
      <span className={LINKED}>
        <LinkMark />
        <Words text={titles[0] as string} room={room - CHIP_EXTRA} px={CHIP_PX} tight={1.25} />
      </span>
    );
  const widths = titles.map((title) => textWidth(title, CHIP_PX) + CHIP_EXTRA);
  const shown = fitting(widths, room, PILL_GAP);
  return (
    <Whole
      cut={shown < titles.length || (widths[0] ?? 0) > room + 1}
      full={() => (
        <span className="flex flex-col gap-1">
          {titles.map((title, index) => (
            <span key={index} className="inline-flex items-center gap-1.5 text-(--ui-ink)">
              <LinkMark />
              {title}
            </span>
          ))}
        </span>
      )}
    >
      <span className="inline-flex max-w-full min-w-0 items-center gap-1">
        {titles.slice(0, shown).map((title, index) => (
          <span key={index} className={cn(LINKED, "flex-shrink")}>
            <LinkMark />
            <span className="min-w-0 truncate">{title}</span>
          </span>
        ))}
        <Plus rest={titles.length - shown} />
      </span>
    </Whole>
  );
}

// A person's face: initials on a soft grey circle with a soft ring. `layer` keeps the first of a stack on top.
export function Avatar({ name, layer }: { name: string; layer?: number }) {
  return (
    <span className={FACE_LOOK} aria-hidden style={layer ? { position: "relative", zIndex: layer } : undefined}>
      {initialsOf(name)}
    </span>
  );
}

// One person with the name, several as a stack of at most three faces, then „+N“, with their first names only where
// they all stand on the line. Every name floats under the cell where one is missing.
function People({ ids, people, room }: { ids: string[]; people: Person[] } & Room) {
  const named = ids.map((id) => people.find((person) => person.id === id) ?? { id, name: id });
  if (named.length === 1) {
    const person = named[0] as Person;
    // too narrow for a word beside the face: the face alone
    const words = room - FACE >= 24;
    return (
      <Whole cut={!words} full={() => person.name}>
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Avatar name={person.name} />
          {words && <Words text={person.name} room={room - FACE} />}
        </span>
      </Whole>
    );
  }
  let faces = Math.min(STACK, named.length);
  const facesWidth = (count: number) => FACE_PX + (count - 1) * (FACE_PX - OVERLAP) + plusWidth(named.length - count);
  while (faces > 1 && facesWidth(faces) > room + 1) faces -= 1;
  const rest = named.length - faces;
  const firstNames = named.map((person) => person.name.split(/\s+/)[0]).join(", ");
  const withNames = !rest && facesWidth(faces) + 6 + textWidth(firstNames, CELL_PX) <= room + 1;
  return (
    <Whole
      cut={!withNames}
      full={() => (
        <span className="flex flex-wrap gap-x-3 gap-y-1.5">
          {named.map((person) => (
            <span key={person.id} className="inline-flex items-center gap-1.5 whitespace-nowrap text-(--ui-ink)">
              <Avatar name={person.name} />
              {person.name}
            </span>
          ))}
        </span>
      )}
    >
      <span className="inline-flex min-w-0 items-center gap-1">
        {/* its own layer: the faces' order stays inside the cell, never above the pinned column or the header */}
        <span className="isolate inline-flex flex-none">
          {named.slice(0, faces).map((person, index) => (
            <span key={person.id} className={cn("inline-flex rounded-full shadow-[0_0_0_1.5px_var(--ui-card)]", index > 0 && "-ml-1")}>
              <Avatar name={person.name} layer={STACK + 1 - index} />
            </span>
          ))}
        </span>
        <Plus rest={rest} />
        {withNames && <span className="ml-0.5 min-w-0 truncate">{firstNames}</span>}
      </span>
    </Whole>
  );
}

// A yes is a blue tick; a no is empty, with a quiet box to tick where the cell can be changed (its `data-can`), shown
// under the pointer or when the cell is chosen.
export function CheckMark({ checked, size = 16 }: { checked: boolean; size?: number }) {
  return (
    <span
      data-check=""
      className={cn(
        "box-border inline-grid size-4 flex-none place-items-center rounded-[4px] text-(--ui-ramp-4)",
        !checked && "in-data-[can]:group-hover/row:shadow-[inset_0_0_0_1.5px_var(--ui-line)] in-data-[can=ranged]:shadow-[inset_0_0_0_1.5px_var(--ui-line)]",
      )}
      role="img"
      aria-label={checked ? "ja" : "nein"}
    >
      {checked && <Check size={size} strokeWidth={2.25} aria-hidden />}
    </span>
  );
}

const HREF = { email: (value: string) => `mailto:${value}`, phone: (value: string) => `tel:${value.replace(/[^\d+]/g, "")}`, url: (value: string) => value };

// An address or a number: plain in the cell, a small arrow to open it while the pointer is on the row. A link is
// in the link colour and opens by a click on it, without opening the row.
function Reach({ value, type, room }: { value: string; type: "email" | "phone" | "url" } & Room) {
  const shown = type === "url" ? value.replace(/^https?:\/\//, "").replace(/\/$/, "") : value;
  if (type === "url")
    return (
      <a href={value} target="_blank" rel="noreferrer" className="min-w-0 truncate text-brand-strong underline decoration-brand-strong/30 underline-offset-4 hover:text-navy" onClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
        {shown}
      </a>
    );
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <Words text={shown} room={room - 18} />
      <a
        href={HREF[type](value)}
        rel="noreferrer"
        tabIndex={-1}
        aria-label={`${shown} öffnen`}
        className="hidden flex-none text-(--ui-ramp-4) group-hover/row:inline-grid"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden />
      </a>
    </span>
  );
}
