// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { styleLast } from "./customScreen";

const sheets = () => [...document.head.querySelectorAll<HTMLStyleElement>("style[data-module]")].map((style) => style.dataset.module);

describe("a module's stylesheet", () => {
  afterEach(() => document.head.replaceChildren());

  it("goes behind the other modules' when its screen shows, so their classes of the same name do not reorder its own", () => {
    for (const module of ["orders", "dip_plan", "parts"]) {
      const style = document.createElement("style");
      style.dataset.module = module;
      document.head.append(style);
    }
    styleLast("orders");
    expect(sheets()).toEqual(["dip_plan", "parts", "orders"]);
    styleLast("orders");
    styleLast("unknown");
    expect(sheets()).toEqual(["dip_plan", "parts", "orders"]);
  });
});
