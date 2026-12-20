// @vitest-environment jsdom
import path from "node:path";
import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DateInput } from "./DateInput";

// The workshop's viewer and a module's preview build their styles from the library and ui/ only, never fields/: the
// calendar's place and the text's room must come from there, else the calendar falls to the left, over the digits.
const SRC = path.resolve(import.meta.dirname, "../../..");

describe("DateInput", () => {
  it("keeps room for the calendar at the right with styles built from the library and ui/ only", async () => {
    const { container } = render(<DateInput label="Beginn" value="2026-12-10" onChange={() => {}} />);
    const input = container.querySelector("input") as HTMLInputElement;
    const holder = input.parentElement?.parentElement as HTMLElement;
    const compiler = await compile(`@import "tailwindcss";`, { base: SRC, onDependency: () => {} });
    const scanned = new Scanner({ sources: ["sdk", "ui"].map((folder) => ({ base: path.join(SRC, folder), pattern: "**/*.tsx", negated: false })) }).scan();
    const css = compiler.build(scanned);
    expect(input.className.split(" ")).toContain("pr-10");
    expect(css).toMatch(/\.pr-10\s*\{\s*padding-right:/);
    expect(holder.className.split(" ")).toContain("[&>span>button]:right-1");
    expect(css).toMatch(/\.\\\[\\&\\>span\\>button\\\]\\:right-1 > span > button\s*\{\s*right:/);
  });
});
