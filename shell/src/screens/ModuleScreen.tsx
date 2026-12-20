import { lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router";
import type { Screen } from "../api";
import { subject } from "../activity";
import { copy } from "../copy";
import { LiveEntity } from "../lib/livePaths";
import { pageTitle, readsNothing, writtenAsCode } from "../lib/screens";
import { NEW_RECORD, OrgContext, useOrg, useTitle } from "../org";
import { Examples, useExamples } from "../frame/preview";
import { CreatePage } from "../record/CreatePage";
import { TEXT_LINK } from "../ui/Button";
import { Notice, ScreenBoundary, SkeletonRows } from "../ui/layout";
import { BoardScreen } from "./BoardScreen";
import { CalendarScreen } from "./CalendarScreen";
import { CanvasScreen } from "./CanvasScreen";
import { CustomScreen } from "./CustomScreen";
import { DashboardScreen } from "./DashboardScreen";
import { GridScreen } from "./GridScreen";
import { ListScreen } from "./ListScreen";
import { ModuleBar } from "./ModuleBar";
import { RecordScreen } from "./RecordScreen";
import { TableScreen } from "./TableScreen";
import { TreeScreen } from "./TreeScreen";

// The street map and its library load only when a map screen opens: an app without one fetches none of it.
const MapScreen = lazy(() => import("./MapScreen"));

// `visit`: which visit of the address this is, so a page opened again starts anew
export type ScreenProps<S extends Screen> = { module: string; name: string; screen: S; id?: string; visit?: string };

function draw(props: ScreenProps<Screen>): ReactNode {
  const { screen, id } = props;
  // each new record starts with a form of its own, also when one create page follows another
  if (screen.kind === "record" && id === NEW_RECORD) return <CreatePage key={props.visit} module={props.module} screen={screen} />;
  if (screen.kind === "record") return id ? <RecordScreen key={id} {...props} screen={screen} id={id} /> : null;
  if (screen.kind === "list") return <ListScreen {...props} screen={screen} />;
  if (screen.kind === "board") return <BoardScreen {...props} screen={screen} />;
  if (screen.kind === "dashboard") return <DashboardScreen {...props} screen={screen} />;
  if (screen.kind === "calendar") return <CalendarScreen {...props} screen={screen} />;
  if (screen.kind === "table") return <TableScreen {...props} screen={screen} />;
  if (screen.kind === "grid") return <GridScreen {...props} screen={screen} />;
  if (screen.kind === "tree") return <TreeScreen {...props} screen={screen} />;
  if (screen.kind === "canvas") return <CanvasScreen {...props} screen={screen} />;
  if (screen.kind === "map")
    return (
      <Suspense fallback={<SkeletonRows rows={6} className="px-6 pt-4 narrow:px-4" />}>
        <MapScreen {...props} screen={screen} />
      </Suspense>
    );
  return <CustomScreen {...props} screen={screen} />;
}

// One screen of one module, drawn from what the runtime said about it. Whatever goes wrong inside stays inside:
// a module that did not load or a screen that fails to draw shows a calm sentence, and the rest works.
export function ModuleScreen() {
  const { module = "", screen: name = "", id } = useParams();
  const { key: visit, pathname } = useLocation();
  const org = useOrg();
  const { meta, root, report } = org;
  const found = meta.modules[module];
  const screen = found?.screens[name];
  // a module without a record of this person's yet shows examples; a new record is always the real one
  const [examples, again] = useExamples(module, pathname, screen?.kind === "custom" && !writtenAsCode(meta, module));
  const entity = screen && "entity" in screen ? `${module}.${screen.entity}` : null;
  useTitle(screen?.kind === "record" ? undefined : (pageTitle(meta, module, name) ?? found?.title));

  // Each page opened is logged once: as soon as it is known whether it shows the person's records (an example opened is
  // none of theirs), and should the person leave before that, as a page without a record. Examples that end while the
  // page stays log nothing more.
  const showing = examples === null ? null : examples && id !== NEW_RECORD ? "examples" : "records";
  const logged = useRef(false);
  useEffect(() => {
    logged.current = false;
    return () => {
      if (!logged.current) report({ type: "screen.opened", module, screen: name, objects: [] });
    };
  }, [report, module, name, id, entity]);
  useEffect(() => {
    if (!showing || logged.current) return;
    logged.current = true;
    report({ type: "screen.opened", module, screen: name, objects: id && entity && showing === "records" ? [subject(entity, id)] : [] });
  }, [report, module, name, id, entity, showing]);

  const toStart = (
    <Link to={`${root}/`} className={TEXT_LINK}>
      {copy.module.toStart}
    </Link>
  );
  if (!found) return <Notice title={copy.module.unknownScreen} action={toStart} />;
  if (found.closed) return <Notice title={copy.access.closed} text={copy.access.closedAsk} />;
  if (found.state === "unavailable")
    return (
      <>
        <ModuleBar module={module} />
        <Notice title={copy.module.unavailable(found.title)} text={copy.module.unavailableText} />
      </>
    );
  if (screen && readsNothing(found, screen))
    return (
      <>
        <ModuleBar module={module} screen={name} />
        <Notice title={copy.access.nothing} text={copy.access.ask} />
      </>
    );
  const drawn = screen && draw({ module, name, screen, id, visit });
  if (!drawn)
    return (
      <>
        <ModuleBar module={module} />
        <Notice title={copy.module.unknownScreen} action={toStart} />
      </>
    );
  // the screen names the entity it shows, for the workshop's paths into it (lib/livePaths.ts)
  const shows = screen && "entity" in screen ? screen.entity : null;
  const page = (
    <ScreenBoundary resetKey={`${module}/${name}/${id ?? ""}`} head={<ModuleBar module={module} />}>
      <LiveEntity.Provider value={shows}>
        <div data-live-path={shows ?? undefined} className="flex min-h-0 min-w-0 flex-1 flex-col">
          {examples && id !== NEW_RECORD ? (
            <Examples module={module} real={org} onWritten={again}>
              {drawn}
            </Examples>
          ) : (
            drawn
          )}
        </div>
      </LiveEntity.Provider>
    </ScreenBoundary>
  );
  if (id === NEW_RECORD || examples === false) return page;
  // while it is asked whether the module holds records, nothing: neither empty pages nor examples flash up
  return examples ? <OrgContext.Provider value={examples}>{page}</OrgContext.Provider> : null;
}
