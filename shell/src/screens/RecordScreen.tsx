import { ArrowLeft, ArrowRight, Download, Ellipsis, FileText, Lock, Paperclip, Plus, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ApiError, downloads, messageOf, type DataRecord, type Field, type RecordScreen as RecordScreenSpec, type RelatedGroup, type RelatedSpec, type Section } from "../api";
import { ChoiceBadge, FieldValue } from "../fields/FieldValue";
import { isBlank } from "../lib/format";
import { copy } from "../copy";
import { actionPathOf } from "../lib/livePaths";
import { fieldMove, holdsFor, recordActions, recordLayout, relatedGroups, relatedSpec, sectionNeed } from "../lib/screens";
import { useLoad } from "../lib/useLoad";
import { entityOf, listPath, recordPath, refPath, useModule, useOrg, useTitle } from "../org";
import { useActionFlow } from "../record/actions";
import { Checklist } from "../record/Checklist";
import { ChildTable } from "../record/ChildTable";
import { CreateDialog } from "../record/CreateDialog";
import { useStartCreate } from "../record/CreatePage";
import { Fact, type FactLayout, type Write } from "../record/Fact";
import { download, isPhoto } from "../files/links";
import { Files } from "../record/Files";
import { JobLines } from "../record/JobLines";
import { PhotoButtons, Photos } from "../record/Photos";
import { Stages } from "../record/Stages";
import { Timeline } from "../record/Timeline";
import { Button, TEXT_LINK, VALUE_LINK } from "../ui/Button";
import { cn } from "../ui/cn";
import { ConfirmDialog } from "../ui/Dialog";
import { LoadProblem, Notice, SectionHead, SkeletonRows, Tabs, type TabItem } from "../ui/layout";
import { MENU_ROW, Popover } from "../ui/Popover";
import { Foot } from "../ui/Sheet";
import { useToast } from "../ui/Toast";
import { useNarrow } from "../ui/width";
import { RecordTable } from "./ListScreen";
import { ModuleBar } from "./ModuleBar";
import { ModulePart } from "./ModulePart";
import { recordReads } from "./reads";
import type { ScreenProps } from "./ModuleScreen";

// what a record offers as buttons in its header (the next step and one more); the rest go behind "Mehr"
const SHOWN_ACTIONS = 2;
const CLOSE = "order-last -mr-2 grid size-8 shrink-0 place-items-center rounded-control text-ink-muted transition-colors duration-100 hover:bg-surface-tint hover:text-ink touch:size-11";
// the records made from this one that its band names (the invoices of an order); more are in their tab
const CHAIN_LINKS = 2;
type Offered = { key: string; label: string; run: () => void; action?: string; plus?: boolean };
// a section's room on both sides of its content (px-5), with the line between sections
const SECTION_PAD_PX = 40;
const TITLED = new Set(["ref", "person", "file"]);
// A column that holds addresses or running text gets more of the width than one of short facts.

const FILES = "files";
const TIMELINE = "timeline";
const relatedTab = (group: RelatedGroup) => `related:${group.module}.${group.entity}.${group.via}`;

// The records of a group, in the columns the record screen chose for them, else those of their own list.
function RelatedRows({ group, spec }: { group: RelatedGroup; spec?: RelatedSpec }) {
  const org = useOrg();
  const found = org.meta.modules[group.module];
  const entity = found?.entities[group.entity];
  if (!entity) return null;
  if (group.items.length === 0) return <Notice title={copy.record.relatedEmpty(entity.label.many)} />;
  const list = entity.list_screen ? found.screens[entity.list_screen] : undefined;
  const chosen = spec?.columns?.length ? spec.columns : list?.kind === "list" ? list.columns : Object.keys(entity.fields).slice(0, 4);
  const columns = chosen.filter((column) => column !== group.via && entity.fields[column]);
  return (
    <div className="-mx-6 narrow:-mx-4">
      <RecordTable entity={entity} columns={columns} items={group.items} onOpen={(item) => recordPath(org, group.module, group.entity, item.id)} />
    </div>
  );
}

