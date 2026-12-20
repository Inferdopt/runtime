import { Camera, Paperclip } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import type { Field, Value } from "../api";
import { messageOf } from "../api";
import { copy } from "../copy";
import { formatPeriod, parseDate, parseDateTime, typedText, typingProblem } from "../lib/format";
import { useOrg } from "../org";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { ErrorText, FIELD, FIELD_HEIGHT, Input, Switch, Textarea } from "../ui/controls";
import { StatusMark } from "../ui/StatusMark";
import { useTouch } from "../ui/width";
import { DayInput } from "./DayInput";
import { Stars } from "./FieldValue";
import { FieldPicker, isPicked } from "./pickers";

// `values`: the form's other fields, for a reference that picks among the records matching them (`match`)
type EditorProps = { id: string; module: string; field: Field; label: string; value: Value; title?: string; invalid?: boolean; first?: boolean; values?: Record<string, Value>; onChange: (value: Value, title?: string) => void };

// The keyboard a phone opens for a field: digits with a comma for amounts, @ for mail, the dial pad for numbers.
export const INPUT_MODES: Partial<Record<Field["type"], "decimal" | "numeric" | "email" | "tel" | "url">> = { int: "numeric", decimal: "decimal", money: "decimal", percent: "decimal", email: "email", phone: "tel", url: "url" };

// On a touch device a day is picked with the phone's own wheel: the input holds the ISO form, which the form reads
// like a typed day.
export function nativeDate(field: Field, text: string): { type: "date" | "datetime-local"; value: string } | null {
  if (field.type === "date") return { type: "date", value: parseDate(text) ?? "" };
  if (field.type !== "datetime") return null;
  const time = parseDateTime(text);
  if (!time) return { type: "datetime-local", value: "" };
  const local = new Date(time);
  const two = (part: number) => String(part).padStart(2, "0");
  return { type: "datetime-local", value: `${local.getFullYear()}-${two(local.getMonth() + 1)}-${two(local.getDate())}T${two(local.getHours())}:${two(local.getMinutes())}` };
}

// What a native date input gives back, as the form's typed text.
export function fromNativeDate(value: string): string {
  return value.replace("T", " ");
}
const UNITS: Partial<Record<Field["type"], string>> = { money: "€", percent: "%" };
const PLACEHOLDERS: Partial<Record<Field["type"], string>> = { datetime: "TT.MM.JJJJ hh:mm", color: "#1F5FBF" };
const HEX = /^#[0-9a-f]{6}$/i;

function PickedEditor({ id, module, field, label, value, title, invalid, values, onChange }: EditorProps) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={anchor} id={id} type="button" aria-haspopup="listbox" aria-expanded={open} data-invalid={invalid} onClick={() => setOpen(true)} className={cn(FIELD, FIELD_HEIGHT, "select-chevron truncate pr-8 text-left", value === null && "text-ink-faint")}>
        {value === null ? copy.picker.choose : field.type === "choice" ? <StatusMark field={field} value={String(value)} /> : title}
      </button>
      {open && (
        <FieldPicker
          anchor={anchor}
          module={module}
          field={field}
          label={label}
          values={values}
          selected={value}
          onClose={() => setOpen(false)}
          onPick={(picked, pickedTitle) => {
            onChange(picked, pickedTitle);
            setOpen(false);
            anchor.current?.focus();
          }}
        />
      )}
    </>
  );
}

function FileEditor({ id, field, label, value, title, onChange }: EditorProps) {
  const { api } = useOrg();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // a phone takes the picture with its camera, a computer picks a file
  const camera = useTouch() && field.images;
  const take = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      const stored = await api.upload(file, []);
      onChange(stored.id, stored.name);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex h-9 items-center gap-3">
        <Button id={id} loading={busy} onClick={() => input.current?.click()}>
          {!busy && (camera ? <Camera className="size-4" aria-hidden /> : <Paperclip className="size-4" aria-hidden />)}
          {camera ? copy.files.takePhoto : field.images ? copy.files.uploadPicture : copy.record.upload}
        </Button>
        {value !== null && <span className="min-w-0 truncate text-body text-ink">{title}</span>}
        <input ref={input} type="file" hidden aria-label={label} {...(field.images ? { accept: "image/*" } : {})} {...(camera ? { capture: "environment" as const } : {})} onChange={(event) => void take(event.target.files?.[0])} />
      </div>
      {problem && <ErrorText>{problem}</ErrorText>}
    </div>
  );
}

