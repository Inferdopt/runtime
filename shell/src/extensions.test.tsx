import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

// The shell is also built from a tree without live/, insights.ts and mock/ (extensions.ts): what ships from src may
// name them only through extensions.ts. Tests, their harness and the gallery page go with the parts they need.
const SRC = import.meta.dirname;
const WITH_THE_PARTS = /^(live\/|insights\.ts$|sdk\/testing\.tsx$|sdk\/ui\/gallery\/)|\.test\.tsx?$/;
const NAMES_A_PART = /(?:from|import\()\s*"(?:\.\.?\/)+(?:live\/|insights"|mock\/)/;

it("names the optional parts only through extensions.ts", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file) && !WITH_THE_PARTS.test(file));
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((file) => NAMES_A_PART.test(readFileSync(path.join(SRC, file), "utf8")))).toEqual([]);
});
