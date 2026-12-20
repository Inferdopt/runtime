import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { catalog } from "./catalog";

// parts.json, what find_parts shows the workshop's agent (scripts/catalog.mjs; catalog.test.tsx checks it is current)
type Part = { name: string; title: string; group: string; stage: string; offered: boolean; fits: string; not_for?: string; aliases?: string[]; needs?: string[]; props?: { name: string }[]; signature?: string; example: string };

const SHELL = path.resolve(import.meta.dirname, "../../..");
const parts: Part[] = JSON.parse(readFileSync(path.join(SHELL, "src/sdk/ui/parts.json"), "utf8"));
const offered = parts.filter((part) => part.offered);
const REACT = ["useState", "useEffect", "useMemo"];

// Each offered example as a page would hold it: its parts imported from "@inferdopt/ui" (the SDK), its `rows` the
// page's own, typechecked.
function problems(): string[] {
  const files = new Map(
    offered.map((part) => {
      const used = new Set([...part.example.matchAll(/<([A-Z]\w*)|\b(use[A-Z]\w*|format)\b/g)].map((found) => found[1] ?? found[2] ?? ""));
      const fromSdk = [...used].filter((name) => !REACT.includes(name));
      const body = /^return\b/m.test(part.example) ? part.example : `return (\n${part.example}\n);`;
      const text = [`import { ${REACT.join(", ")} } from "react";`, `import { ${fromSdk.join(", ")} } from "@/sdk/index";`, `export function Example() {`, "const rows = [] as never[];", "void rows;", body, `}`, `void [${REACT.join(", ")}];`].join("\n");
      return [path.join(SHELL, "src", `__part_${part.name}__.tsx`), text] as const;
    }),
  );
  const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX, strict: true, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true, resolveJsonModule: true, lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"], types: ["vite/client"], paths: { "@/*": [path.join(SHELL, "src/*")] } };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile;
  host.getSourceFile = (name, language) => (files.has(name) ? ts.createSourceFile(name, files.get(name) ?? "", language) : read(name, language));
  host.fileExists = ((exists) => (name: string) => files.has(name) || exists(name))(host.fileExists);
  const program = ts.createProgram([...files.keys()], options, host);
  return [...files.keys()].flatMap((file) =>
    ts.getPreEmitDiagnostics(program, program.getSourceFile(file)).map((one) => `${path.basename(file)}: ${ts.flattenDiagnosticMessageText(one.messageText, " ")}`),
  );
}

describe("parts.json", () => {
  it("holds every part of the library and the SDK's own, each once", () => {
    const names = parts.map((part) => part.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(catalog.map((entry) => entry.name)));
    expect(names).toEqual(expect.arrayContaining(["PageGrid", "WorkList", "List", "CreateBanner", "useAggregate"]));
  });

  it("offers the live parts but those withheld, and no draft one", () => {
    const withheld = catalog.filter((entry) => entry.withheld).map((entry) => entry.name);
    expect(offered.map((part) => part.name).sort()).toEqual(parts.filter((part) => part.stage === "live" && !withheld.includes(part.name)).map((part) => part.name).sort());
    expect(withheld).toContain("Card");
    expect(offered.map((part) => part.name)).not.toContain("RoleMatrix");
  });

  // find_parts answers three parts at most, so a part's example stays short whatever the catalog holds
  it.each(offered.map((part) => [part.name, part] as const))("%s says what it fits and the needs it is found by, with props and a short example", (_, part) => {
    expect(part.fits.length).toBeGreaterThan(20);
    expect(part.fits.length).toBeLessThanOrEqual(120);
    expect(part.props ?? part.signature).toBeTruthy();
    expect(part.example.split("\n").length).toBeLessThanOrEqual(6);
    expect(part.needs?.length).toBeGreaterThanOrEqual(3);
    expect(part.needs?.length).toBeLessThanOrEqual(5);
    expect(part.example).not.toMatch(/rows=\{\[\{/);
  });

  it("has aliases that each mean one part and are no part's name", () => {
    const names = parts.map((part) => part.name.toLowerCase());
    const aliases = parts.flatMap((part) => part.aliases ?? []).map((alias) => alias.toLowerCase());
    expect(new Set(aliases).size).toBe(aliases.length);
    expect(aliases.filter((alias) => names.includes(alias))).toEqual([]);
    expect(parts.find((part) => part.name === "Donut")?.aliases).toContain("DonutChart");
  });

  it("has examples that build as a page would hold them", () => {
    expect(problems()).toEqual([]);
  }, 60_000);
});
