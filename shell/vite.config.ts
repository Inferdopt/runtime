import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

// With RUNTIME_ORIGIN the dev server talks to the real core (`module-platform dev`, port 8700); without it the
// fixtures in mock/ answer, so the shell runs alone. A tree without mock/ has nothing to answer with: its dev server
// needs RUNTIME_ORIGIN.
const RUNTIME_ORIGIN = process.env.RUNTIME_ORIGIN;
const mock = RUNTIME_ORIGIN ? null : ((await import("./mock/server" as string).catch(() => null)) as { devMock: () => Plugin } | null);
const toRuntime = { target: RUNTIME_ORIGIN, changeOrigin: true };

// TAB_TITLE: the dev server's pages carry it as their title, so a tab says which session it belongs to
const tabTitle = () => ({ name: "tab-title", transformIndexHtml: (html: string) => (process.env.TAB_TITLE ? html.replace(/<title>[^<]*<\/title>/, `<title>${process.env.TAB_TITLE}</title>`) : html) });

export default defineConfig({
  plugins: [react(), tailwindcss(), ...(mock ? [mock.devMock()] : []), tabTitle()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  server: {
    port: Number(process.env.PORT ?? 5180),
    strictPort: true,
    proxy: RUNTIME_ORIGIN ? { "^/o/[^/]+/(draft/)?(api|public)/": toRuntime, "/core": toRuntime } : undefined,
  },
  // .tsx tests draw React and say `// @vitest-environment jsdom`
  test: { environment: "node", include: ["src/**/*.test.{ts,tsx}", "mock/**/*.test.ts"], setupFiles: ["src/sdk/setup.ts"], env: { SCREEN_MODULE: "visits", SCREEN_MODULES: "src/sdk/fixtures" } },
});
