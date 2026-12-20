import { CircleAlert, FileSpreadsheet, FileType, LoaderCircle, Table, Upload, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { TEXT } from "../style";

// The upload of the platform's Unterlagen (the platform's frontend features/connectors/drop-field.tsx), ported 1:1 so a
// person sees it is the same upload: a white field with a hairline and a quiet field of dots, the upload mark in a
// small white tile in the middle, „Datei hierher ziehen“ under it and one grey line. The whole field is the button.
// Under the pointer the dots near it darken and, where the field has room, the formats it takes open in a ring around
// the mark; a file held over it turns border, mark and dots the blue of what takes a drop. One file, as an import
// reads one. Colours are the library's (tokens.css): the platform's brand blue is `--ui-ramp-4`, the module's accent.

export type DropFormat = "excel" | "csv" | "pdf";

const FORMATS: Record<DropFormat, [string, LucideIcon]> = {
  excel: ["Excel", FileSpreadsheet],
  csv: ["CSV", Table],
  pdf: ["PDF", FileType],
};

export type DropFieldProps = {
  // gets the file chosen or dropped. Without it the field is only drawn (a banner that takes the drop itself)
  onFile?: (file: File) => void;
  // what the chooser offers
  accept: string;
  // the formats that open around the mark under the pointer
  formats?: DropFormat[];
  // the words under the mark. Default „Datei hierher ziehen“
  title?: string;
  // the grey line under them: where the file lands („Landet in Prüftermine“)
  lead?: ReactNode;
  // the chooser's name („Datei auswählen“)
  label: string;
  // a file being read: its name stands under the field with a spinner
  busy?: { name: string; doing: string } | null;
  // what went wrong with the last file, in its place
  problem?: string | null;
  // one quiet thing in the lower right corner, as the Unterlagen have „Ordner“ there (an (i))
  corner?: ReactNode;
  // drawn as if a file were held over it (a banner taking the drop, the gallery)
  over?: boolean;
  // tile beside the words in one line, for a short field (a banner row)
  line?: boolean;
  // its shape in grey, nothing pressable
  ghost?: boolean;
  className?: string;
  style?: CSSProperties;
};

const FORMAT_CARD_WIDTH = 64;
const FORMAT_CARD_HEIGHT = 56;
const FORMAT_RING_PX = 104;
// Closer in, the cards would touch the upload mark: a field that small only lights up.
const FORMAT_RING_LEAST_PX = 72;
const FORMAT_INSET_PX = 16;
const FORMAT_DELAY_MS = 32;
const HEXAGON = Math.cos(Math.PI / 6);
const ICON_GAP_PX = 14;
const CLEAR_AROUND_CARDS_PX = 20;
const DOT_GAP = 18;
const SHADES = 10;
const IDLE_FRAME_MS = 80;
const RESTS_AFTER_MS = 20_000;
const POINTER_REACH = 140;
const FAR_AWAY = -10_000;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const INPUT_EVENTS = ["pointermove", "pointerdown", "keydown", "wheel", "scroll", "dragover"] as const;

type Field = { over: boolean; kick: number; ring: number; wake: () => void };

// The cards sit on a ring around the middle of the field; the radius shrinks until every card stays inside, and is 0
// when that leaves too little room.
function ringRadius(width: number, height: number): number {
  const across = width / 2 - FORMAT_CARD_WIDTH / 2 - FORMAT_INSET_PX;
  const down = (height / 2 - FORMAT_CARD_HEIGHT / 2 - FORMAT_INSET_PX) / HEXAGON;
  const radius = Math.min(FORMAT_RING_PX, across, down);
  return radius >= FORMAT_RING_LEAST_PX ? radius : 0;
}

// Costs nothing while nobody is there: twelve frames a second at rest, every frame only under the pointer, none after
// twenty quiet seconds. Draws nothing where the page cannot paint (tests).
export function DotField({ over, taken = 0, ring = 0 }: { over: boolean; taken?: number; ring?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const field = useRef<Field>({ over: false, kick: 0, ring: 0, wake: () => undefined });

  useEffect(() => {
    field.current.over = over;
    field.current.wake();
  }, [over]);

  useEffect(() => {
    field.current.ring = ring;
    field.current.wake();
  }, [ring]);

  useEffect(() => {
    if (taken === 0) return;
    field.current.kick = 1;
    field.current.wake();
  }, [taken]);

  useEffect(() => {
    const element = canvas.current;
    const host = element?.parentElement;
    if (!element || !host || typeof window.matchMedia !== "function" || typeof IntersectionObserver === "undefined") return;
    const context = element.getContext("2d");
    if (!context) return;
    const state = field.current;
    const still = window.matchMedia(REDUCED_MOTION).matches;
    const read = (name: string) => getComputedStyle(host).getPropertyValue(name).trim();
    const colors = { rest: read("--ui-line-strong"), pointer: read("--ui-ink"), system: read("--ui-ramp-4") };
    let width = 0;
    let height = 0;
    let dots: [number, number][] = [];
    let pointerX = FAR_AWAY;
    let pointerY = FAR_AWAY;
    let pointed = false;
    let pull = 0;
    let bloom = 0;
    let time = 0;
    let drawnAt = 0;
    let inputAt = performance.now();
    let frame = 0;
    let running = false;
    let seen = true;

    const paint = () => {
      context.clearRect(0, 0, width, height);
      const centerX = width / 2;
      const centerY = height / 2;
      const lean = still ? 0 : pull * 0.16 - state.kick * 0.22;
      // At rest the dots leave room for the words; open, exactly for the ring of cards.
      const ring = state.ring;
      const restX = Math.min(175, width * 0.3);
      const restY = Math.min(88, height * 0.3);
      const clearX = restX + ((ring ? ring + FORMAT_CARD_WIDTH / 2 + CLEAR_AROUND_CARDS_PX : restX) - restX) * bloom;
      const clearY = restY + ((ring ? ring * HEXAGON + FORMAT_CARD_HEIGHT / 2 + CLEAR_AROUND_CARDS_PX : restY) - restY) * bloom;
      const color = pull > 0.04 || state.kick > 0.04 ? colors.system : null;
      const shades = new Map<string, Path2D>();
      for (const [atX, atY] of dots) {
        const toCenterX = centerX - atX;
        const toCenterY = centerY - atY;
        const reach = lean * Math.min(1, 240 / (Math.hypot(toCenterX, toCenterY) || 1));
        const x = atX + toCenterX * reach;
        const y = atY + toCenterY * reach;
        const outside = ((x - centerX) / clearX) ** 2 + ((y - centerY) / clearY) ** 2 - 1;
        if (outside < 0) continue;
        const near = Math.max(0, 1 - Math.hypot(x - pointerX, y - pointerY) / POINTER_REACH);
        const wave = still ? 0.5 : Math.sin(time * 0.025 + atX * 0.016 + atY * 0.024) * 0.5 + 0.5;
        const alpha = Math.min(1, outside / 0.9) * Math.min(1, 0.38 + wave * 0.26 + near * 0.55 + pull * 0.25);
        const shade = `${color ?? (near > 0.12 ? colors.pointer : colors.rest)}|${Math.round(alpha * (SHADES - 1))}`;
        const path = shades.get(shade) ?? new Path2D();
        shades.set(shade, path);
        const radius = 0.85 + wave * 0.5 + near * 1.6 + pull * 0.5;
        path.moveTo(x + radius, y);
        path.arc(x, y, radius, 0, Math.PI * 2);
      }
      for (const [shade, path] of shades) {
        const [fill, level] = shade.split("|");
        context.globalAlpha = Number(level) / (SHADES - 1);
        context.fillStyle = fill ?? colors.rest;
        context.fill(path);
      }
      context.globalAlpha = 1;
    };

    const measure = () => {
      const box = host.getBoundingClientRect();
      const ratio = Math.min(1.5, window.devicePixelRatio || 1);
      width = box.width;
      height = box.height;
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      dots = [];
      for (let y = ((height % DOT_GAP) + DOT_GAP) / 2; y < height; y += DOT_GAP) {
        for (let x = ((width % DOT_GAP) + DOT_GAP) / 2; x < width; x += DOT_GAP) dots.push([x, y]);
      }
      paint();
    };

    const tick = (now: number) => {
      const lit = Number(pointed || state.over);
      const busy = lit === 1 || state.kick > 0.02 || Math.abs(pull - Number(state.over)) > 0.02 || Math.abs(bloom - lit) > 0.02;
      if (!busy && now - inputAt > RESTS_AFTER_MS) {
        running = false;
        return;
      }
      frame = window.requestAnimationFrame(tick);
      if (!seen || document.hidden || (!busy && now - drawnAt < IDLE_FRAME_MS)) return;
      const step = drawnAt ? Math.min(6, (now - drawnAt) / 16.7) : 1;
      drawnAt = now;
      time += step;
      pull += (Number(state.over) - pull) * Math.min(1, 0.09 * step);
      bloom += (lit - bloom) * Math.min(1, 0.1 * step);
      state.kick *= 0.93 ** step;
      paint();
    };

    const wake = () => {
      inputAt = performance.now();
      if (still) {
        pull = Number(state.over);
        paint();
        return;
      }
      if (running) return;
      running = true;
      frame = window.requestAnimationFrame(tick);
    };

    const point = (event: MouseEvent) => {
      const box = host.getBoundingClientRect();
      pointerX = event.clientX - box.left;
      pointerY = event.clientY - box.top;
    };
    const enter = () => {
      pointed = true;
    };
    const leave = () => {
      pointed = false;
      pointerX = FAR_AWAY;
      pointerY = FAR_AWAY;
    };

    const resized = new ResizeObserver(measure);
    const watched = new IntersectionObserver(([entry]) => {
      seen = entry?.isIntersecting ?? true;
    });
    resized.observe(host);
    watched.observe(host);
    measure();
    host.addEventListener("pointermove", point);
    host.addEventListener("dragover", point);
    host.addEventListener("pointerenter", enter);
    host.addEventListener("pointerleave", leave);
    for (const name of INPUT_EVENTS) window.addEventListener(name, wake, { passive: true, capture: true });
    state.wake = wake;
    wake();

    return () => {
      window.cancelAnimationFrame(frame);
      resized.disconnect();
      watched.disconnect();
      host.removeEventListener("pointermove", point);
      host.removeEventListener("dragover", point);
      host.removeEventListener("pointerenter", enter);
      host.removeEventListener("pointerleave", leave);
      for (const name of INPUT_EVENTS) window.removeEventListener(name, wake, { capture: true });
      state.wake = () => undefined;
    };
  }, []);

  return <canvas ref={canvas} aria-hidden className="pointer-events-none absolute inset-0 size-full" />;
}

// Six cards stand on the hexagon of the Unterlagen (the first upper right); fewer stand evenly around it, mirrored left
// and right.
function formatPlace(index: number, count: number, radius: number, open: boolean): string {
  const angle = (180 + index * 360) / count;
  if (open) return `translate(-50%, -50%) rotate(${angle}deg) translateY(-${radius}px) rotate(${-angle}deg)`;
  return `translate(-50%, -50%) rotate(${angle - 70}deg) translateY(-28px) rotate(${70 - angle}deg) scale(0.3)`;
}

// The upload mark in its white tile; blue while a file is held over it.
export function DropMark({ over, small = false, ghost = false }: { over: boolean; small?: boolean; ghost?: boolean }) {
  if (ghost) return <span aria-hidden className={cn("ui-ghost block shrink-0 rounded-card", small ? "size-10" : "size-12")} />;
  return (
    <span aria-hidden className={cn("relative grid shrink-0 place-items-center rounded-card border bg-(--ui-card) transition-colors duration-100", small ? "size-10" : "size-12", over ? "border-(--ui-ramp-4) text-(--ui-ramp-4)" : "border-(--ui-line) text-(--ui-ink)")}>
      <Upload className={small ? "size-5" : "size-6"} />
    </span>
  );
}

// Dragging a file over a box: whether one is held over it, and the handlers that take it (the first file).
export function useFileDrop(onFile: ((file: File) => void) | undefined) {
  const [dragging, setDragging] = useState(false);
  const handlers = onFile
    ? {
        onDragOver: (event: DragEvent) => {
          event.preventDefault();
          setDragging(true);
        },
        onDragLeave: (event: DragEvent) => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          setDragging(false);
        },
        onDrop: (event: DragEvent) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files[0];
          if (file) onFile(file);
        },
      }
    : {};
  return { dragging, handlers };
}

