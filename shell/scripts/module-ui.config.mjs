import path from "node:path";
import { defineConfig } from "vitest/config";

// The tests of a module's own screens (docs/SCREENS.md), run by core (module_platform/screens.py) in the folder that
// holds a copy of the module's `ui/` and the shell's `node_modules`: jsdom, the SDK and its test helpers from the
// shell's source, and the module's manifests for the fake runtime (SCREEN_MODULES, SCREEN_MODULE).
const SHELL = path.resolve(import.meta.dirname, "..");
const folder = process.env.SCREEN_FOLDER;

export default defineConfig({
  root: folder,
  cacheDir: path.join(folder, "..", ".vite"),
  resolve: {
    alias: [
      { find: /^@inferdopt\/ui\/testing$/, replacement: path.join(SHELL, "src", "sdk", "testing.tsx") },
      { find: /^@inferdopt\/ui$/, replacement: path.join(SHELL, "src", "sdk", "index.ts") },
    ],
  },
  esbuild: { jsx: "automatic" },
  // the screen's copy and the shell's source (SDK, test helpers, the fake runtime) are served to the tests
  server: { fs: { allow: [path.dirname(folder), SHELL] } },
  test: {
    environment: "jsdom",
    include: ["**/*.test.tsx", "**/*.test.ts"],
    setupFiles: [path.join(SHELL, "src", "sdk", "setup.ts")],
    watch: false,
    testTimeout: 10_000,
  },
});
