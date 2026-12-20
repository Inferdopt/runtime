// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createElement, type ComponentType } from "react";
import { describe, expect, it } from "vitest";
import * as sdk from "..";
import { catalog } from "./catalog";
import { BASIC_GROUPS } from "./contract";

// every folder that holds a component's meta.ts (meta.tsx where the example holds other parts)
const folders = Object.keys(import.meta.glob("./*/meta.{ts,tsx}")).map((path) => path.split("/")[1]);
const entries = catalog.map((entry) => [entry.id, entry] as const);
const isBasic = (group: string) => (BASIC_GROUPS as readonly string[]).includes(group);
// a part's example that holds data (`rows`, `value`, `checked`, a role matrix's `rights`) draws a ghost while that data is not there
const DATA_KEYS = ["rows", "value", "checked", "rights"];
// what a canvas place may hold (the workshop's catalog, `places`)
const PLACE_GROUPS: string[] = ["Diagramme", "Kennzahlen", "Ansichten"];
const PLACE_IDS = ["form", "voice-recorder", "banner", "import"];

describe("the catalog", () => {
  // what the workshop's agent and core read (scripts/catalog.mjs): written anew whenever a component changes; a tree
  // without the script carries the file as it was written
  it.skipIf(!existsSync("scripts/catalog.mjs"))("is written down in catalog.json as the library says it now", () => {
    expect(() => execFileSync("node", ["scripts/catalog.mjs", "--check"], { stdio: "pipe" })).not.toThrow();
  }, 30_000);

  it("lists every component folder once, under the folder's name", () => {
    expect(catalog.map((entry) => entry.id).sort()).toEqual([...folders].sort());
  });

  it.each(entries)("%s keeps the contract", (_, entry) => {
    expect(entry.id).toMatch(/^[a-z][a-z0-9-]*$/);
    // exported from "@inferdopt/ui" under its name, and no older part of the SDK shadows it
    expect((sdk as Record<string, unknown>)[entry.name]).toBe(entry.component);
    expect(entry.fits).not.toMatch(/\n|^passt/);
    expect(entry.fits.length).toBeLessThanOrEqual(120);
    expect(entry.title.split(" ").length).toBeLessThanOrEqual(2);
  });

  // the workshop's agent plans a page's height with it: rows of 68 px, or the rest of the page for a wide part
  it.each(entries.filter(([, entry]) => PLACE_GROUPS.includes(entry.group) || PLACE_IDS.includes(entry.id)))("%s as a place says how tall it is", (_, entry) => {
    if (entry.height === "fill") expect(entry.wide).toBe(true);
    else expect(entry.height).toBeGreaterThanOrEqual(1);
  });

  it.each(entries.filter(([, entry]) => !isBasic(entry.group) || entry.id === "card"))("%s draws its example in a card with its title", (_, entry) => {
    render(entry.drawExample());
    const title = (entry.example as { title?: string }).title ?? "";
    expect(screen.getByRole("region", { name: title })).toBeTruthy();
  });

  it.each(entries.filter(([, entry]) => isBasic(entry.group)))("%s draws its example", (_, entry) => {
    expect(render(entry.drawExample()).container.firstElementChild).toBeTruthy();
  });

  it.each(entries)("%s is a ghost when asked and while its data is not there", (_, entry) => {
    expect(render(entry.drawExample(true)).container.querySelector("[data-ghost]")).toBeTruthy();
    const holds = DATA_KEYS.filter((key) => key in entry.example);
    if (!isBasic(entry.group) || holds.length) {
      const waiting = { ...entry.example, rows: undefined, value: undefined, ...Object.fromEntries(holds.map((key) => [key, undefined])) };
      expect(render(createElement(entry.component as ComponentType<object>, waiting)).container.querySelector("[data-ghost]")).toBeTruthy();
    }
  });

  // the look is the library's: a part takes no classes and no style, and what it is given of them never reaches the page
  it.each(entries)("%s takes no className and no style", (_, entry) => {
    const styled = { ...entry.example, className: "from-outside", style: { outlineColor: "rgb(1, 2, 3)" } };
    const { container } = render(createElement(entry.component as ComponentType<object>, styled));
    expect(container.querySelector(".from-outside")).toBeNull();
    expect(container.querySelector('[style*="rgb(1, 2, 3)"]')).toBeNull();
  });
});
