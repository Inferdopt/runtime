import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Every screen test starts with an empty page.
afterEach(cleanup);

// jsdom lays nothing out, so nothing it draws ever changes size: an observer that is never told anything.
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};
