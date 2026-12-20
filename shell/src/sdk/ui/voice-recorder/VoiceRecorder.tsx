import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { cn } from "../../../ui/cn";
import { useGhost } from "../basics";
import { Banner } from "../banner/Banner";
import { Button } from "../button/Button";
import { Card } from "../Card";
import { Confirm } from "../confirm/Confirm";
import { useBox } from "../plot/plot";
import { TEXT } from "../style";
import { Text } from "../text/Text";
import { HISTORY, useRecorder, type Phase, type Problem, type Recording } from "./recorder";

export type { Recording as VoiceRecording } from "./recorder";

export type VoiceRecorderProps = {
  // one to four words („Notiz zum Besuch“). Default: „Sprachnotiz“
  title?: string;
  // what happens with the recording (where it is kept, who hears it): behind the (i)
  info?: string;
  // gets the recording after „Stopp“: the audio, its type (webm/opus, in Safari mp4) and its length; the app keeps it
  // with `useUpload`, this part sends nothing anywhere
  onRecorded?: (recording: Recording) => void;
  // a finished recording was thrown away („Verwerfen“): the app forgets what `onRecorded` gave it
  onDiscard?: () => void;
  // the longest take; it stops by itself there, and in its last minute the time left shows. Default: 30 minutes
  maxDurationMs?: number;
  // what was said, as the app's transcription delivers it; shown quietly under the recording
  transcript?: string;
  // the app's transcription is still writing
  transcribing?: boolean;
  // its shape in grey, nothing pressable
  ghost?: boolean;
};

const MINUTE = 60_000;
const SKIP_MS = 5_000;

const STATEMENTS: Record<Exclude<Phase, "recording" | "done">, string> = {
  ready: "Bereit",
  asking: "Wartet auf dein Mikrofon",
  paused: "Pausiert",
  error: "Geht gerade nicht",
};

const HELP: Record<Problem, { lead: string; text: string; again: boolean }> = {
  "no-microphone": { lead: "Kein Mikrofon gefunden.", text: "Schließ eins an oder schau, ob ein anderes Programm es gerade nutzt.", again: true },
  denied: { lead: "Kein Zugriff aufs Mikrofon.", text: "Erlaub es über das Schloss neben der Adresse und versuch es noch mal.", again: true },
  unsupported: { lead: "Hier geht keine Aufnahme.", text: "Öffne die Seite in einem aktuellen Chrome, Edge, Firefox oder Safari.", again: false },
};

// the ghost's bars: a fixed, quiet pattern
const GHOST_LEVELS = Array.from({ length: HISTORY }, (_, at) => 0.25 + 0.35 * Math.abs(Math.sin(at * 0.7)));
// a bar and its gap, so a wide card shows more of the past instead of sparse dots
const BAR_STEP_PX = 9;
const FEWEST_BARS = 12;
const FIRST_BARS = 32;

