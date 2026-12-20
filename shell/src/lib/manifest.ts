import type { Action, CalendarScreen, CanvasScreen, CustomScreen, Place, PlaceData, DashboardScreen, BoardScreen, DeclaredTone, Field, GridScreen, ListScreen, MapScreen, RecordScreen, TreeScreen, Value } from "../api";

// A manifest as written (ARCHITECTURE.md, "Manifest"), as far as the mock reads it. Types only: the live shell
// (src/live) builds its store from a posted manifest in the browser, without the catalog's files.

export type Row = Record<string, Value>;
type NavEntry = { screen: string; label: string; icon?: string; positions?: string[] };
export type RawField = Field & { unique?: boolean; auto?: string; formula?: string; rollup?: { entity: string; field?: string; op: "sum" | "count" | "min" | "max"; via?: string; where?: string } };
export type RawEntity = { label: { one: string; many: string }; description?: string; title: string; parent?: string; locked_when?: string; marks?: { when: string; label: string; tone: DeclaredTone }[]; fields: Record<string, RawField>; import?: true | { key?: string[]; fields?: string[] } };
export type RawAction = Omit<Action, "entity"> & { entity?: string; when?: string; handler?: string; create?: { entity: string }; positions?: string[] };
type Untitled<S extends { title: string }> = Omit<S, "title"> & { title?: string };
type RawScreen = Untitled<ListScreen> | Untitled<BoardScreen> | Untitled<CalendarScreen> | Untitled<DashboardScreen> | Untitled<RecordScreen> | (Omit<Untitled<GridScreen>, "period"> & { period?: GridScreen["period"] }) | Untitled<TreeScreen> | Untitled<MapScreen> | CustomScreen | RawCanvas;
// a canvas page as written: a place's props, and its data's fields and filter, may be left out
type RawPlace = Omit<Place, "props" | "data"> & { props?: Place["props"]; data?: Omit<PlaceData, "fields" | "filter"> & Partial<Pick<PlaceData, "fields" | "filter">> };
type RawCanvas = Omit<CanvasScreen, "places"> & { places?: RawPlace[] };
export type Manifest = {
  module: string;
  title: string;
  description: string;
  version: string;
  state?: "ok" | "unavailable";
  accent?: import("../api").Accent | null;
  entities?: Record<string, RawEntity>;
  actions?: Record<string, RawAction>;
  screens?: Record<string, RawScreen>;
  // `more`: further entries of the module, each for the positions it names (none: for everyone)
  navigation?: { group: string; items: NavEntry[]; more?: { group?: string; title: string; positions?: string[]; items: NavEntry[] }[] };
  // proposals per position (ARCHITECTURE.md, "Rights"); the mock applies them to a position it previews (src/live)
  rights?: { default?: RawRights; positions?: Record<string, Record<string, RawRights>> };
};
// a row rule each: none, own, team, selected, all, follows:…, named:…, assigned:…
export type RawRights = { read?: string; write?: string; create?: string; delete?: string; hidden?: string[] };
