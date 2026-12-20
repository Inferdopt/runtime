import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { NARROW_PX } from "./width";

test("the stylesheet's narrow layout starts at the width the components switch at", () => {
  const css = readFileSync(path.join(import.meta.dirname, "..", "index.css"), "utf8");
  expect(css).toContain(`@custom-variant narrow (@media (width < ${NARROW_PX / 16}rem));`);
});
