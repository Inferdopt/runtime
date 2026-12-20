// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Recording } from "./recorder";
import { VoiceRecorder } from "./VoiceRecorder";

// The browser's microphone, recorder and audio context as small stand-ins that remember what was done to them.
const track = { stop: vi.fn() };
const stream = { getTracks: () => [track] };
const contexts: { close: ReturnType<typeof vi.fn> }[] = [];
let supported = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];

class FakeRecorder {
  static isTypeSupported = (type: string) => supported.includes(type);
  state: RecordingState = "inactive";
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? "";
  }
  start() {
    this.state = "recording";
  }
  pause() {
    this.state = "paused";
  }
  resume() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["voice"], { type: this.mimeType }) });
    this.onstop?.();
  }
}

class FakeContext {
  close = vi.fn(async () => undefined);
  resume = async () => undefined;
  constructor() {
    contexts.push(this);
  }
  createAnalyser() {
    return { fftSize: 0, getByteTimeDomainData: (samples: Uint8Array) => samples.fill(200) };
  }
  createMediaStreamSource() {
    return { connect: () => undefined };
  }
}

const getUserMedia = vi.fn<() => Promise<unknown>>();

beforeEach(() => {
  vi.useFakeTimers();
  supported = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  contexts.length = 0;
  track.stop.mockClear();
  getUserMedia.mockReset().mockResolvedValue(stream);
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("AudioContext", FakeContext);
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  URL.createObjectURL = vi.fn(() => "blob:take");
  URL.revokeObjectURL = vi.fn();
  HTMLMediaElement.prototype.pause = () => undefined;
  HTMLMediaElement.prototype.play = async () => undefined;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getAllByRole("button", { name }).at(-1) as HTMLElement);
  });
};
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const said = () => screen.getByRole("region").querySelector("[aria-live]")?.textContent;
// „Verwerfen“, then „Verwerfen“ again in the dialog that asks
const discard = async () => {
  await press("Verwerfen");
  await press("Verwerfen");
};

describe("the voice recorder", () => {
  it("records, holds, goes on and hands the recording over on stop", async () => {
    const recorded: Recording[] = [];
    render(<VoiceRecorder onRecorded={(recording) => recorded.push(recording)} />);
    expect(said()).toBe("Bereit");
    await press("Aufnehmen");
    expect(said()).toBe("Nimmt auf");
    await wait(3000);
    expect(screen.getByRole("timer").textContent).toBe("0:03");
    await press("Pause");
    expect(said()).toBe("Pausiert");
    await wait(5000);
    expect(screen.getByRole("timer").textContent).toBe("0:03");
    await press("Weiter");
    await wait(2000);
    await press("Stopp");
    expect(said()).toBe("Aufgenommen · 0:05");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ mimeType: "audio/webm;codecs=opus", durationMs: 5000 });
    expect(recorded[0]?.blob.size).toBeGreaterThan(0);
    expect(track.stop).toHaveBeenCalled();
    expect(contexts[0]?.close).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Abspielen" })).toBeTruthy();
    const position = screen.getByRole("slider", { name: "Stelle in der Aufnahme" });
    expect(position.getAttribute("aria-valuetext")).toBe("0:00 von 0:05");
    fireEvent.keyDown(position, { key: "ArrowRight" });
    expect(position.getAttribute("aria-valuetext")).toBe("0:05 von 0:05");
    await press("Abspielen");
    expect(screen.getByRole("button", { name: "Anhalten" })).toBeTruthy();
  });

  it("records mp4 where the browser has no webm (Safari)", async () => {
    supported = ["audio/mp4"];
    const recorded: Recording[] = [];
    render(<VoiceRecorder onRecorded={(recording) => recorded.push(recording)} />);
    await press("Aufnehmen");
    await press("Stopp");
    expect(recorded[0]?.mimeType).toBe("audio/mp4");
  });

  it("throws a running take away after asking, without handing anything over", async () => {
    const onRecorded = vi.fn();
    render(<VoiceRecorder onRecorded={onRecorded} />);
    await press("Aufnehmen");
    await wait(2000);
    await discard();
    expect(said()).toBe("Bereit");
    expect(onRecorded).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
    expect(contexts[0]?.close).toHaveBeenCalled();
  });

  it("tells the app when a finished recording is thrown away", async () => {
    const onDiscard = vi.fn();
    render(<VoiceRecorder onDiscard={onDiscard} />);
    await press("Aufnehmen");
    await press("Stopp");
    await discard();
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:take");
    expect(said()).toBe("Bereit");
  });

  it("stops by itself at the longest take and shows the time left in the last minute", async () => {
    const onRecorded = vi.fn();
    render(<VoiceRecorder maxDurationMs={90_000} onRecorded={onRecorded} />);
    await press("Aufnehmen");
    await wait(20_000);
    expect(screen.queryByText(/^noch/)).toBeNull();
    await wait(40_000);
    expect(screen.getByText("noch 0:30")).toBeTruthy();
    await wait(31_000);
    expect(onRecorded).toHaveBeenCalledWith(expect.objectContaining({ durationMs: 90_000 }));
  });

  it("closes microphone and audio context when it goes mid-take, and hands nothing over", async () => {
    const onRecorded = vi.fn();
    const { unmount } = render(<VoiceRecorder onRecorded={onRecorded} />);
    await press("Aufnehmen");
    unmount();
    expect(track.stop).toHaveBeenCalled();
    expect(contexts[0]?.close).toHaveBeenCalled();
    expect(onRecorded).not.toHaveBeenCalled();
  });

  it("lets go of a microphone that arrives after it went", async () => {
    let grant: (value: unknown) => void = () => undefined;
    getUserMedia.mockReturnValue(new Promise((resolve) => (grant = resolve)));
    const { unmount } = render(<VoiceRecorder />);
    await press("Aufnehmen");
    expect(said()).toBe("Wartet auf dein Mikrofon");
    unmount();
    await act(async () => grant(stream));
    expect(track.stop).toHaveBeenCalled();
    expect(contexts).toHaveLength(0);
  });

  it.each([
    ["NotAllowedError", "Kein Zugriff aufs Mikrofon."],
    ["NotFoundError", "Kein Mikrofon gefunden."],
    ["NotReadableError", "Kein Mikrofon gefunden."],
  ])("says what to do when the microphone fails with %s", async (name, lead) => {
    getUserMedia.mockRejectedValue(Object.assign(new Error(name), { name }));
    render(<VoiceRecorder />);
    await press("Aufnehmen");
    expect(said()).toBe("Geht gerade nicht");
    expect(screen.getByText(lead)).toBeTruthy();
    getUserMedia.mockResolvedValue(stream);
    await press("Noch mal versuchen");
    expect(said()).toBe("Nimmt auf");
  });

  it("says so where the browser cannot record, with nothing to press", () => {
    vi.stubGlobal("MediaRecorder", undefined);
    render(<VoiceRecorder />);
    expect(screen.getByText("Hier geht keine Aufnahme.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Aufnehmen|versuchen/ })).toBeNull();
  });

  it("shows the app's transcript quietly under the recording", () => {
    const { rerender } = render(<VoiceRecorder transcribing />);
    expect(screen.getByText("Schreibt mit …")).toBeTruthy();
    rerender(<VoiceRecorder transcript="Angebot bis Freitag schicken." />);
    expect(screen.getByText("Angebot bis Freitag schicken.")).toBeTruthy();
  });

  it("is its own shape in grey as a ghost, and asks for no microphone", () => {
    const { container } = render(<VoiceRecorder ghost />);
    expect(container.querySelector("[data-ghost]")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});