// A record open beside its list (a list's `side`): no bar of its own, a way to close it instead of the way back, and
// what changes it tells the list.
// `close` an address, or what closes it on a page written as code (sdk/RecordView.tsx); `roomy`: over a page rather
// than beside a list, it has a record page's room for its buttons.
export type Beside = { close: string | (() => void); onChanged: () => void; roomy?: boolean };

// One record without a long page: what it is on top, its field sections side by side as columns, and everything
// with rows of its own (lines, records of other modules that point here, files, what happened) as tabs below.
export function RecordScreen({ module, name: screenName, screen, id, beside }: ScreenProps<RecordScreenSpec> & { id: string; beside?: Beside }) {
  const org = useOrg();
  const { api } = org;
  const found = useModule(module);
  const entity = entityOf(found, screen.entity);
  const about = { entity: `${module}.${screen.entity}`, id };
  const { columns, tabs: sections } = recordLayout(screen);
  const navigate = useNavigate();
  const toast = useToast();
  const [search, setSearch] = useSearchParams();
  const moreButton = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState(false);
  const [deleting, setDeleting] = useState<{ busy: boolean; problem: string | null } | null>(null);
  const [creating, setCreating] = useState<RelatedGroup | null>(null);
  const startCreate = useStartCreate();
  const [uploading, setUploading] = useState(false);
  const [work, setWork] = useState(0);
  const narrow = useNarrow();

  const reads = recordReads(api, module, screen, id);
  const record = useLoad(...reads.record);
  const lines = useLoad(...reads.lines);
  const related = useLoad(...reads.related);
  const files = useLoad(...reads.files);
  const timeline = useLoad(...reads.timeline);

  // what an action or long work changed: the record, its lines, its story and the files it made (a PDF)
  const changed = () => {
    record.reload();
    lines.reload();
    timeline.reload();
    files.reload();
    beside?.onChanged();
  };
  const flow = useActionFlow(module, (updated) => {
    if (updated) record.set(updated);
    changed();
    setWork((count) => count + 1);
  });
  useTitle(beside ? found.title : (record.data?._title ?? found.title));

  if (record.error && !record.data) {
    const back = listPath(org, module, screen.entity);
    const gone = record.error instanceof ApiError && record.error.status === 404 ? record.error : null;
    return (
      <>
        {!beside && <ModuleBar module={module} screen={entity.list_screen ?? undefined} />}
        {gone && back ? (
          <Notice
            title={gone.message}
            action={
              <Link to={back} className={TEXT_LINK}>
                {copy.record.back(entity.label.many)}
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            }
          />
        ) : (
          <LoadProblem error={record.error} onRetry={record.reload} />
        )}
      </>
    );
  }
  const current = record.data;
  if (!current)
    return (
      <>
        {!beside && <ModuleBar module={module} screen={entity.list_screen ?? undefined} />}
        <SkeletonRows rows={6} className="px-6 narrow:px-4 pt-5" />
      </>
    );

  const write: Write = async (values, titles = {}) => {
    const [name, value] = Object.entries(values)[0] ?? [];
    if (name && entity.fields[name]?.type === "choice" && value !== null) {
      const move = fieldMove(found, screen.entity, name, current, String(value));
      if (move.kind === "action") return flow.start(move.action, current);
      if (move.kind === "refused") return toast({ message: move.reason === "not_now" ? copy.board.notNow(move.action) : copy.board.notAllowed, tone: "danger" });
    }
    const titled = Object.entries(values).filter(([one]) => TITLED.has(entity.fields[one]?.type ?? ""));
    const refs = { ...current._refs, ...Object.fromEntries(titled.map(([one, picked]) => [one, picked === null ? null : { entity: "", id: String(picked), title: titles[one] ?? "" }])) };
    record.set({ ...current, ...values, _refs: refs });
    try {
      record.set(await api.update(module, screen.entity, id, values));
      timeline.reload();
      beside?.onChanged();
    } catch (error) {
      record.set(current);
      throw error;
    }
  };

  const remove = async () => {
    setDeleting({ busy: true, problem: null });
    try {
      await api.remove(module, screen.entity, id);
      toast({ message: copy.record.deleted(current._title) });
      beside?.onChanged();
      if (typeof beside?.close === "function") beside.close();
      else navigate(beside?.close ?? listPath(org, module, screen.entity) ?? `${org.root}/`);
    } catch (error) {
      setDeleting({ busy: false, problem: messageOf(error) });
    }
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const stored = await api.upload(file, [about]);
      toast({ message: copy.record.uploaded(stored.name) });
      files.reload();
      timeline.reload();
    } catch (error) {
      toast({ message: messageOf(error), tone: "danger" });
    } finally {
      setUploading(false);
    }
  };

  const groups = relatedGroups(screen, module, related.data ?? []);
  // a related `when` holds for this record: it offers a new one, and its tab stands even while empty
  const startable = (spec: RelatedSpec | undefined) => !spec?.when || holdsFor(spec.when, entity, current, org.meta.me.id);
  const photoCount = (files.data ?? []).filter((file) => isPhoto(file.mime)).length;
  const layouts = Object.entries(found.exports ?? {}).filter(([, layout]) => layout.for === screen.entity);
  const filesTab = !beside?.roomy || (files.data?.length ?? 0) > 0;
  const tabs: TabItem<string>[] = [
    ...sections.map((section, index) => ({ value: `section:${index}`, label: section.title, count: (section.photos ? photoCount : lines.data?.[index]?.length) || undefined })),
    ...groups.filter((one) => one.total > 0 || startable(relatedSpec(screen, module, one))).map((group) => ({ value: relatedTab(group), label: relatedSpec(screen, module, group)?.title ?? group.label, count: group.total || undefined })),
    // in the panel over a page the files have a tab only once there are some; till then „Datei hochladen“ stands beside the history
    ...(filesTab ? [{ value: FILES, label: copy.record.files, count: files.data?.length || undefined }] : []),
    { value: TIMELINE, label: sections.some((one) => one.title === copy.record.timeline) ? copy.record.notesAndTimeline : copy.record.timeline },
  ];
  const wanted = search.get("tab");
  const tab = tabs.find((item) => item.value === wanted)?.value ?? tabs[0]?.value ?? TIMELINE;
  const section: Section | undefined = sections[Number(tab.split(":")[1])];
  const sectionLines = tab.startsWith("section:") ? lines.data?.[Number(tab.split(":")[1])] : null;
  const group = groups.find((one) => relatedTab(one) === tab);
  const groupEntity = group && org.meta.modules[group.module]?.entities[group.entity];
  const groupList = group && listPath(org, group.module, group.entity, { filters: { [group.via]: id }, fixed: null });
  // a new record that points here gets a page of its own, this record already filled in
  const startCreating = (target: RelatedGroup) => {
    if (!startCreate(target.module, target.entity, { initial: { [target.via]: id }, titles: { [target.via]: current._title } })) setCreating(target);
  };
  // what the record screen offers to start from here (a customer's next offer, order, invoice)
  const starts = (screen.related ?? []).flatMap((spec) => {
    if (!spec.create || !startable(spec)) return [];
    const target = groups.find((one) => relatedSpec(screen, module, one) === spec);
    const label = target && org.meta.modules[target.module]?.entities[target.entity];
    return target && label?.can.create ? [{ group: target, label: copy.record.create(label.label.one) }] : [];
  });
  const list = listPath(org, module, screen.entity);
  const removable = Boolean(current._can?.delete) && !current._locked;
  const needs = columns.map((column) => sectionNeed(column, entity.fields, current));
  // the band over the record: a choice as a badge beside the title, the key facts under it
  const badgeName = screen.header?.badge;
  const badge = badgeName && entity.fields[badgeName] ? { name: badgeName, field: entity.fields[badgeName] as Field } : null;
  // the band names what the columns below do not show already
  const inColumns = new Set(columns.flatMap((column) => column.fields ?? []));
  const keyFacts = (screen.header?.fields ?? []).flatMap((name) => (entity.fields[name] && !inColumns.has(name) ? [{ name, field: entity.fields[name] as Field }] : []));
  // the records this one comes from and those made from it, each a link: the order of an offer and its invoices
  const chain = groups.filter((one) => one.total > 0 && relatedSpec(screen, module, one)?.header);
  // the steps of another choice under the title; a step is a button for whoever may change the record
  const stagesName = screen.header?.stages;
  const stages = stagesName && entity.fields[stagesName]?.type === "choice" ? { name: stagesName, field: entity.fields[stagesName] as Field } : null;
  const mayChange = Boolean(current._can?.update) && !current._locked;
  const canStage = (name: string) => (option: string) => mayChange && fieldMove(found, screen.entity, name, current, option).kind !== "refused";

  // What the record offers, the next step first: its first action, else the first record to start from here; then
  // the records to start, then its other actions. The first is the one filled button; one more stands beside it (none
  // beside a list or narrow, where the strip at the bottom holds the first), the rest behind "Mehr".
  // The first document its actions make (an order's confirmation) stands in the band as a button that shows it,
  // where it is downloaded; further ones (its delivery note) wait behind "Mehr".
  const offers = recordActions(found, screen.entity, current);
  const [firstDocument, ...laterDocuments] = offers.filter(([, action]) => action.document);
  const documents = firstDocument ? [firstDocument] : [];
  const own: Offered[] = offers.filter(([, action]) => !action.document).map(([name, action]) => ({ key: name, label: action.label, action: name, run: () => flow.start(name, current) }));
  const started: Offered[] = starts.map((start) => ({ key: relatedTab(start.group), label: start.label, plus: true, run: () => startCreating(start.group) }));
  const offered = own.length > 0 ? [own[0] as Offered, ...started, ...own.slice(1)] : started;
  const shown = offered.slice(0, narrow ? 1 : beside && !beside.roomy ? 1 : SHOWN_ACTIONS);
  const hidden = [...offered.slice(shown.length), ...laterDocuments.map(([name, action]): Offered => ({ key: name, label: action.label, action: name, run: () => flow.start(name, current) }))];
  const more = hidden.length > 0 || removable || layouts.length > 0;
  const busyHidden = hidden.some((one) => one.action && flow.busy?.startsWith(one.action));
  const actions = (shown.length > 0 || more) && (
    <div className="flex shrink-0 items-center gap-2 narrow:min-w-0 narrow:flex-1 narrow:justify-end">
      {shown.map((one, index) => (
        <Button key={one.key} variant={index === 0 ? "primary" : "secondary"} size="lg" data-live-path={one.action && actionPathOf(one.action)} loading={Boolean(one.action) && flow.busy === one.action} onClick={one.run} className="min-w-0 narrow:flex-1">
          {one.plus && <Plus className="size-4" aria-hidden />}
          <span className="truncate">{one.label}</span>
        </Button>
      ))}
      {more && (
        <Button ref={moreButton} variant="ghost" size="largeIcon" aria-label={copy.record.more} aria-haspopup="menu" aria-expanded={menu} loading={busyHidden} onClick={() => setMenu(true)}>
          {!busyHidden && <Ellipsis className="size-4" aria-hidden />}
        </Button>
      )}
    </div>
  );
  const trailing =
    group && groupEntity ? (
      <>
        {groupList && group.total > 0 && (
          <Link to={groupList} className={TEXT_LINK}>
            {copy.record.seeAll}
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        )}
        {groupEntity.can.create && startable(relatedSpec(screen, module, group)) && (
          <Button size="sm" onClick={() => startCreating(group)}>
            <Plus className="size-4" aria-hidden />
            {copy.record.create(groupEntity.label.one)}
          </Button>
        )}
      </>
    ) : section?.photos ? (
      <PhotoButtons
        about={about}
        onAdded={() => {
          files.reload();
          timeline.reload();
        }}
      />
    ) : tab === FILES || (!filesTab && tab === TIMELINE) ? (
      <Button size="sm" loading={uploading} onClick={() => fileInput.current?.click()}>
        {!uploading && <Paperclip className="size-4" aria-hidden />}
        {copy.record.upload}
      </Button>
    ) : null;

  const facts = (names: string[], layout: FactLayout) => names.filter((name) => entity.fields[name]).map((name) => <Fact key={name} module={module} entity={screen.entity} name={name} field={entity.fields[name] as Field} record={current} layout={entity.fields[name]?.type === "longtext" ? "stacked" : layout} onWrite={write} />);

  return (
    <>
      {!beside && <ModuleBar module={module} screen={entity.list_screen ?? undefined} own={false} />}
      {/* when the fields take more room than there is (a narrow frame), the record scrolls and its tabs keep theirs */}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto narrow:px-4", beside?.roomy ? "px-5" : "px-6")}>
        {/* in the panel over a page the buttons stand under the name, which keeps its whole width */}
        <div className={cn("flex min-h-[68px] shrink-0 items-center gap-2 narrow:min-h-16 narrow:py-2", beside?.roomy && "flex-wrap gap-y-3 pt-4 pb-4 narrow:pt-2")}>
          {beside &&
            (typeof beside.close === "string" ? (
              <Link to={beside.close} aria-label={copy.record.close} title={copy.record.close} className={CLOSE}>
                <X className="size-4" aria-hidden />
              </Link>
            ) : (
              <button type="button" onClick={beside.close} aria-label={copy.record.close} title={copy.record.close} className={cn(CLOSE, beside.roomy && "ml-auto")}>
                <X className="size-4" aria-hidden />
              </button>
            ))}
          {list && !beside && (
            <Link to={list} aria-label={copy.record.back(entity.label.many)} title={copy.record.back(entity.label.many)} className="-ml-2 grid size-8 shrink-0 place-items-center rounded-control text-ink-muted transition-colors duration-100 hover:bg-surface-tint hover:text-ink touch:size-11">
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
          )}
          {/* narrow, a long name takes a second line instead of being cut */}
          <h2 className={cn("min-w-0 truncate text-heading font-semibold tracking-[-0.02em] text-ink narrow:line-clamp-2 narrow:text-title narrow:whitespace-normal", beside?.roomy && "text-title")}>{current._title}</h2>
          {badge && !isBlank(current[badge.name]) && <ChoiceBadge field={badge.field} value={String(current[badge.name])} />}
          {actions && (narrow ? <Foot>{actions}</Foot> : <div className={beside?.roomy ? "order-last w-full" : "ml-auto"}>{actions}</div>)}
        </div>
        {stages && <Stages field={stages.field} value={current[stages.name] === null || current[stages.name] === undefined ? null : String(current[stages.name])} canPick={canStage(stages.name)} onPick={(option) => void write({ [stages.name]: option }).catch((error: unknown) => toast({ message: messageOf(error), tone: "danger" }))} />}
        {(keyFacts.length > 0 || chain.length > 0 || documents.length > 0) && (
          // the key facts the manifest names, under the title: what one looks for first on this record
          <div className="-mt-2 mb-3 flex shrink-0 flex-wrap items-end gap-x-8 gap-y-2 border-b border-hairline pb-3 narrow:-mt-1 narrow:gap-x-5">
            <dl className="contents">
              {keyFacts.map(({ name, field }) => {
                const to = refPath(org, current, name);
                return (
                  <div key={name} className="flex min-w-0 flex-col">
                    <dt className="text-meta text-ink-muted">{field.label ?? name}</dt>
                    <dd className="truncate text-body font-medium text-ink">
                      {to ? (
                        <Link to={to} className={VALUE_LINK}>
                          <FieldValue field={field} name={name} record={current} rich />
                        </Link>
                      ) : field.type === "url" && typeof current[name] === "string" && current[name] ? (
                        // a web address is a link, in the link colour, opened beside the app
                        <a href={current[name]} target="_blank" rel="noreferrer" className={VALUE_LINK}>
                          {current[name].replace(/^https?:\/\//, "").replace(/\/$/, "")}
                        </a>
                      ) : (
                        <FieldValue field={field} name={name} record={current} rich />
                      )}
                    </dd>
                  </div>
                );
              })}
              {chain.map((one) => {
                const made = org.meta.modules[one.module]?.entities[one.entity];
                return (
                  <div key={relatedTab(one)} className="flex min-w-0 flex-col">
                    <dt className="text-meta text-ink-muted">{relatedSpec(screen, module, one)?.title ?? (one.total === 1 ? made?.label.one : one.label)}</dt>
                    <dd className="flex min-w-0 gap-3 text-body font-medium">
                      {one.items.slice(0, CHAIN_LINKS).map((item) => (
                        <Link key={item.id} to={recordPath(org, one.module, one.entity, item.id) ?? ""} className={cn(VALUE_LINK, "truncate")}>
                          {item._title}
                        </Link>
                      ))}
                      {one.total > CHAIN_LINKS && (
                        <button type="button" onClick={() => setSearch({ tab: relatedTab(one) })} className="shrink-0 text-ink-muted hover:text-ink">
                          {copy.record.andMore(one.total - CHAIN_LINKS)}
                        </button>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
            {documents.length > 0 && (
              <div className="ml-auto flex shrink-0 items-center gap-2">
                {documents.map(([name, action]) => (
                  <Button key={name} size="sm" data-live-path={actionPathOf(name)} loading={flow.busy === name} onClick={() => flow.start(name, current)}>
                    {flow.busy !== name && <FileText className="size-4" aria-hidden />}
                    {action.label}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}

        {current._locked && (
          <p role="status" className="-mt-1 mb-3 flex shrink-0 items-center gap-2 text-small text-ink-muted">
            <Lock className="size-3.5 shrink-0" aria-hidden />
            {copy.record.locked}
          </p>
        )}
        <JobLines about={about} version={work} onFinished={changed} />
        {columns.length === 1 ? (
          <section className="shrink-0">
            <SectionHead title={columns[0]?.title ?? ""} />
            {/* in the panel one under the other: two columns there would break a short title over two lines */}
            <div className={cn("grid gap-x-12 gap-y-0.5 py-2", beside?.roomy ? "grid-cols-1" : "grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))]")}>{facts(columns[0]?.fields ?? [], "row")}</div>
          </section>
        ) : (
          // Every section starts from the least it needs (its labels beside a short value) and gets a share of what
          // is left by what it needs: a long value takes a second line before it is cut. A section that no longer
          // has its least goes to the next row instead of running into its neighbour; the line left of the first
          // section of each row falls outside the row and is not drawn.
          <div className="-ml-5 flex shrink-0 flex-wrap gap-y-3 overflow-x-clip narrow:ml-0 narrow:flex-col narrow:overflow-x-visible">
            {columns.map((column, index) => {
              const { need, least } = needs[index] ?? { need: 0, least: 0 };
              return (
                <section key={column.title} style={narrow ? undefined : { flex: `${need} 0 ${least + SECTION_PAD_PX}px` }} className="-ml-px min-w-0 border-l border-hairline px-5 narrow:ml-0 narrow:border-l-0 narrow:px-0">
                  <SectionHead title={column.title} />
                  <div className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5 py-2 narrow:grid-cols-1 narrow:gap-y-0">{facts(column.fields ?? [], "grid")}</div>
                </section>
              );
            })}
          </div>
        )}

        <div className="mt-3 flex min-h-72 flex-1 flex-col">
          <Tabs
            label={copy.record.sections}
            tabs={tabs}
            value={tab}
            onChange={(value) =>
              setSearch(
                (before) => {
                  // the rest of the address stays: beside a list it holds the list's own state
                  const next = new URLSearchParams(before);
                  if (value === tabs[0]?.value) next.delete("tab");
                  else next.set("tab", value);
                  return next;
                },
                { replace: true },
              )
            }
            trailing={narrow ? null : trailing}
          />
          <div role="tabpanel" className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2">
            {narrow && trailing && <div className="flex items-center justify-end gap-3 pt-2">{trailing}</div>}
            {section?.children && section.check && sectionLines && found.entities[section.children]?.fields[section.check] && (
              <Checklist module={module} child={section.children} entity={entityOf(found, section.children)} parent={screen.entity} parentId={id} columns={section.columns ?? []} check={section.check} items={sectionLines} canWrite={mayChange} onChanged={changed} />
            )}
            {section?.children && !(section.check && found.entities[section.children]?.fields[section.check]) && sectionLines && found.entities[section.children] && (
              <ChildTable module={module} child={section.children} entity={entityOf(found, section.children)} parent={screen.entity} parentId={id} columns={section.columns ?? []} items={sectionLines} canWrite={Boolean(current._can?.update) && !current._locked} onChanged={changed} />
            )}
            {section?.component && <ModulePart module={module} screen={screenName} component={section.component} recordId={id} stamp={current.updated_at} />}
            {section?.photos && (files.error ? <LoadProblem error={files.error} onRetry={files.reload} /> : <Photos files={files.data ?? []} />)}
            {section?.fields && <div className="grid max-w-4xl grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-x-12 gap-y-0.5 py-3">{facts(section.fields, "row")}</div>}
            {group && <RelatedRows group={group} spec={relatedSpec(screen, module, group)} />}
            {tab === FILES && (files.error ? <LoadProblem error={files.error} onRetry={files.reload} /> : <Files files={files.data ?? []} title={current._title} />)}
            {tab === TIMELINE && (timeline.error ? <LoadProblem error={timeline.error} onRetry={timeline.reload} /> : <Timeline about={about} entries={timeline.data ?? []} onNoted={timeline.reload} />)}
          </div>
        </div>
      </div>

      <input ref={fileInput} type="file" hidden aria-label={copy.record.upload} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} />
      {menu && (
        <Popover anchor={moreButton} onClose={() => setMenu(false)} width={260} align="end" className="py-1">
          <div role="menu">
            {layouts.map(([name, layout]) => (
              <button
                key={name}
                type="button"
                role="menuitem"
                className={MENU_ROW}
                onClick={() => {
                  setMenu(false);
                  download(api, downloads.layout(module, name, { record: id })).catch((error: unknown) => toast({ message: messageOf(error), tone: "danger" }));
                }}
              >
                <Download className="size-4" aria-hidden />
                <span className="truncate">{copy.exchange.layout(layout.label)}</span>
              </button>
            ))}
            {hidden.map((one) => ({ key: one.key, label: one.label, icon: one.plus ? Plus : null, live: one.action, run: one.run })).map((row) => (
              <button
                key={row.key}
                type="button"
                role="menuitem"
                data-live-path={row.live && actionPathOf(row.live)}
                className={MENU_ROW}
                onClick={() => {
                  setMenu(false);
                  row.run();
                }}
              >
                {row.icon && <row.icon className="size-4" aria-hidden />}
                <span className="truncate">{row.label}</span>
              </button>
            ))}
            {removable && (
              <button
                type="button"
                role="menuitem"
                className={cn(MENU_ROW, "hover:text-danger", hidden.length + layouts.length > 0 && "mt-1 border-t border-hairline pt-1")}
                onClick={() => {
                  setMenu(false);
                  setDeleting({ busy: false, problem: null });
                }}
              >
                <Trash2 className="size-4" aria-hidden />
                {copy.record.delete}
              </button>
            )}
          </div>
        </Popover>
      )}
      {deleting && <ConfirmDialog title={copy.record.deleteTitle(entity.label.one)} text={copy.record.deleteText(current._title)} confirmLabel={copy.record.delete} busy={deleting.busy} error={deleting.problem} onConfirm={() => void remove()} onClose={() => setDeleting(null)} />}
      {creating && (
        <CreateDialog
          module={creating.module}
          entityName={creating.entity}
          initial={{ [creating.via]: id }}
          initialTitles={{ [creating.via]: current._title }}
          onClose={() => setCreating(null)}
          onCreated={(created: DataRecord) => {
            setCreating(null);
            const to = recordPath(org, creating.module, creating.entity, created.id);
            if (to) navigate(to);
            else related.reload();
          }}
        />
      )}
      {flow.dialog}
    </>
  );
}
