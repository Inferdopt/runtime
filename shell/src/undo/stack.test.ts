import { describe, expect, it } from "vitest";
import { createUndo, MOST_STEPS } from "./stack";

const step = (label: string, back: () => void = () => {}) => ({ label, back });

describe("the steps to take back", () => {
  it("keeps the newest steps and takes them back newest first", async () => {
    const undo = createUndo();
    for (let at = 1; at <= MOST_STEPS + 5; at++) undo.push(step(`Schritt ${at}`));
    const taken = [];
    for (let at = 0; at <= MOST_STEPS; at++) taken.push((await undo.take())?.step.label);
    expect(taken.slice(0, 2)).toEqual([`Schritt ${MOST_STEPS + 5}`, `Schritt ${MOST_STEPS + 4}`]);
    expect(taken.filter(Boolean)).toHaveLength(MOST_STEPS);
    expect(taken.at(-1)).toBeUndefined();
  });

  it("keeps a screen's own steps when it writes, and drops the shell's and other modules'", async () => {
    const undo = createUndo();
    undo.push(step("Feld geändert"));
    undo.push(step("Posten verschoben"), "planning");
    undo.push(step("Zeit gebucht"), "hours");
    undo.keep("planning");
    expect((await undo.take())?.step.label).toBe("Posten verschoben");
    expect(undo.has()).toBe(false);
  });

  it("stands still while a step is taken back: what it writes neither adds nor clears", async () => {
    const undo = createUndo();
    undo.push(step("älter"));
    undo.push(
      step("neuer", () => {
        undo.push(step("aus dem Zurücknehmen"));
        undo.clear();
      }),
    );
    await undo.take();
    expect((await undo.take())?.step.label).toBe("älter");
  });

  it("says why taking a step back failed and drops it", async () => {
    const undo = createUndo();
    undo.push(
      step("Besuch angelegt", () => {
        throw new Error("weg");
      }),
    );
    expect(await undo.take()).toEqual({ step: expect.objectContaining({ label: "Besuch angelegt" }), problem: "Das hat nicht geklappt. Versuch es noch mal." });
    expect(undo.has()).toBe(false);
  });
});
