import { FileUp, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { Manifest, Row } from "../lib/manifest";
import type { Meta } from "../api";
import { copy } from "../copy";
import { drawing } from "../extensions";
import { placesImport } from "../lib/customScreen";
import { mainEntity, writtenAsCode } from "../lib/screens";
import { takesText } from "../lib/typing";
import { OrgContext, useOrg, type Org } from "../org";
import { useStartCreate } from "../record/CreatePage";
import { ImportDialog } from "../record/ImportDialog";
import { WayInContext } from "../sdk/host";
import { Button } from "../ui/Button";
import { FootContext, FootStrip } from "../ui/Sheet";
import { useNarrow } from "../ui/width";

// Modules this person has seen a record of, while the page lives: they never show examples again.
const filled = new Set<string>();
// a page's own button that makes a record of the entity it names (screens/*): it leads to the real create page
const CREATES = "[data-create]";
// The nearest control a press lands on, and of those what only looks around: a link inside the app, and what says so
// with `data-browse` (a row, card or entry that opens its record, another page of a list or of the days, a record's
// tab, the menu of pages).
const CONTROL = ["a[href]", "button", "input", "select", "textarea", "label", "summary", "[contenteditable]", "[tabindex]", ...["button", "switch", "checkbox", "radio", "menuitem", "option", "tab"].map((role) => `[role="${role}"]`), "[data-browse]"].join(", ");
const BROWSES = 'a[href^="/"], [data-browse]';

// What the module's own meta says, with what the examples' store says about its pages: the examples are drawn from
// the manifest, and who may make a record is what the runtime says for this person.
function withExamples(meta: Meta, module: string, drawn: Meta): Meta {
  const real = meta.modules[module];
  const shown = drawn.modules[module];
  if (!real || !shown) return meta;
  const entities = Object.fromEntries(Object.entries(shown.entities).map(([name, entity]) => [name, { ...entity, can: real.entities[name]?.can ?? { read: true, create: false } }]));
  return { ...meta, modules: { ...meta.modules, [module]: { ...shown, entities, settings: real.settings } } };
}

// A module this person sees no record of yet shows examples instead of empty pages: the rows the workshop drew it
// with, grown from the manifest it has now (live/store.ts), so they fit after every change; an app written as code
// shows them as they are. `place`: each page opened
// asks again (a list's other page or a record's tab does not), and so does `again` after a write, so the first record
// the person makes ends the examples.
// Meta saying the person sees records (`has_records`) spares the asking until something is written; meta saying none
// is asked again, as someone else may have made the first record since.
// Null while it is asked, `false` without examples; a shell built without the part that draws them shows none.
// `own`: a screen the module draws itself brings its own empty page and loads from the runtime only, so it shows none;
// an app written as code (a workshop's) reads through the SDK alone, so its pages show them.
export function useExamples(module: string, place: string, own: boolean): [Org | null | false, () => void] {
  const org = useOrg();
  const key = `${org.root}:${module}`;
  const [shown, setShown] = useState<{ key: string; org: Org | false } | null>(null);
  const [asks, setAsks] = useState(0);
  const again = useCallback(() => setAsks((was) => was + 1), []);
  const found = org.meta.modules[module];
  const tops = Object.entries(found?.entities ?? {}).filter(([, entity]) => !entity.parent && entity.can.read);
  const told = found?.has_records === true && !org.api.cache.wrote();
  const without = !drawing || own || filled.has(key) || !found || found.state !== "ok" || !tops.length || told;
  useEffect(() => {
    if (without || !drawing) return;
    const asked = new AbortController();
    void (async () => {
      const pages = await Promise.all(tops.map(([entity]) => org.api.list(module, entity, { limit: 1 }, asked.signal)));
      if (pages.some((page) => page.total > 0)) {
        filled.add(key);
        return setShown({ key, org: false });
      }
      const [given, liveApp] = await Promise.all([org.api.examples(module, asked.signal), drawing()]);
      const manifest = given.manifest as Manifest;
      const positions = Object.keys(manifest.rights?.positions ?? {});
      const position = org.meta.me.positions.find((held) => positions.includes(held)) ?? null;
      // a workshop's app brings the whole set its preview showed: grown, its lines and totals would no longer fit
      const sample = !writtenAsCode(org.meta, module);
      const drawn = liveApp({ manifest, rows: given.examples as Record<string, Row[]>, position, sample, ...(org.meta.me.name ? { me: org.meta.me.name } : {}) });
      // the pages written as code come from the runtime as ever; what they read are the examples
      setShown({ key, org: { ...org, api: { ...drawn.api, bundle: org.api.bundle }, meta: withExamples(org.meta, module, drawn.meta) } });
    })().catch(() => {
      // examples that cannot be drawn leave the module's own empty pages
      if (!asked.signal.aborted) setShown({ key, org: false });
    });
    return () => asked.abort();
    // `tops` follows `org`; `place` and `asks` ask again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, module, key, place, asks, without]);
  if (without) return [false, again];
  return [shown?.key === key ? shown.org : null, again];
}

// Whether the note offers a file instead of a record: an app written as code whose pages place an import. Null while
// its pages are read.
function useBringsFiles(real: Org, module: string): boolean | null {
  const code = writtenAsCode(real.meta, module);
  const [found, setFound] = useState<{ module: string; files: boolean } | null>(null);
  useEffect(() => {
    if (!code) return;
    let gone = false;
    placesImport(real.api, real.meta, module).then(
      (files) => gone || setFound({ module, files }),
      () => gone || setFound({ module, files: false }),
    );
    return () => {
      gone = true;
    };
  }, [code, real.api, real.meta, module]);
  if (!code) return false;
  return found?.module === module ? found.files : null;
}

// The examples under a calm line that says what they are, with the one way to the module's first real record: a file
// where its pages bring files in (the import's check, then take), else the create page of its main entity. The pages
// stand faded, and the person looks around them without changing anything; the parts that bring a record in (a form,
// an import) stand as they are and work for real (`real`: the frame's organization). `onWritten`: a real write.
export function Examples({ module, real, onWritten, children }: { module: string; real: Org; onWritten: () => void; children: ReactNode }) {
  const org = useOrg();
  const startCreate = useStartCreate();
  const found = org.meta.modules[module];
  const entity = mainEntity(org.meta, module);
  const main = entity ? found?.entities[entity] : undefined;
  const files = useBringsFiles(real, module);
  const own = real.meta.modules[module]?.entities ?? {};
  const into = files ? [entity, ...Object.keys(own)].find((name) => name && !own[name]?.parent && own[name]?.import && own[name]?.can.create) : undefined;
  const [importing, setImporting] = useState(false);
  // what an import took over ends the examples once its dialog closes, so the person sees what it did first
  const imported = useRef(false);
  const narrow = useNarrow();
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  // a part on the page that brings the first record in is the page's one way to it: the line above offers none then
  const [ways, setWays] = useState(0);
  const way = useMemo(
    () => ({
      org: real,
      written: onWritten,
      shown: () => {
        setWays((now) => now + 1);
        return () => setWays((now) => now - 1);
      },
    }),
    [real, onWritten],
  );
  // An example opens as a record does, and its pages are gone through as the real ones; every other press, key that
  // presses and drag inside them does nothing, except a page's own button that makes a record, which opens the create
  // page as the one above does. What is typed into a field stays the person's. A part that brings a record in, and
  // what it opens above the page (its dialog), works.
  const free = (event: MouseEvent | KeyboardEvent | DragEvent) => {
    const target = event.target as Element;
    return Boolean(target.closest("[data-way-in]")) || !(event.currentTarget as Element).contains(target);
  };
  const hold = (event: MouseEvent | KeyboardEvent | DragEvent) => {
    if (free(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const held = (event: MouseEvent | KeyboardEvent) => {
    const target = event.target as Element;
    const { key } = event as KeyboardEvent;
    if (free(event)) return;
    if (event.type === "keydown" && key !== "Enter" && (key !== " " || takesText(target))) return;
    if (target.closest(CONTROL)?.matches(BROWSES)) return;
    hold(event);
    const entity = target.closest(CREATES)?.getAttribute("data-create");
    if (entity) startCreate(module, entity);
  };
  const button = ways > 0 ? null : into ? (
    <Button variant="primary" size="sm" onClick={() => setImporting(true)} className="narrow:ml-9.5">
      <FileUp className="size-4" aria-hidden />
      {copy.exchange.import}
    </Button>
  ) : (
    files !== null &&
    entity &&
    main?.can.create &&
    main.record_screen && (
      <Button variant="primary" size="sm" onClick={() => startCreate(module, entity)} className="narrow:ml-9.5">
        <Plus className="size-4" aria-hidden />
        {copy.record.create(main.label.one)}
      </Button>
    )
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* the sentence keeps its whole width; where the button does not fit beside it (narrow), it goes below */}
      <div role="note" className="mx-6 mt-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-panel border border-brand-strong/25 bg-brand-strong/5 px-4 py-2.5 narrow:mx-4">
        <div className="flex min-w-0 flex-auto items-center gap-3">
          <span className="example-dots" aria-hidden />
          <p className="min-w-0 text-body text-ink">{copy.preview.note}</p>
        </div>
        {button}
      </div>
      {importing && into && (
        <OrgContext.Provider value={real}>
          <ImportDialog
            module={module}
            entityName={into}
            entity={own[into]!}
            onChanged={() => {
              imported.current = true;
            }}
            onClose={() => {
              setImporting(false);
              if (imported.current) onWritten();
            }}
          />
        </OrgContext.Provider>
      )}
      <div data-examples className="flex min-h-0 flex-1 flex-col select-none" onClickCapture={held} onKeyDownCapture={held} onDragStartCapture={hold} onDropCapture={hold}>
        {/* narrow, what a page puts into the bottom strip stays among the examples, faded as they are, in a strip of their own */}
        <WayInContext.Provider value={way}>
          <FootContext.Provider value={narrow ? strip : null}>{children}</FootContext.Provider>
        </WayInContext.Provider>
        {narrow && <FootStrip onStrip={setStrip} />}
      </div>
    </div>
  );
}