export function DropField({ onFile, accept, formats = ["excel", "csv"], title = "Datei hierher ziehen", lead, label, busy, problem, corner, over: shownOver = false, line = false, ghost = false, className, style }: DropFieldProps) {
  const [pointed, setPointed] = useState(false);
  const [taken, setTaken] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const take = onFile
    ? (file: File) => {
        setTaken((count) => count + 1);
        onFile(file);
      }
    : undefined;
  const drop = useFileDrop(ghost ? undefined : take);
  const over = !ghost && (drop.dragging || shownOver);
  const field = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState({ radius: 0, lift: 0 });
  // The ring opens around the middle of the field: the mark moves down there while the words below it make way.
  useLayoutEffect(() => {
    const box = field.current;
    const said = words.current;
    if (!box || !said || line) return;
    const measure = () => setRoom({ radius: ringRadius(box.clientWidth, box.clientHeight), lift: (said.offsetHeight + ICON_GAP_PX) / 2 });
    measure();
    const resized = new ResizeObserver(measure);
    for (const element of [box, said]) resized.observe(element);
    return () => resized.disconnect();
  }, [line]);
  const open = !ghost && (pointed || over) && room.radius > 0;
  const shown = formats.map((format) => FORMATS[format]);
  const pressable = Boolean(take) && !ghost;

  const face = line ? (
    <span className="pointer-events-none relative flex min-w-0 items-center gap-3.5 px-4">
      <DropMark over={over} small ghost={ghost} />
      <span className="flex min-w-0 flex-col items-start">
        {ghost ? <span className="ui-ghost-text inline-block w-40">&nbsp;</span> : <span className="truncate text-prose font-semibold text-(--ui-ink)">{title}</span>}
        {lead && !ghost && <span className={cn(TEXT, "truncate")}>{lead}</span>}
      </span>
    </span>
  ) : (
    <span className="pointer-events-none relative flex flex-col items-center gap-3.5 px-4">
      <span style={{ transform: open ? `translateY(${room.lift}px)` : undefined }} className={cn("relative grid size-12 place-items-center transition-transform ease-out motion-reduce:transition-none", open ? "duration-220" : "duration-160")}>
        {!ghost && (
          <span aria-hidden className="absolute top-1/2 left-1/2 size-0">
            {shown.map(([name, Icon], index) => (
              <span
                key={name}
                style={{ transform: formatPlace(index, shown.length, room.radius, open), transitionDelay: open ? `${index * FORMAT_DELAY_MS}ms` : undefined }}
                className={cn(
                  "absolute top-0 left-0 flex h-14 w-16 flex-col items-center justify-center gap-1 rounded-card border border-(--ui-line) bg-(--ui-card) text-(--ui-ink) transition-[transform,opacity] ease-out motion-reduce:transition-none",
                  open ? "opacity-100 duration-220" : "opacity-0 duration-160",
                )}
              >
                <Icon className="size-[18px]" />
                <span className="text-meta leading-none font-medium">{name}</span>
              </span>
            ))}
          </span>
        )}
        <DropMark over={over} ghost={ghost} />
      </span>
      <span ref={words} className={cn("flex flex-col items-center gap-1 text-center transition-[opacity,transform] motion-reduce:transition-none", open ? "translate-y-2.5 opacity-0 duration-160" : "delay-100 duration-220")}>
        {ghost ? <span className="ui-ghost-text inline-block w-44">&nbsp;</span> : <span className="text-prose font-semibold text-(--ui-ink)">{title}</span>}
        {lead && (ghost ? <span className="ui-ghost-text inline-block w-32 text-small">&nbsp;</span> : <span className={cn(TEXT, "max-w-[26rem] text-balance")}>{lead}</span>)}
      </span>
    </span>
  );

  const frame = cn(
    "relative grid w-full place-items-center overflow-hidden rounded-control border bg-(--ui-card) transition-colors duration-100",
    line ? "min-h-16" : "min-h-[180px]",
    over ? "border-(--ui-ramp-4)" : "border-(--ui-line)",
    pressable && !over && "hover:border-(--ui-line-strong)",
    className,
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <div className="relative flex min-h-0 flex-1 flex-col">
        {pressable ? (
          <div ref={field} className="flex min-h-0 flex-1 flex-col">
            <button
              type="button"
              onClick={() => input.current?.click()}
              {...drop.handlers}
              onPointerEnter={() => setPointed(true)}
              onPointerLeave={() => setPointed(false)}
              onFocus={() => setPointed(true)}
              onBlur={() => setPointed(false)}
              style={style}
              className={cn(frame, "flex-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ui-ramp-4)")}
            >
              <DotField over={over} taken={taken} ring={room.radius} />
              {face}
            </button>
          </div>
        ) : (
          <div ref={field} aria-hidden={ghost || undefined} style={style} className={cn(frame, "flex-1")}>
            {!ghost && <DotField over={over} taken={taken} ring={room.radius} />}
            {face}
          </div>
        )}
        {corner && !ghost && <span className={cn("absolute right-3 bottom-2.5 flex items-center transition-opacity duration-100", over && "pointer-events-none opacity-0")}>{corner}</span>}
        {pressable && (
          <input
            ref={input}
            type="file"
            accept={accept}
            hidden
            aria-label={label}
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              event.target.value = "";
              if (chosen) take?.(chosen);
            }}
          />
        )}
      </div>
      {busy && (
        <p aria-live="polite" className="flex min-h-11 items-center gap-3 px-3 text-body text-(--ui-ramp-4)">
          <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />
          <span className="min-w-0 truncate">{busy.name}</span>
          <span className="shrink-0 text-small text-(--ui-muted)">{busy.doing}</span>
        </p>
      )}
      {problem && !busy && (
        <p role="alert" className="flex min-h-11 items-start gap-3 px-3 py-2.5 text-body text-(--ui-bad)">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0">{problem}</span>
        </p>
      )}
    </div>
  );
}
