import { mkdtempSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { createChecker } from "./module-ui-build.mjs";

// The workshop's pages checked and built while the person waits (docs/SCREENS.md, "The workshop's pages"): core
// (module_platform/screens.py `pages`) starts this once and keeps it, one check at a time. A line on stdin is the input
// of module-ui-build.mjs; the answer is one line on stdout. The checker keeps what it parsed of the SDK between checks.

const SHELL = path.resolve(import.meta.dirname, "..");
const check = createChecker();

// parses the SDK and the libraries before the first page comes
async function warm() {
  const root = mkdtempSync(path.join(os.tmpdir(), "module-ui-warm-"));
  try {
    symlinkSync(path.join(SHELL, "node_modules"), path.join(root, "node_modules"), "dir");
    mkdirSync(path.join(root, "ui"));
    writeFileSync(path.join(root, "ui", "Warm.tsx"), 'import { Button, PageGrid, PagePart, useList } from "@inferdopt/ui";\nexport default function Warm() {\n  useList("x");\n  return <PageGrid><PagePart id="a" label="A"><Button>A</Button></PagePart></PageGrid>;\n}\n');
    await check({ folder: path.join(root, "ui"), components: ["Warm"], packages: [], typecheck: true, maxBytes: 1 << 20, workshop: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

let queue = warm().catch((error) => process.stderr.write(`warming the screens' checker failed: ${error}\n`));
for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  queue = queue.then(async () => {
    try {
      process.stdout.write(`${JSON.stringify(await check(JSON.parse(line)))}\n`);
    } catch (error) {
      process.stdout.write(`${JSON.stringify({ failed: String(error?.stack ?? error).slice(0, 2000) })}\n`);
    }
  });
}
await queue;
