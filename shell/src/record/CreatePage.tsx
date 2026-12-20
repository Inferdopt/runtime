import { ArrowLeft } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import type { Field, RecordScreen as RecordScreenSpec, Snap, Value } from "../api";
import { copy } from "../copy";
import { newDraft } from "../fields/draft";
import { FieldEditor } from "../fields/FieldEditor";
import { FormFields } from "../fields/FormFields";
import { useOnlyChoice } from "../fields/pickers";
import { useForm } from "../fields/useForm";
import { usePreview } from "../fields/usePreview";
import { parseDate, periodCount } from "../lib/format";
import { formFields, recordLayout } from "../lib/screens";
import { createPath, entityOf, listPath, recordPath, useModule, useOrg, useTitle } from "../org";
import { ModuleBar } from "../screens/ModuleBar";
import { Button } from "../ui/Button";
import { ErrorText, Switch } from "../ui/controls";
import { SectionHead } from "../ui/layout";
import { useToast } from "../ui/Toast";

// What the place that opened the page already knows: a parent, a day of the calendar, where to go back to.
type Given = { initial?: Record<string, Value>; titles?: Record<string, string>; back?: string };

// Opens the page that makes a new record, when the entity has a record screen to lay it out; false otherwise, and the
// caller falls back to the dialog.
export function useStartCreate(): (module: string, entity: string, given?: Omit<Given, "back">) => boolean {
  const org = useOrg();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return (module, entity, given = {}) => {
    const to = createPath(org, module, entity);
    if (!to) return false;
    navigate(to, { state: { ...given, back: `${pathname}${search}` } satisfies Given });
    return true;
  };
}

