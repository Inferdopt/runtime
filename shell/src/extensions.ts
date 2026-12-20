import { lazy, type ComponentType } from "react";
import type { Api, Fetcher, Meta } from "./api";
import type { Insights } from "./embedded";
import type { Manifest, Row } from "./lib/manifest";

// Parts a tree may bring along: the app while a workshop draws it (live/) and the platform's analytics
// (insights.ts). A tree that has their files builds them in as before; a tree without them builds a shell that runs
// without. What the shell asks of each is written here, so it compiles either way.
export type Use = { feature: string; entity: string | null };
export type Analytics = { watch: (insights: Insights | null) => Promise<void>; reportingUse: (fetcher: Fetcher, used: (use: Use) => void) => Fetcher };
// an app drawn in the page from a manifest and rows, with no runtime behind it
export type Drawing = (state: { manifest: Manifest; rows: Record<string, Row[]>; position: string | null; sample?: boolean; me?: string }) => { api: Api; meta: Meta };

const only = <Part>(found: Record<string, Part>): Part | undefined => Object.values(found)[0];

export const analytics = only(import.meta.glob<Analytics>("./insights.ts", { eager: true, import: "default" }));
// loaded only at `/live`, and only when a module without records shows examples
const live = only(import.meta.glob<ComponentType>("./live/Live.tsx", { import: "Live" }));
export const Live = live ? lazy(() => live().then((Live) => ({ default: Live }))) : null;
export const drawing = only(import.meta.glob<Drawing>("./live/store.ts", { import: "default" }));
