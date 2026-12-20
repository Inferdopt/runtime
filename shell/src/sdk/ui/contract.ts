import { createElement, type ComponentType, type ReactElement } from "react";

// The contract every component of the library keeps (README.md). A component is a typed React component plus this
// description of it; the catalog (catalog.ts) lists the descriptions, the gallery draws them, and the workshop's agent
// reads exactly these to pick a component, set its props and wire it to the data hooks.

// How far a component is: `draft` only on a branch, `dev` on main behind the preview switch, `live` in apps.
export type Stage = "draft" | "dev" | "live";

// Where it stands in the gallery and in the catalog: first the basic parts an app is put together from, then the
// components that draw data.
export const BASIC_GROUPS = ["Layout", "Text", "Anzeige", "Aktion", "Rückmeldung", "Eingabe", "Hülle"] as const;
export const COMPONENT_GROUPS = ["Diagramme", "Kennzahlen", "Ansichten", "Teile"] as const;
export type Group = (typeof BASIC_GROUPS)[number] | (typeof COMPONENT_GROUPS)[number];

// What a page needs that a part answers, as the workshop's agent asks find_parts for it: three to five German
// sentences in a person's words („Prüftermine, die in den nächsten Wochen fällig sind“). Each must find its part
// among the first three, and none may push another part's needs out of theirs (core tests/test_ui_parts.py).
export type Needs = readonly [string, string, string, string?, string?];

// How the workshop's agent finds a part (scripts/catalog.mjs writes it into parts.json, core searches it with `fits`,
// the name, the title and the aliases): a part offered to the agent says it, one in the works may say it already.
export type Findable = {
  needs: Needs;
};

// A live part is offered to the workshop's agent and says how it is found, unless `withheld` says why a page cannot
// use it as written; a part in the works may say it already.
export type Offering =
  | ({ stage: "live"; withheld?: undefined } & Findable)
  | ({ stage: "live"; withheld: string } & Partial<Findable>)
  | ({ stage: "draft" | "dev"; withheld?: string } & Partial<Findable>);

export type ComponentMeta<Props> = Offering & {
  // the folder's name: lower case, words joined by "-" (`bar`, `main-chart`)
  id: string;
  // the name it is exported under from "@inferdopt/ui", unique there (`BarChart`)
  name: string;
  // what a person calls it, German, one or two words („Balken“)
  title: string;
  // one line, completing „passt, wenn …“: the question or job it answers, never how it looks
  fits: string;
  // names the workshop's agent asks for that mean this part („DonutChart“, „PieChart“ for Donut), from what it asked
  // for (find_parts' log); unique among all parts and no part's name (scripts/catalog.mjs refuses others)
  aliases?: readonly string[];
  // what it is not for where `fits` does not say it, best with the part to take instead („…: dafür Donut“)
  notFor?: string;
  // how it is wired in a page where its example does not show it (find_parts shows it under the props)
  use?: string;
  group: Group;
  // brought back for a decision, not chosen yet: the gallery marks it „Vorschlag“
  proposal?: boolean;
  // takes the whole width of a page (a table, a sheet); else it shares a row with others
  wide?: boolean;
  // as a canvas place: its height in grid rows of 68 px (a figure card is 2), or `fill`: the rest of the page, scrolling
  // inside (canvas/Canvas.tsx)
  height?: number | "fill";
  // where the drawing was ported from, so the next change can look there
  source: string;
  component: ComponentType<Props>;
  // props as an app would pass them, with realistic data of the neutral „Musterfirma“; typed, so they always fit
  example: Props;
};

// Every component can be a ghost: its own shape at its real size, grey, breathing, without data or words (Card).
export type GhostProps = { ghost?: boolean };

// A described component as the catalog holds it, whatever its props: `drawExample` draws it with its example, as a
// ghost when asked.
export type CatalogEntry = Omit<ComponentMeta<object>, "component" | "example"> & { stage: Stage; component: unknown; example: object; drawExample: (ghost?: boolean) => ReactElement };

// Keeps the props of `component` and `example` the same type, and adds the drawing of the example.
export function defineComponent<Props extends GhostProps>(meta: ComponentMeta<Props>): ComponentMeta<Props> & CatalogEntry {
  return { ...meta, drawExample: (ghost = false) => createElement(meta.component, { ...meta.example, ghost }) };
}
