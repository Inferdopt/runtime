// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import { useLoad } from "../lib/useLoad";
import { ToastProvider, useToast } from "../ui/Toast";
import { createUndo, type Step } from "./stack";
import { UndoProvider, useSteps } from "./Undo";

let reads = 0;

// A page with fields, a read and a write that offers „Rückgängig“ in its message.
function Page({ step }: { step: Step }) {
  const steps = useSteps();
  const toast = useToast();
  useLoad("visits", async () => ++reads);
  return (
    <div>
      <input aria-label="Anlass" />
      <textarea aria-label="Notiz" />
      <select aria-label="Status">
        <option>Geplant</option>
      </select>
      <button type="button" onClick={() => toast({ message: "Besuch gelöscht.", undo: steps?.push(step, "visits") })}>
        Löschen
      </button>
    </div>
  );
}

function draw(back: Step["back"] = () => {}) {
  const undo = createUndo();
  const step = { label: "Besuch „Wartung“ gelöscht", back: vi.fn(back) };
  undo.push(step);
  render(
    <ToastProvider>
      <UndoProvider undo={undo}>
        <Page step={step} />
      </UndoProvider>
    </ToastProvider>,
  );
  return { undo, step };
}

const press = async (target: Element, keys: KeyboardEventInit) => {
  let free = true;
  await act(async () => {
    free = fireEvent.keyDown(target, { key: "z", ...keys });
  });
  return free;
};

describe("Ctrl+Z", () => {
  it.each([
    ["Ctrl+Z", { ctrlKey: true }],
    ["Cmd+Z", { metaKey: true }],
  ])("%s takes the last step back, says so and reads the page again", async (_key, keys) => {
    const { undo, step } = draw();
    const before = reads;
    expect(await press(document.body, keys)).toBe(false);
    expect(step.back).toHaveBeenCalledOnce();
    expect(await screen.findByText("Rückgängig: Besuch „Wartung“ gelöscht")).toBeTruthy();
    expect(reads).toBeGreaterThan(before);
    expect(undo.has()).toBe(false);
  });

  it.each([
    ["in a text field", () => screen.getByRole("textbox", { name: "Anlass" }), { ctrlKey: true }],
    ["in a textarea", () => screen.getByRole("textbox", { name: "Notiz" }), { ctrlKey: true }],
    ["in a select", () => screen.getByRole("combobox", { name: "Status" }), { metaKey: true }],
    ["with Shift, which is redo", () => document.body, { ctrlKey: true, shiftKey: true }],
  ])("leaves the step %s", async (_where, target, keys) => {
    const { undo, step } = draw();
    expect(await press(target(), keys)).toBe(true);
    expect(step.back).not.toHaveBeenCalled();
    expect(undo.has()).toBe(true);
  });

  it("waits while a dialog asks something", async () => {
    const { step } = draw();
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("aria-modal", "true");
    await press(document.body, { ctrlKey: true });
    dialog.remove();
    expect(step.back).not.toHaveBeenCalled();
  });

  it("does nothing when nothing is left to take back", async () => {
    const { undo } = draw();
    await undo.take();
    expect(await press(document.body, { ctrlKey: true })).toBe(true);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says plainly when a step cannot be taken back, and drops it", async () => {
    const { undo } = draw(() => Promise.reject(new ApiError(409, "in_use", "„Wartung“ steht noch in 1 Rechnung und kann nicht gelöscht werden.")));
    await press(document.body, { ctrlKey: true });
    expect((await screen.findByRole("alert")).textContent).toBe("Nicht zurückgenommen: Besuch „Wartung“ gelöscht. „Wartung“ steht noch in 1 Rechnung und kann nicht gelöscht werden.");
    expect(undo.has()).toBe(false);
  });
});

describe("„Rückgängig“ in a message", () => {
  it("takes that step back, and Ctrl+Z then finds it gone", async () => {
    const { undo, step } = draw();
    await undo.take();
    step.back.mockClear();
    await act(async () => screen.getByRole("button", { name: "Löschen" }).click());
    await act(async () => screen.getByRole("button", { name: "Rückgängig" }).click());
    expect(step.back).toHaveBeenCalledOnce();
    expect(await screen.findByText("Rückgängig: Besuch „Wartung“ gelöscht")).toBeTruthy();
    expect(await press(document.body, { ctrlKey: true })).toBe(true);
  });

  it("stands only in the newest message: older ones and the one Ctrl+Z answers with offer none", async () => {
    draw();
    for (let deleted = 0; deleted < 3; deleted++) await act(async () => screen.getByRole("button", { name: "Löschen" }).click());
    const messages = screen.getAllByRole("status");
    expect(messages).toHaveLength(3);
    expect(messages.map((message) => within(message).queryByRole("button", { name: "Rückgängig" }) !== null)).toEqual([false, false, true]);
    await press(document.body, { ctrlKey: true });
    expect(await screen.findByText("Rückgängig: Besuch „Wartung“ gelöscht")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Rückgängig" })).toBeNull();
  });
});
