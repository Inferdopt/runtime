import { readFileSync } from "node:fs";
import path from "node:path";
import { compile } from "@tailwindcss/node";
import { describe, expect, it } from "vitest";
import tokens from "./tokens.json";

const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, file), "utf8");
const theme = read("theme.css");
const shell = read("../../index.css");

// The variables a stylesheet's first `@theme` block sets, by name.
function variablesOf(css: string): Map<string, string> {
  const block = css.slice(css.indexOf("@theme"), css.indexOf("\n}", css.indexOf("@theme")));
  return new Map([...block.matchAll(/^\s*(--[\w\\.-]+):\s*([^;]+);/gm)].map(([, name = "", value = ""]) => [name.replace("\\.", "."), value.trim()]));
}

const ours = variablesOf(theme);
const expected: [string, string][] = [
  ...Object.entries(tokens.colour).map(([name, value]): [string, string] => [`--color-${name}`, value]),
  ...Object.entries(tokens.spacing).map(([name, value]): [string, string] => [`--spacing-${name}`, value]),
  ...Object.entries(tokens.radius).map(([name, value]): [string, string] => [`--radius-${name}`, value]),
  ...Object.entries(tokens.text).flatMap(([name, step]): [string, string][] => [
    [`--text-${name}`, step.size],
    [`--text-${name}--line-height`, step.lineHeight],
    [`--text-${name}--font-weight`, String(step.weight)],
    [`--text-${name}--letter-spacing`, step.tracking],
  ]),
  ...Object.entries(tokens.weight).map(([name, value]): [string, string] => [`--font-weight-${name}`, value]),
  ...Object.entries(tokens.shadow).map(([name, value]): [string, string] => [`--shadow-${name}`, value]),
];

describe("the tokens", () => {
  it("are the same in theme.css as in tokens.json", () => {
    for (const [name, value] of expected) expect(ours.get(name), name).toBe(value);
  });

  // an app's styles land on the shell's page: a name both set must mean the same, or the app would change the shell
  it("say what the shell says wherever the shell has the same name", () => {
    const theirs = variablesOf(shell);
    const shared = [...ours].filter(([name]) => theirs.has(name) && name !== "--*");
    expect(shared.length).toBeGreaterThan(0);
    for (const [name, value] of shared) expect(value, name).toBe(theirs.get(name));
  });

  it("are the only classes Tailwind knows after theme.css", async () => {
    const base = path.resolve(import.meta.dirname, "../../..");
    const compiled = await compile(`@import "tailwindcss";\n${theme}`, { base, onDependency: () => {} });
    const css = compiled.build(["bg-ink", "p-4", "gap-1.5", "text-head", "rounded-card", "shadow-float", "bg-good-soft", "narrow:p-2", "bg-blue-500", "text-2xl", "p-13", "rounded-xl", "shadow-lg", "bg-white", "sm:p-2"]);
    for (const known of ["bg-ink", "p-4", "gap-1\\.5", "text-head", "rounded-card", "shadow-float", "bg-good-soft", "narrow\\:p-2"]) expect(css, known).toContain(`.${known} {`);
    for (const unknown of ["bg-blue-500", "text-2xl", "p-13", "rounded-xl", "shadow-lg", "bg-white", "sm\\:p-2"]) expect(css, unknown).not.toContain(`.${unknown} {`);
  });
});
