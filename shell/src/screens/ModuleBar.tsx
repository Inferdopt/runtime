import { Ellipsis, LoaderCircle, Settings } from "lucide-react";
import { useNavigate } from "react-router";
import { useContext, useRef, useState, type ReactNode } from "react";
import type { DataRecord } from "../api";
import { copy } from "../copy";
import { actionPathOf, screenPathOf } from "../lib/livePaths";
import { moduleSubpages, MOST_TABS, pageTitle, SETTINGS } from "../lib/screens";
import { FramedName, screenPath, useModule, useOrg } from "../org";
import { useActionFlow } from "../record/actions";
import { useInPage } from "../sdk/host";
import { Button } from "../ui/Button";
import { PageBar } from "../ui/PageBar";
import { cn } from "../ui/cn";
import { MENU_ROW, Popover } from "../ui/Popover";
import { useNarrow } from "../ui/width";

// What the module can do as a whole (actions declared without an entity) sits behind one quiet menu in its bar, and so
// do its settings for whoever may change them.
function ModuleActions({ module, onDone }: { module: string; onDone?: () => void }) {
  const { actions, settings } = useModule(module);
  const { root } = useOrg();
  const navigate = useNavigate();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const flow = useActionFlow(module, () => onDone?.());
  const own = Object.entries(actions).filter(([, action]) => !action.entity);
  if (!own.length && !settings) return null;
  return (
    <>
      <Button ref={anchor} variant="ghost" size="icon" aria-label={copy.record.more} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(true)} className="size-9">
        <Ellipsis className="size-4" aria-hidden />
      </Button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} width={280} align="end" className="py-1">
          <div role="menu">
            {own.map(([name, action]) => (
              <button
                key={name}
                type="button"
                role="menuitem"
                data-live-path={actionPathOf(name)}
                className={cn(MENU_ROW, "disabled:pointer-events-none disabled:opacity-50")}
                disabled={flow.busy === name}
                onClick={() => {
                  setOpen(false);
                  flow.start(name, null as DataRecord | null);
                }}
              >
                {/* only the action that runs waits; the rest of the menu and the settings stay usable */}
                {flow.busy === name && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                <span className="truncate">{action.label}</span>
              </button>
            ))}
            {settings && (
              <button
                type="button"
                role="menuitem"
                className={cn(MENU_ROW, own.length > 0 && "mt-1 border-t border-hairline pt-1")}
                onClick={() => {
                  setOpen(false);
                  navigate(screenPath(root, module, SETTINGS));
                }}
              >
                <Settings className="size-4" aria-hidden />
                <span className="truncate">{copy.settings.open}</span>
              </button>
            )}
          </div>
        </Popover>
      )}
      {flow.dialog}
    </>
  );
}

// The top of the panel: which module this is, its pages as tabs (while they fit; more stand beside the page, and narrow
// they are the place menu), and the view's one primary action on the right.
// `own`: whether the module's own actions are offered here; a record brings its own menu instead. `tools`: quiet
// buttons beside the module's menu (narrow, a list's import and export, which the bottom strip has no room for).
export function ModuleBar({ module, screen, action, tools, own = true, onChanged }: { module: string; screen?: string; action?: ReactNode; tools?: ReactNode; own?: boolean; onChanged?: () => void }) {
  const { meta, root, report } = useOrg();
  const { state } = useModule(module);
  const inPage = useInPage();
  const narrow = useNarrow();
  const pages = moduleSubpages(meta, module);
  const title = meta.modules[module]?.title ?? module;
  const lone = pages.length === 1 && pages[0]?.label === title;
  const beside = !narrow && pages.length > MOST_TABS;
  const tabbed = !lone && !beside;
  const page = pages.find((tab) => tab.screen === screen);
  // The bar names the page one is on: among tabs the marked tab does (and the heading the module, or a further entry
  // the tab belongs to), else the heading is the page's own name („Tauchplan“, not the app's); on a record, its list's.
  const named = screen === SETTINGS ? copy.settings.open : pageTitle(meta, module, screen);
  const heading = (tabbed && page) || !named ? (page?.entry ?? title) : named;
  // among tabs the app's name the platform's frame shows already is not said twice
  const framed = useContext(FramedName) === heading && tabbed && page !== undefined;
  if (inPage) return null;
  return (
    <PageBar
      title={framed ? "" : heading}
      home={page && !tabbed ? screenPath(root, module, page.screen) : undefined}
      label={copy.frame.moduleScreens(title)}
      tabs={lone || beside ? [] : pages.map((tab) => ({ to: screenPath(root, module, tab.screen), label: tab.label, icon: tab.icon, active: tab.screen === screen, path: screenPathOf(tab.screen), onClick: () => report({ type: "nav.clicked", module, screen: tab.screen, attrs: { target: "tab" } }) }))}
      action={action}
      more={
        (tools || (state === "ok" && own)) && (
          <>
            {tools}
            {state === "ok" && own && <ModuleActions module={module} onDone={onChanged} />}
          </>
        )
      }
    />
  );
}
