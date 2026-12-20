import { describe, expect, it } from "vitest";
import { avatarTone, initialsOf } from "./Avatar";
import { TONE_TINTS } from "./tones";

describe("a person's initials", () => {
  it.each([
    ["Lena Brandt", "LB"],
    ["Eric", "E"],
    ["Dr. Katrin Albers", "KA"],
    ["Anna Maria von der Heide", "AM"],
    ["Anna (Demo)", "AD"],
    ["Jan Weber", "JW"],
    ["Jan Weber (Demo)", "JW"],
    ["Ölmann", "Ö"],
    ["ölmann & Söhne", "ÖS"],
    ["„Kleine“ Werkstatt", "KW"],
    ["2026 Sommerfest", "S"],
    ["-", ""],
    ["", ""],
  ])("of %s are %s", (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });

  it("have the same of the seven tones wherever the person is shown", () => {
    const ids = Array.from({ length: 40 }, (_, at) => `0197a001-0000-7000-8000-${String(at).padStart(12, "0")}`);
    expect(ids.map(avatarTone)).toEqual(ids.map(avatarTone));
    expect(new Set(ids.map(avatarTone)).size).toBeGreaterThan(3);
    expect(ids.map(avatarTone).every((tone) => tone in TONE_TINTS)).toBe(true);
  });
});