// A day typed as TT.MM.JJJJ (the dots come by themselves, nothing else gets in) or picked from a month; what
// cannot be a day is said while it is typed.
function DayEditor({ id, value, invalid, first, field, onChange }: EditorProps) {
  const [left, setLeft] = useState(false);
  const text = value === null ? "" : String(value);
  const problem = typingProblem(field, text, left);
  return (
    <span className="flex flex-col gap-1.5">
      {/* eslint-disable-next-line jsx-a11y/no-autofocus -- `first` marks the field a person asked to fill in */}
      <DayInput id={id} autoFocus={first} value={text} aria-invalid={invalid || Boolean(problem)} onChange={(typed) => { setLeft(false); onChange(typed); }} onBlur={() => setLeft(true)} />
      {problem && !invalid && <ErrorText>{problem}</ErrorText>}
    </span>
  );
}

// The control for one field in a form, by its type. Typed fields hold text as typed; the form reads it when sent.
export function FieldEditor(props: EditorProps) {
  const { id, field, label, value, invalid, onChange } = props;
  const touch = useTouch();
  if (isPicked(field)) return <PickedEditor {...props} />;
  if (field.type === "file") return <FileEditor {...props} />;
  // a rating is picked by its star; the star it has takes it back
  if (field.look === "stars") return <span className="flex h-9 items-center"><Stars count={Number(value ?? 0)} onPick={(count) => onChange(count === value ? null : count)} /></span>;
  if (field.type === "bool") return <span className="flex h-9 items-center"><Switch id={id} label={label} checked={Boolean(value)} onChange={onChange} /></span>;
  const text = value === null ? "" : String(value);
  if (field.type === "longtext") return <Textarea id={id} rows={3} value={text} aria-invalid={invalid} onChange={(event) => onChange(event.target.value)} />;
  const native = touch ? nativeDate(field, text) : null;
  const editor = native ? <Input id={id} type={native.type} value={native.value} aria-invalid={invalid} onChange={(event) => onChange(fromNativeDate(event.target.value))} /> : field.type === "date" ? <DayEditor {...props} /> : <TypedEditor {...props} />;
  return field.snap ? <PeriodOf snap={field.snap} text={text}>{editor}</PeriodOf> : editor;
}

// A field that holds a week or a month takes any day of it and says right under it which period that is.
function PeriodOf({ snap, text, children }: { snap: NonNullable<Field["snap"]>; text: string; children: ReactNode }) {
  const day = parseDate(text);
  return (
    <span className="flex flex-col gap-1">
      {children}
      {day && <span className="text-small text-ink-muted">{formatPeriod(snap, day)}</span>}
    </span>
  );
}

// Text, numbers, mail: a number field takes no letters; what is wrong is said once the field is left.
function TypedEditor({ id, field, label, value, invalid, first, onChange }: EditorProps) {
  const [left, setLeft] = useState(false);
  const text = value === null ? "" : String(value);
  const problem = typingProblem(field, text, left);
  const unit = UNITS[field.type];
  if (field.type === "color")
    return (
      <span className="flex items-center gap-2">
        {/* the browser's own colour picker beside the code, so a colour can be picked or typed */}
        <input type="color" aria-label={label} value={HEX.test(text) ? text : "#000000"} onChange={(event) => onChange(event.target.value)} className="size-9 shrink-0 cursor-pointer rounded-control border border-line bg-surface p-1" />
        <Input id={id} value={text} placeholder={PLACEHOLDERS.color} autoComplete="off" aria-invalid={invalid} onChange={(event) => onChange(event.target.value)} />
      </span>
    );
  return (
    <span className="flex flex-col gap-1.5">
      <span className="relative block">
        {/* eslint-disable-next-line jsx-a11y/no-autofocus -- `first` marks the field a person asked to fill in */}
        <Input id={id} autoFocus={first} value={text} inputMode={INPUT_MODES[field.type]} placeholder={PLACEHOLDERS[field.type]} autoComplete="off" aria-invalid={invalid || Boolean(problem)} onChange={(event) => { setLeft(false); onChange(typedText(field, event.target.value)); }} onBlur={() => setLeft(true)} className={cn(unit && "pr-8")} />
        {unit && <span aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-body text-ink-faint">{unit}</span>}
      </span>
      {problem && !invalid && <ErrorText>{problem}</ErrorText>}
    </span>
  );
}
