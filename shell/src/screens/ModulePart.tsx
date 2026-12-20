import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { copy } from "../copy";
import { loadComponent } from "../lib/customScreen";
import { useLoad } from "../lib/useLoad";
import { useOrg } from "../org";
import { ScreenHost } from "../sdk/host";
import { Button } from "../ui/Button";
import { Notice, SkeletonRows } from "../ui/layout";
import { useNarrow } from "../ui/width";
import { withoutSteps } from "../undo/undoable";

// One of a module's own components (a whole screen, or a panel on a record screen), drawn inside the SDK's host. It
// reaches the data only through the runtime API with the person's session, like every screen. A panel reads anew when
// its record changed outside it (`stamp`: an action of the record screen ran).
export function ModulePart({ module, screen, component, recordId, stamp }: { module: string; screen: string; component: string; recordId?: string; stamp?: string }) {
  const { api, meta, root } = useOrg();
  const navigate = useNavigate();
  const part = `${module}#${component}`;
  const loaded = useLoad(part, async () => ({ part, Component: await loadComponent(api, meta, module, component) }));
  // another module's component, kept while this one loads, would read this module's data with its own names
  const shown = loaded.data?.part === part ? loaded.data : undefined;
  const area = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const narrow = useNarrow();
  useEffect(() => {
    const element = area.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.round(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // the screen says its own steps to take back (useUndo), so its writes go past the shell's
  const place = useMemo(() => ({ api: withoutSteps(api), meta, root, module, screen, recordId, width, narrow, go: (path: string) => void navigate(path) }), [api, meta, root, module, screen, recordId, width, narrow, navigate]);
  return (
    <div ref={area} className="h-full min-w-0">
      {loaded.error ? (
        <Notice
          title={copy.module.customFailed}
          action={
            <Button size="sm" onClick={loaded.reload}>
              {copy.errors.retry}
            </Button>
          }
        />
      ) : !shown ? (
        <SkeletonRows rows={4} className="px-6 narrow:px-4" />
      ) : (
        <ScreenHost key={stamp} place={place}>
          <shown.Component recordId={recordId} />
        </ScreenHost>
      )}
    </div>
  );
}
