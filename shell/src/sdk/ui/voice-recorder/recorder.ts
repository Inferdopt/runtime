import { useEffect, useRef, useState } from "react";

// What a finished recording hands over: the audio as the browser recorded it, its type and how long it is.
export type Recording = { blob: Blob; mimeType: string; durationMs: number };

export type Phase = "ready" | "asking" | "recording" | "paused" | "done" | "error";
export type Problem = "no-microphone" | "denied" | "unsupported";

// Opus in WebM where the browser has it (Chrome, Firefox, Edge), AAC in MP4 in Safari; the first one it can wins.
const TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/ogg;codecs=opus"];
// how often the time and the level move on: calm, not every frame
const TICK_MS = 100;
// how many levels the meter can show at most, the newest last
export const HISTORY = 160;

const PROBLEMS: Record<string, Problem> = {
  NotAllowedError: "denied",
  SecurityError: "denied",
  NotFoundError: "no-microphone",
  OverconstrainedError: "no-microphone",
  NotReadableError: "no-microphone",
  AbortError: "no-microphone",
};

export const canRecord = () => typeof MediaRecorder !== "undefined" && typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
const typeOf = () => TYPES.find((type) => MediaRecorder.isTypeSupported?.(type)) ?? "";
const problemOf = (error: unknown): Problem => PROBLEMS[(error as { name?: string } | null)?.name ?? ""] ?? "unsupported";
const silence = () => Array<number>(HISTORY).fill(0);

// One take while it runs: the microphone, the recorder, the meter's ear and the clock.
type Take = {
  stream: MediaStream;
  recorder: MediaRecorder;
  context: AudioContext | null;
  analyser: AnalyserNode | null;
  samples: Uint8Array<ArrayBuffer>;
  chunks: Blob[];
  // milliseconds recorded before the last start or resume, and when that was (Date.now)
  before: number;
  since: number;
  timer: number;
  // false once discarded or left: then its audio goes nowhere
  keep: boolean;
};

// The loudness of the last moment between 0 and 1, from the wave the analyser heard.
function levelOf(take: Take): number {
  if (!take.analyser) return 0;
  take.analyser.getByteTimeDomainData(take.samples);
  let sum = 0;
  for (const sample of take.samples) sum += ((sample - 128) / 128) ** 2;
  return Math.min(1, Math.sqrt(Math.sqrt(sum / take.samples.length)) * 1.6);
}

const elapsedOf = (take: Take, running: boolean) => take.before + (running ? Date.now() - take.since : 0);

// What outlives a render: the running take, how many starts there were (so a microphone that arrives after a discard
// or after the component left is let go) and the address of the finished recording.
type Held = { take: Take | null; attempt: number; url: string | null };

function release(held: Held, current: Take) {
  window.clearInterval(current.timer);
  for (const track of current.stream.getTracks()) track.stop();
  void current.context?.close().catch(() => undefined);
  if (held.take === current) held.take = null;
}

// a running take ends without a trace, and a microphone still on its way is let go
function abandon(held: Held) {
  held.attempt++;
  const current = held.take;
  if (!current) return;
  current.keep = false;
  if (current.recorder.state !== "inactive") current.recorder.stop();
  release(held, current);
}

// Recording in the browser with getUserMedia and MediaRecorder, as a few phases and the deeds between them. Nothing
// leaves the browser: the finished recording goes to `onRecorded`. Tracks and the audio context close on stop, on
// discard and when the component goes.
export function useRecorder({ maxDurationMs, onRecorded, onDiscard }: { maxDurationMs: number; onRecorded?: (recording: Recording) => void; onDiscard?: () => void }) {
  const [phase, setPhase] = useState<Phase>(canRecord() ? "ready" : "error");
  const [problem, setProblem] = useState<Problem | null>(canRecord() ? null : "unsupported");
  const [elapsedMs, setElapsed] = useState(0);
  const [levels, setLevels] = useState(silence);
  const [recording, setRecording] = useState<(Recording & { url: string }) | null>(null);
  const held = useRef<Held>({ take: null, attempt: 0, url: null });
  const handlers = useRef({ onRecorded, onDiscard, maxDurationMs });
  useEffect(() => {
    handlers.current = { onRecorded, onDiscard, maxDurationMs };
  });

  const tick = () => {
    const current = held.current.take;
    if (!current) return;
    const elapsed = elapsedOf(current, true);
    setElapsed(elapsed);
    const level = levelOf(current);
    setLevels((old) => [...old.slice(1), level]);
    if (elapsed >= handlers.current.maxDurationMs) stop();
  };

  const run = (current: Take) => {
    current.since = Date.now();
    current.timer = window.setInterval(tick, TICK_MS);
  };

  const start = async () => {
    const mine = ++held.current.attempt;
    setProblem(null);
    setPhase("asking");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (error) {
      if (mine !== held.current.attempt) return;
      setProblem(problemOf(error));
      setPhase("error");
      return;
    }
    if (mine !== held.current.attempt) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    const type = typeOf();
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const context = typeof AudioContext === "undefined" ? null : new AudioContext();
    const analyser = context?.createAnalyser() ?? null;
    if (context && analyser) {
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
      void context.resume().catch(() => undefined);
    }
    const current: Take = { stream, recorder, context, analyser, samples: new Uint8Array(analyser?.fftSize ?? 0), chunks: [], before: 0, since: 0, timer: 0, keep: true };
    held.current.take = current;
    recorder.ondataavailable = (event) => {
      if (event.data.size) current.chunks.push(event.data);
    };
    recorder.onstop = () => {
      release(held.current, current);
      if (!current.keep) return;
      const mimeType = recorder.mimeType || type || current.chunks[0]?.type || "audio/webm";
      const blob = new Blob(current.chunks, { type: mimeType });
      const finished = { blob, mimeType, durationMs: current.before };
      held.current.url = URL.createObjectURL(blob);
      setRecording({ ...finished, url: held.current.url });
      setElapsed(current.before);
      setPhase("done");
      handlers.current.onRecorded?.(finished);
    };
    recorder.start(1000);
    setElapsed(0);
    setLevels(silence());
    setPhase("recording");
    run(current);
  };

  const pause = () => {
    const current = held.current.take;
    if (!current || current.recorder.state !== "recording") return;
    current.recorder.pause();
    window.clearInterval(current.timer);
    current.before = elapsedOf(current, true);
    setElapsed(current.before);
    setPhase("paused");
  };

  const resume = () => {
    const current = held.current.take;
    if (!current || current.recorder.state !== "paused") return;
    current.recorder.resume();
    run(current);
    setPhase("recording");
  };

  function stop() {
    const current = held.current.take;
    if (!current || current.recorder.state === "inactive") return;
    window.clearInterval(current.timer);
    current.before = Math.min(elapsedOf(current, current.recorder.state === "recording"), handlers.current.maxDurationMs);
    current.recorder.stop();
  }

  // a running take goes without a trace; a finished one is let go and the host is told
  const discard = () => {
    abandon(held.current);
    if (held.current.url) {
      URL.revokeObjectURL(held.current.url);
      held.current.url = null;
      handlers.current.onDiscard?.();
    }
    setRecording(null);
    setElapsed(0);
    setLevels(silence());
    setPhase(canRecord() ? "ready" : "error");
  };

  useEffect(() => {
    const kept = held.current;
    return () => {
      abandon(kept);
      if (kept.url) URL.revokeObjectURL(kept.url);
      kept.url = null;
    };
  }, []);

  return { phase, problem, elapsedMs, levels, recording, start, pause, resume, stop, discard };
}