// "Anlegen" as a page of its own that fits the screen: what the record shows on top (its column sections) side by
// side, plus what must be filled and its files (an article's picture), in their own section; the rest is added on the
// record. While the person types, the runtime works out
// the rest (an article's name and price, the only contact) and the fields they did not type show it.
export function CreatePage({ module, screen }: { module: string; screen: RecordScreenSpec }) {
  const org = useOrg();
  const { api, meta, report } = org;
  const found = useModule(module);
  const entity = entityOf(found, screen.entity);
  const navigate = useNavigate();
  const given = (useLocation().state ?? {}) as Given;
  const initial = given.initial ?? {};
  const { columns, tabs } = recordLayout(screen);
  const top = new Set(columns.flatMap((section) => section.fields ?? []));
  const names = formFields(entity, screen, found.actions).filter((name) => top.has(name) || entity.fields[name]?.required || entity.fields[name]?.type === "file");
  const form = useForm(entity.fields, names, () => newDraft(entity.fields, names, meta.me, initial, given.titles ?? {}));
  const preview = usePreview(module, screen.entity, entity.fields, names, form, initial);
  useOnlyChoice(module, entity.fields, names, form);
  const toast = useToast();
  const created = useRef(false);
  const about = `${module}.${screen.entity}`;
  const title = copy.record.create(entity.label.one);
  const back = given.back ?? listPath(org, module, screen.entity) ?? `${org.root}/`;
  useTitle(title);

  useEffect(() => {
    report({ type: "form.opened", module, attrs: { form: "create", entity: about } });
    return () => {
      if (!created.current) report({ type: "form.cancelled", module, attrs: { form: "create", entity: about } });
    };
  }, [report, module, about]);

  const placed = new Set<string>();
  const sections = [...columns, ...tabs]
    .map((section) => {
      const fields = section.fields ?? [];
      const editable = fields.filter((name) => names.includes(name) && !placed.has(name));
      editable.forEach((name) => placed.add(name));
      return { title: section.title, names: editable, computed: fields.filter((name) => entity.fields[name]?.formula) };
    })
    .filter((section) => section.names.length > 0);
  const rest = names.filter((name) => !placed.has(name));
  if (rest.length > 0) {
    if (sections[0]) sections[0].names.push(...rest);
    else sections.push({ title: entity.label.one, names: rest, computed: [] });
  }
  const required = names.some((name) => entity.fields[name]?.required);
  // a field that holds a week or a month: the form may make one record for each of several
  const snapped = names.find((name) => entity.fields[name]?.snap);
  const snap = snapped ? entity.fields[snapped]?.snap : null;
  const [series, setSeries] = useState<{ on: boolean; until: string }>({ on: false, until: "" });
  const [untilProblem, setUntilProblem] = useState<string | null>(null);

  const send = () =>
    form.submit(async (values) => {
      // only what was typed: the rest the runtime works out again, as the preview showed it
      const typed = { ...initial, ...form.typed(values) };
      if (series.on && snapped && snap) {
        const until = parseDate(series.until);
        if (!until) {
          setUntilProblem(copy.errors.date);
          return;
        }
        const { items } = await api.createSeries(module, screen.entity, { ...typed, [snapped]: values[snapped] ?? null }, snapped, until);
        created.current = true;
        toast({ message: items.length === 1 && items[0] ? copy.record.created(items[0]._title) : copy.record.createdMany(items.length, entity.label.many) });
        navigate(back, { replace: true });
        return;
      }
      const record = await api.create(module, screen.entity, typed);
      created.current = true;
      toast({ message: copy.record.created(record._title) });
      navigate(recordPath(org, module, screen.entity, record.id) ?? back, { replace: true });
    });

  return (
    <>
      <ModuleBar module={module} screen={entity.list_screen ?? undefined} own={false} />
      <form
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-8 narrow:px-4"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <div className="flex min-h-[68px] shrink-0 items-center gap-2 narrow:min-h-16 narrow:py-2">
          <Link to={back} aria-label={copy.record.cancel} title={copy.record.cancel} className="-ml-2 grid size-8 shrink-0 place-items-center rounded-control text-ink-muted transition-colors duration-100 hover:bg-surface-tint hover:text-ink touch:size-11">
            <ArrowLeft className="size-4" aria-hidden />
          </Link>
          <h2 className="min-w-0 truncate text-heading font-semibold tracking-[-0.02em] text-ink narrow:text-title">{title}</h2>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Button variant="ghost" onClick={() => navigate(back)} disabled={form.busy}>
              {copy.record.cancel}
            </Button>
            <Button type="submit" variant="primary" loading={form.busy}>
              {copy.record.createSubmit}
            </Button>
          </div>
        </div>
        {required && <p className="-mt-2 mb-2 text-small text-ink-muted">{copy.record.requiredHint}</p>}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-x-8 gap-y-6">
          {sections.map((section) => (
            <section key={section.title} className="flex min-w-0 flex-col gap-3">
              <SectionHead title={section.title} />
              <FormFields module={module} fields={entity.fields} names={section.names} draft={form.draft} errors={form.errors} computed={section.computed} shown={preview.values} compact onChange={form.change} />
              {snapped && snap && section.names.includes(snapped) && (
                <Series
                  module={module}
                  snap={snap}
                  from={String(form.draft.values[snapped] ?? "")}
                  value={series}
                  problem={untilProblem}
                  onChange={(next) => {
                    setSeries(next);
                    setUntilProblem(null);
                  }}
                />
              )}
            </section>
          ))}
        </div>
        {form.problem && <ErrorText>{form.problem}</ErrorText>}
      </form>
    </>
  );
}

// "Für mehrere Wochen anlegen": up to which week (or month) the same record is made once for each, and how many that are.
function Series({ module, snap, from, value, problem, onChange }: { module: string; snap: Snap; from: string; value: { on: boolean; until: string }; problem: string | null; onChange: (value: { on: boolean; until: string }) => void }) {
  const id = useId();
  const label = copy.record.series(snap);
  const [first, last] = [parseDate(from), parseDate(value.until)];
  const count = first && last ? periodCount(snap, first, last) : null;
  const until: Field = { type: "date", snap, label: copy.record.seriesUntil(snap) };
  return (
    <div className="flex flex-col gap-3">
      <span className="flex items-center gap-3">
        <Switch id={id} label={label} checked={value.on} onChange={(on) => onChange({ on, until: value.until || from })} />
        <label htmlFor={id} className="text-body text-ink">
          {label}
        </label>
      </span>
      {value.on && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-until`} className="text-small font-medium text-ink">
            {until.label}
          </label>
          <FieldEditor id={`${id}-until`} module={module} field={until} label={until.label ?? ""} value={value.until || null} invalid={Boolean(problem) || count === 0} onChange={(typed) => onChange({ on: true, until: String(typed ?? "") })} />
          {problem ? <ErrorText>{problem}</ErrorText> : count === 0 ? <ErrorText>{copy.record.seriesBackwards(snap)}</ErrorText> : count ? <p className="text-small text-ink-muted">{copy.record.seriesCount(count, snap)}</p> : null}
        </div>
      )}
    </div>
  );
}
