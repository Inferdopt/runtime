import { createContext, useContext } from "react";

// Where the workshop points into an app (src/live): `screen:<id>` a page in the module's tabs, `action:<id>` its
// button, `<entity>` the page that shows it, `<entity>.<field>` the field as a column, a fact or a form's field.
// Elements carry the path as `data-live-path`; the screen of an entity names it for the fields drawn inside.
export const LiveEntity = createContext<string | null>(null);

export const useLiveEntity = () => useContext(LiveEntity);
export const screenPathOf = (screen: string) => `screen:${screen}`;
export const actionPathOf = (action: string) => `action:${action}`;
export const fieldPathOf = (entity: string | null, field: string) => (entity ? `${entity}.${field}` : undefined);
export const pathSelector = (path: string) => `[data-live-path="${path.replace(/["\\]/g, "\\$&")}"]`;