// 0:07, 12:40, 1:02:05
export function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const [hours, minutes, rest] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  const two = (part: number) => String(part).padStart(2, "0");
  return hours ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`;
}

// Records speech in the browser: a calm level meter and the running time while it records, Pause, Weiter, Stopp and
// Verwerfen, then the recording to listen to. The audio stays in the browser until `onRecorded` hands it to the app.
export function VoiceRecorder({ title = "Sprachnotiz", info, onRecorded, onDiscard, maxDurationMs = 30 * MINUTE, transcript, transcribing = false, ghost: asked }: VoiceRecorderProps) {
  const ghost = useGhost(asked);
  const recorder = useRecorder({ maxDurationMs, onRecorded, onDiscard });
  const { phase, problem, elapsedMs, levels, recording } = recorder;
  const playback = usePlayback(recording?.url, recording?.durationMs ?? 0);
  const shown = ghost ? "ghost" : phase;
  const running = shown === "recording" || shown === "paused";
  const left = maxDurationMs - elapsedMs;
  const help = problem && HELP[problem];
  const statement =
    phase === "recording" ? (
      <span className="inline-flex items-center gap-1.5 text-(--ui-bad-text)">
        <span aria-hidden className="size-2 rounded-full bg-(--ui-bad)" />
        Nimmt auf
      </span>
    ) : phase === "done" ? (
      `Aufgenommen · ${clock(recording?.durationMs ?? 0)}`
    ) : (
      STATEMENTS[phase]
    );
  const discard = (running || shown === "done") && <Confirm trigger="Verwerfen" variant="quiet" icon="trash-2" title="Aufnahme verwerfen?" text="Sie ist danach weg." onConfirm={recorder.discard} />;
  return (
    <Card title={title} info={info} ghost={ghost} action={discard || undefined} statement={<span aria-live="polite">{statement}</span>}>
      <div className="flex flex-col gap-4">
        {help && shown === "error" ? (
          <Banner tone="warning" lead={help.lead} text={help.text} />
        ) : (
          <div className="flex h-12 items-center gap-4">
            {shown === "done" ? <Track playback={playback} /> : <Meter levels={ghost ? GHOST_LEVELS : levels} look={ghost ? "ghost" : phase === "recording" ? "live" : phase === "paused" ? "held" : "still"} />}
            <span className="flex shrink-0 items-baseline gap-2">
              {running && left <= MINUTE && <span className={TEXT}>{`noch ${clock(left + 999)}`}</span>}
              {shown === "done" ? (
                <span className="text-body text-(--ui-ink) tabular-nums">
                  {clock(playback.atMs)}
                  <span className="text-(--ui-muted)">{` / ${clock(playback.durationMs)}`}</span>
                </span>
              ) : (
                <span role="timer" aria-label="Aufnahmezeit" className={cn("text-body text-(--ui-ink) tabular-nums", ghost && "ui-ghost-text")}>
                  {clock(elapsedMs)}
                </span>
              )}
            </span>
          </div>
        )}
        <div className={cn("flex min-h-9 flex-wrap items-center gap-2", shown === "error" && !help?.again && "hidden")}>
          {(shown === "ready" || shown === "asking" || shown === "ghost") && <Button label="Aufnehmen" variant="primary" icon="mic" busy={phase === "asking"} onClick={() => void recorder.start()} />}
          {running && <Button label="Stopp" variant="primary" icon="square" onClick={recorder.stop} />}
          {shown === "recording" && <Button label="Pause" icon="pause" onClick={recorder.pause} />}
          {shown === "paused" && <Button label="Weiter" icon="mic" onClick={recorder.resume} />}
          {shown === "done" && <Button label={playback.playing ? "Anhalten" : "Abspielen"} icon={playback.playing ? "pause" : "play"} onClick={playback.toggle} />}
          {shown === "error" && help?.again && <Button label="Noch mal versuchen" icon="rotate-ccw" onClick={() => void recorder.start()} />}
        </div>
        {(transcript || transcribing) && (
          <div className="border-t border-(--ui-line-soft) pt-3">{transcript ? <Text>{transcript}</Text> : <Text tone="quiet">Schreibt mit …</Text>}</div>
        )}
      </div>
    </Card>
  );
}

// The loudness of the last few seconds as bars, the newest on the right: ink while it records, grey when held.
function Meter({ levels, look }: { levels: number[]; look: "live" | "held" | "still" | "ghost" }) {
  const colour = { live: "bg-(--ui-ink)", held: "bg-(--ui-muted)", still: "bg-(--ui-line-strong)", ghost: "ui-ghost" }[look];
  const { box, width } = useBox<HTMLDivElement>();
  const count = width ? Math.min(Math.max(Math.floor(width / BAR_STEP_PX), FEWEST_BARS), HISTORY) : FIRST_BARS;
  return (
    <div ref={box} aria-hidden className="flex h-10 min-w-0 flex-1 items-center justify-between gap-0.5">
      {levels.slice(-count).map((level, at) => (
        <span key={at} className={cn("h-full w-1 rounded-full transition-transform duration-100 ease-out", colour)} style={{ transform: `scaleY(${Math.max(0.1, level)})` }} />
      ))}
    </div>
  );
}

type Playback = ReturnType<typeof usePlayback>;

// Listening to the finished recording. Its length is the one measured while recording, as Chrome's WebM has none
// until it has played through.
function usePlayback(url: string | undefined, durationMs: number) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [atMs, setAt] = useState(0);
  useEffect(() => {
    if (!url) return;
    const sound = new Audio(url);
    sound.preload = "metadata";
    const moved = () => setAt(Math.min(sound.currentTime * 1000, durationMs));
    const ended = () => {
      setPlaying(false);
      setAt(0);
    };
    const held = () => setPlaying(false);
    sound.addEventListener("timeupdate", moved);
    sound.addEventListener("ended", ended);
    sound.addEventListener("pause", held);
    audio.current = sound;
    return () => {
      sound.pause();
      sound.removeEventListener("timeupdate", moved);
      sound.removeEventListener("ended", ended);
      sound.removeEventListener("pause", held);
      sound.removeAttribute("src");
      audio.current = null;
      setPlaying(false);
      setAt(0);
    };
  }, [url, durationMs]);

  const toggle = () => {
    const sound = audio.current;
    if (!sound) return;
    if (!sound.paused) return sound.pause();
    setPlaying(true);
    sound.play().catch(() => setPlaying(false));
  };
  const seekTo = (ms: number) => {
    const target = Math.min(Math.max(ms, 0), durationMs);
    if (audio.current) audio.current.currentTime = target / 1000;
    setAt(target);
  };
  return { playing, atMs, durationMs, toggle, seekTo };
}

// Where the playback stands; a click or the arrow keys move it.
function Track({ playback: { atMs, durationMs, seekTo } }: { playback: Playback }) {
  const seekByPointer = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width) seekTo(((event.clientX - box.left) / box.width) * durationMs);
  };
  const seekByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -SKIP_MS, ArrowRight: SKIP_MS, Home: -durationMs, End: durationMs }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    seekTo(atMs + step);
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Stelle in der Aufnahme"
      aria-valuemin={0}
      aria-valuemax={Math.round(durationMs / 1000)}
      aria-valuenow={Math.round(atMs / 1000)}
      aria-valuetext={`${clock(atMs)} von ${clock(durationMs)}`}
      onClick={seekByPointer}
      onKeyDown={seekByKey}
      className="relative h-10 min-w-0 flex-1 cursor-pointer rounded-control focus-visible:outline-2 focus-visible:outline-brand-strong"
    >
      <span className="absolute inset-x-0 top-1/2 -mt-0.5 h-1 rounded-full bg-(--ui-line)" />
      <span className="absolute inset-x-0 top-1/2 -mt-0.5 h-1 origin-left rounded-full bg-(--ui-ink) transition-transform duration-200 ease-linear" style={{ transform: `scaleX(${durationMs ? atMs / durationMs : 0})` }} />
    </div>
  );
}
