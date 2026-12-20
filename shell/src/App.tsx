import { Suspense } from "react";
import { Route, Routes } from "react-router";
import { copy } from "./copy";
import { Live } from "./extensions";
import { Embedded, EmbeddedModule, EmbeddedStart } from "./frame/Embedded";
import { ModuleScreen } from "./screens/ModuleScreen";
import { SETTINGS } from "./lib/screens";
import { SettingsScreen } from "./screens/SettingsScreen";
import { Notice } from "./ui/layout";

// The shell only draws module screens inside the existing platform's app frame: one app, signed in by the
// platform's launch (docs/JOIN.md), or the app a workshop is drawing (`/live`, docs/SCREENS.md). Every other
// address says where the app opens.

const embedded = (
  <>
    <Route index element={<EmbeddedStart />} />
    <Route path="m/:module" element={<EmbeddedModule />} />
    <Route path={`m/:module/${SETTINGS}`} element={<SettingsScreen />} />
    <Route path="m/:module/:screen" element={<ModuleScreen />} />
    <Route path="m/:module/:screen/:id" element={<ModuleScreen />} />
    <Route path="*" element={<Notice title={copy.module.unknownScreen} />} />
  </>
);

export function App() {
  return (
    <Routes>
      <Route path="/o/:org/app/:app" element={<Embedded draft={false} />}>
        {embedded}
      </Route>
      <Route path="/o/:org/draft/app/:app" element={<Embedded draft />}>
        {embedded}
      </Route>
      {Live && (
        <Route
          // the live app stays whatever its links or buttons push (live/Live.tsx keeps them in the page)
          path="/live/*"
          element={
            <Suspense>
              <Live />
            </Suspense>
          }
        />
      )}
      <Route path="*" element={<Notice className="h-full" title={copy.embedded.fromPlatform} />} />
    </Routes>
  );
}
