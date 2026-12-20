import * as React from "react";
import type { ComponentType } from "react";
import * as ReactDOM from "react-dom";
import * as jsxRuntime from "react/jsx-runtime";
import type { Api, Meta } from "../api";
import * as sdk from "../sdk";

export type ModuleComponent = ComponentType<{ recordId?: string }>;
export type Bundle = Record<string, unknown> & { styles?: string };

// What a bundle imports from the shell (shell/scripts/module-ui.mjs maps these imports here): one React, one SDK.
const SHARED = { react: React, "react-dom": ReactDOM, "react/jsx-runtime": jsxRuntime, "@inferdopt/ui": sdk };
const bundles = new Map<string, Promise<Bundle>>();

// The one place that knows how a module's own screens reach the browser (docs/SCREENS.md): the runtime answers the
// module's bundle from the package set for a signed-in person. It is read with the shell's API client, so the session
// goes with it as with every call and the screen never holds it, imported from a blob, and its styles (the Tailwind
// classes it uses, built with the shell's tokens) are put into the page once.
function bundleOf(api: Api, meta: Meta, module: string): Promise<Bundle> {
  const key = `${meta.slot.package}/${module}`;
  let found = bundles.get(key);
  if (!found) {
    found = load(api, meta.slot.package, module);
    bundles.set(key, found);
    found.catch(() => bundles.delete(key));
  }
  return found;
}

// the bundles' code as the runtime gave it, by the same key
const sources = new Map<string, string>();

async function load(api: Api, packageSet: string, module: string): Promise<Bundle> {
  const js = await api.bundle(module, packageSet);
  sources.set(`${packageSet}/${module}`, js);
  const bundle = await imported(js);
  if (!document.querySelector(`style[data-module="${module}"]`)) styled(module, bundle);
  return bundle;
}

async function imported(js: string): Promise<Bundle> {
  (globalThis as { inferdoptShell?: typeof SHARED }).inferdoptShell = SHARED;
  const url = URL.createObjectURL(new Blob([js], { type: "text/javascript" }));
  try {
    return (await import(/* @vite-ignore */ url)) as Bundle;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function styled(module: string, bundle: Bundle) {
  if (!bundle.styles) return;
  const style = document.querySelector<HTMLStyleElement>(`style[data-module="${module}"]`) ?? document.head.appendChild(document.createElement("style"));
  style.dataset.module = module;
  style.textContent = bundle.styles;
}

// The pages a workshop writes as code, as core's check built them (`POST /service/screens/check`), posted to the live
// app with a version: imported once per version, their styles taking the place of the version's before.
const LIVE_CODE = "live-code";
let posted: { version: string; bundle: Promise<Bundle> } | null = null;

export function codeBundle(version: string, js: string): Promise<Bundle> {
  if (posted?.version !== version) {
    const bundle = imported(js);
    posted = { version, bundle };
    void bundle.then((found) => posted?.bundle === bundle && styled(LIVE_CODE, found), () => undefined);
  }
  return posted.bundle;
}

export function componentOf(bundle: Bundle, component: string): ModuleComponent {
  const found = bundle[component];
  if (typeof found !== "function") throw new Error(`the bundle has no component ${component}`);
  return found as ModuleComponent;
}

// The module on screen has the last word among the modules' stylesheets: each names the utilities it uses anew
// (`px-3` again), so one put in later would win over this one's finer classes (`pl-9`) and its narrow layout.
export function styleLast(module: string) {
  const own = document.querySelector(`style[data-module="${module}"]`);
  if (own && own !== document.head.lastElementChild) document.head.append(own);
}

export async function loadComponent(api: Api, meta: Meta, module: string, component: string): Promise<ModuleComponent> {
  const bundle = await bundleOf(api, meta, module);
  styleLast(module);
  return componentOf(bundle, component);
}

// Whether a module's pages bring files in: a page written as code that places the catalog's import
// (`<Place component="import">`). The bundle keeps that name as it was written, also built small.
const PLACES_IMPORT = /\bcomponent\s*:\s*["']import["']/;
export async function placesImport(api: Api, meta: Meta, module: string): Promise<boolean> {
  await bundleOf(api, meta, module);
  return PLACES_IMPORT.test(sources.get(`${meta.slot.package}/${module}`) ?? "");
}
