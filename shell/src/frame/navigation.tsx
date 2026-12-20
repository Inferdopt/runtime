import { Link } from "react-router";
import { copy } from "../copy";
import { screenPathOf } from "../lib/livePaths";
import { moduleSubpages } from "../lib/screens";
import { screenPath, useOrg } from "../org";
import { cn } from "../ui/cn";
import { NamedIcon } from "../ui/NamedIcon";
import { PLACE_OFF, PLACE_ON, PLACE_ROW } from "../ui/PageBar";

// The pages of a module with more of them than fit as tabs, beside the page: its main pages, then each further entry's
// under its title („Rücklieferungen“). The platform's sidebar leads between modules.
export function ModuleNavigation({ module, screen }: { module: string; screen: string | undefined }) {
  const org = useOrg();
  const title = org.meta.modules[module]?.title ?? module;
  const pages = moduleSubpages(org.meta, module);
  const groups = [...new Set(pages.map((page) => page.entry ?? null))].map((entry) => [entry, pages.filter((page) => (page.entry ?? null) === entry)] as const);
  return (
    <nav aria-label={copy.frame.moduleScreens(title)} className="flex w-52 shrink-0 flex-col overflow-y-auto px-3 pt-4 pb-3">
      {groups.map(([entry, listed]) => (
        <div key={entry ?? ""} className="mt-5 flex shrink-0 flex-col gap-0.5 first:mt-0">
          {entry && <p className="px-2.5 pb-1 text-meta font-medium text-ink-faint">{entry}</p>}
          {listed.map((page) => (
            <Link
              key={page.screen}
              to={screenPath(org.root, module, page.screen)}
              aria-current={page.screen === screen ? "page" : undefined}
              data-live-path={screenPathOf(page.screen)}
              onClick={() => org.report({ type: "nav.clicked", module, screen: page.screen, attrs: { target: "page" } })}
              className={cn(PLACE_ROW, page.screen === screen ? PLACE_ON : PLACE_OFF)}
            >
              {page.icon && <NamedIcon name={page.icon} className="size-4 shrink-0" />}
              <span className="min-w-0 flex-1 truncate">{page.label}</span>
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}
