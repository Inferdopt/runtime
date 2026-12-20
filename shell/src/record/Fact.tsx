import { ArrowUpRight, Camera, ExternalLink, Mail, Paperclip, PenLine, Phone, type LucideIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router";
import { downloads, messageOf, type DataRecord, type Field, type Value } from "../api";
import { copy } from "../copy";
import { DayInput, SpanButton } from "../fields/DayInput";
import { isTyped } from "../fields/draft";
import { fromNativeDate, INPUT_MODES, nativeDate } from "../fields/FieldEditor";
import { FieldValue } from "../fields/FieldValue";
import { FieldPicker, isPicked } from "../fields/pickers";
import { download } from "../files/links";
import { Thumbnail, Viewer } from "../files/Viewer";
import { editText, isBlank, parseInput, typedText, typingProblem } from "../lib/format";
import { fieldPathOf } from "../lib/livePaths";
import { refPath, useOrg } from "../org";
import { VALUE_LINK } from "../ui/Button";
import { cn } from "../ui/cn";
import { ErrorText, FIELD, Switch } from "../ui/controls";
import { useTouch } from "../ui/width";

// several fields at once where one control fills them (the two days of a span); `titles` for references
export type Write = (values: Record<string, Value>, titles?: Record<string, string>) => Promise<void>;

const REACH: Partial<Record<Field["type"], { icon: LucideIcon; href: (value: string) => string }>> = {
  email: { icon: Mail, href: (value) => `mailto:${value}` },
  phone: { icon: Phone, href: (value) => `tel:${value.replace(/[^\d+]/g, "")}` },
  url: { icon: ExternalLink, href: (value) => value },
};

// A value that is longer than its place runs onto a second line before anything of it is cut.
const WHOLE = "line-clamp-2 py-1 leading-snug [overflow-wrap:anywhere]";
// Figures, dates and choices are never broken.
const ONE_LINE = new Set<Field["type"]>(["int", "decimal", "money", "percent", "date", "datetime", "choice"]);
const VALUE = "-ml-2 flex min-h-8 w-[calc(100%+0.5rem)] min-w-0 items-center rounded-inner px-2 text-left text-body text-ink";
// a finger has no hover: the way to call, write or open stays in sight, beside the value instead of over it
const REACHABLE = "touch:w-auto touch:min-w-0 touch:flex-1";
const REACH_SIGN = "absolute top-0 right-0 grid size-8 place-items-center rounded-inner bg-surface-sunken text-ink-muted opacity-0 transition-opacity duration-100 group-hover/fact:opacity-100 hover:text-ink focus-visible:opacity-100 touch:static touch:size-11 touch:shrink-0 touch:text-brand-strong touch:opacity-100";

// One field of a record: its label and its value. Whoever may change the record changes it right here: a click
// (or Enter) on the value turns it into its control, Enter or leaving saves, Esc keeps the old value. What the
// server says about the value is shown under it.
// `grid`: label and value are two cells of the section's grid, so all values of a column start on one line.
// `row`: label in a fixed column of its own. `stacked`: the label above, for running text.
export type FactLayout = "grid" | "row" | "stacked";

export function Fact({ module, entity, name, field, record, layout = "grid", onWrite }: { module: string; entity: string; name: string; field: Field; record: DataRecord; layout?: FactLayout; onWrite: Write }) {
  const org = useOrg();
  const { api } = org;
  // a reference leads to its record: the value itself where it cannot be changed, else a sign beside it
  const leads = field.type === "ref" ? refPath(org, record, name) : null;
  const touch = useTouch();
  const label = field.label || name;
  const value = (record[name] ?? null) as Value;
  const editable = !field.readonly && Boolean(record._can?.update) && !record._locked;
  const anchor = useRef<HTMLButtonElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async (next: Value, title?: string, text?: string) => {
    setProblem(null);
    try {
      await onWrite({ [name]: next }, title === undefined ? undefined : { [name]: title });
    } catch (error) {
      setProblem(messageOf(error));
      if (text !== undefined) setTyped(text);
    }
  };

  // `text`: a day picked from the month, saved before the typed text has caught up
  const commit = (text = typed) => {
    if (text === null) return;
    const parsed = parseInput(field, text);
    if (!parsed.ok) return setProblem(parsed.message);
    setTyped(null);
    if (parsed.value === value || (isBlank(parsed.value) && isBlank(value))) return setProblem(null);
    void save(parsed.value, undefined, text);
  };

  // a span (`dates`) is picked into its two days, which the module turns into its text
  const span = field.dates && record._can?.update && !record._locked ? field.dates : null;
  const saveSpan = async (from: string | null, to: string | null) => {
    if (!span) return;
    setProblem(null);
    try {
      await onWrite({ [span[0]]: from, [span[1]]: to });
    } catch (error) {
      setProblem(messageOf(error));
    }
  };

  const cancel = () => {
    setTyped(null);
    setProblem(null);
  };

  const takeFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const stored = await api.upload(file, [{ entity: `${module}.${entity}`, id: record.id }]);
      await save(stored.id, stored.name);
    } catch (error) {
      setProblem(messageOf(error));
    }
  };

  const reach = REACH[field.type];
  const shown = <FieldValue field={field} name={name} record={record} rich />;
  const long = field.type === "longtext";
  const Control = long ? "textarea" : "input";
  const native = touch && typed !== null ? nativeDate(field, typed) : null;

  let body;
  if (field.type === "bool") {
    body = <span className="flex min-h-8 items-center"><Switch label={label} checked={Boolean(value)} disabled={!editable} onChange={(checked) => void save(checked)} /></span>;
  } else if (typed !== null && field.type === "date" && !native) {
    body = (
      <span className="-ml-2 block w-[calc(100%+0.5rem)]">
        <DayInput
          // eslint-disable-next-line jsx-a11y/no-autofocus -- the person just chose to change this value
          autoFocus
          aria-label={label}
          aria-invalid={Boolean(problem ?? typingProblem(field, typed))}
          value={typed}
          onFocus={(event) => event.target.select()}
          onChange={setTyped}
          onPicked={commit}
          onBlur={() => commit()}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              cancel();
            } else if (event.key === "Enter") {
              event.preventDefault();
              commit();
            }
          }}
          className="h-8 px-2 pr-9"
        />
      </span>
    );
  } else if (span) {
    body = <SpanButton text={isBlank(value) ? null : String(value)} from={(record[span[0]] ?? null) as string | null} to={(record[span[1]] ?? null) as string | null} onPick={(from, to) => void saveSpan(from, to)} className={cn(VALUE, "touch:min-h-11 transition-colors duration-100 hover:bg-surface-sunken")} />;
  } else if (typed !== null) {
    body = (
      <Control
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the person just chose to change this value
        autoFocus
        aria-label={label}
        aria-invalid={Boolean(problem ?? typingProblem(field, typed))}
        value={native ? native.value : typed}
        type={native?.type}
        inputMode={long ? undefined : INPUT_MODES[field.type]}
        rows={long ? 5 : undefined}
        onFocus={(event) => !native && event.target.select()}
        onChange={(event) => setTyped(native ? fromNativeDate(event.target.value) : typedText(field, event.target.value))}
        onBlur={() => commit()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            cancel();
          } else if (event.key === "Enter" && (!long || event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            commit();
          }
        }}
        className={cn(FIELD, "-ml-2 w-[calc(100%+0.5rem)] px-2", long ? "resize-none py-1.5 leading-relaxed" : "h-8")}
      />
    );
  } else if (field.type === "file") {
    // the field holds the file's id and name only: a photo field holds photos, a name ending in .pdf is a PDF
    const fileName = record._refs?.[name]?.title ?? "";
    const adding = field.images ? (touch ? copy.files.takePhoto : copy.files.uploadPicture) : copy.record.upload;
    const mime = field.images ? "image/jpeg" : /\.pdf$/i.test(fileName) ? "application/pdf" : "";
    const file = isBlank(value) ? null : { id: String(value), name: fileName, size: 0, mime };
    const open = () => {
      if (file && mime) setViewing(true);
      else if (file) void download(api, downloads.file(file.id, "save"));
    };
    body = (
      <span className="flex min-h-8 items-center gap-2">
        {!file ? (
          <span className="text-ink-faint">–</span>
        ) : field.images ? (
          <Thumbnail api={api} file={file} className="size-16" onOpen={open} />
        ) : (
          <button type="button" onClick={open} className="truncate rounded-sm text-left text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink touch:min-h-11">
            {shown}
          </button>
        )}
        {editable && (
          <button type="button" aria-label={adding} title={adding} onClick={() => upload.current?.click()} className="grid size-7 shrink-0 place-items-center rounded-inner text-ink-muted hover:bg-surface-tint hover:text-ink touch:size-11">
            {field.images ? <Camera className="size-4" aria-hidden /> : <Paperclip className="size-4" aria-hidden />}
          </button>
        )}
        <input ref={upload} type="file" hidden aria-label={label} {...(field.images ? { accept: "image/*", capture: "environment" as const } : {})} onChange={(event) => { void takeFile(event.target.files?.[0]); event.target.value = ""; }} />
        {viewing && file && <Viewer api={api} files={[file]} onClose={() => setViewing(false)} />}
      </span>
    );
  } else if (field.type === "url" && !isBlank(value)) {
    // a link is a link: in the link colour and opened by a click; whoever may change it uses the pencil beside it
    body = (
      <span className={VALUE}>
        <a href={String(value)} target="_blank" rel="noreferrer" className={cn(VALUE_LINK, "min-w-0 truncate underline decoration-brand-strong/30 underline-offset-4 hover:decoration-navy")}>
          {String(value).replace(/^https?:\/\//, "").replace(/\/$/, "")}
        </a>
      </span>
    );
  } else if (editable) {
    body = (
      <button
        ref={anchor}
        type="button"
        aria-label={copy.record.edit(label)}
        aria-haspopup={isPicked(field) ? "listbox" : undefined}
        onClick={() => (isTyped(field) ? setTyped(editText(field, value)) : setPicking(true))}
        className={cn(VALUE, "cursor-text touch:min-h-11 transition-colors duration-100 hover:bg-surface-sunken", isPicked(field) && "cursor-pointer", long && "items-start py-1.5 leading-relaxed whitespace-pre-wrap", (reach || leads) && REACHABLE)}
      >
        <span className={cn("min-w-0", long ? "line-clamp-5" : ONE_LINE.has(field.type) ? "truncate" : WHOLE)}>{shown}</span>
      </button>
    );
  } else if (leads) {
    body = (
      <span className={VALUE}>
        <Link to={leads} className={cn(VALUE_LINK, "min-w-0", WHOLE)}>
          {shown}
        </Link>
      </span>
    );
  } else {
    body = (
      <span className={cn(VALUE, long && "items-start py-1.5 leading-relaxed whitespace-pre-wrap", reach && REACHABLE)}>
        <span className={cn("min-w-0", long ? "line-clamp-5" : ONE_LINE.has(field.type) ? "truncate" : WHOLE)}>{shown}</span>
      </span>
    );
  }

  const stacked = layout === "stacked";
  return (
    // narrow, every label stands over its value: the value gets the whole width and the label is never cut
    <div className={cn("group/fact", layout === "grid" ? "contents" : stacked ? "col-span-full flex flex-col" : "flex items-start gap-3 narrow:flex-col narrow:gap-0")}>
      <span title={label} data-live-path={fieldPathOf(entity, name)} className={cn("truncate text-small text-ink-muted", stacked ? "pt-1" : "pt-[7px]", editable && !stacked && field.type !== "bool" && "touch:pt-3", layout === "row" ? "w-28 shrink-0" : !stacked && "max-w-44", !stacked && "narrow:w-auto narrow:max-w-none narrow:pt-2.5 narrow:text-meta narrow:whitespace-normal")}>
        {label}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="relative min-w-0 touch:flex touch:items-center touch:gap-1">
          {body}
          {leads && editable && (
            <Link to={leads} aria-label={copy.record.openRef(record._refs?.[name]?.title ?? label)} title={copy.record.openRef(record._refs?.[name]?.title ?? label)} className={REACH_SIGN}>
              <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          )}
          {field.type === "url" && !isBlank(value) && editable && typed === null && (
            <button type="button" ref={anchor} aria-label={copy.record.edit(label)} title={copy.record.edit(label)} onClick={() => setTyped(editText(field, value))} className={REACH_SIGN}>
              <PenLine className="size-4" aria-hidden />
            </button>
          )}
          {reach && field.type !== "url" && !isBlank(value) && typed === null && (
            <a href={reach.href(String(value))} rel="noreferrer" aria-label={`${label}: ${String(value)}`} className={REACH_SIGN}>
              <reach.icon className="size-4" aria-hidden />
            </a>
          )}
        </div>
        {problem && <ErrorText>{problem}</ErrorText>}
      </div>
      {picking && (
        <FieldPicker
          anchor={anchor}
          module={module}
          field={field}
          values={record as Record<string, Value>}
          label={label}
          selected={value}
          onClose={() => setPicking(false)}
          onPick={(picked, title) => {
            setPicking(false);
            anchor.current?.focus();
            if (picked !== value) void save(picked, title);
          }}
        />
      )}
    </div>
  );
}
