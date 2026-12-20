import { Link2, Star } from "lucide-react";
import type { DataRecord, Field } from "../api";
import { copy, MOST_STARS } from "../copy";
import { Thumbnail } from "../files/Viewer";
import { formatValue, isBlank, NUMERIC } from "../lib/format";
import { signClass } from "../lib/sign";
import { useOrg } from "../org";
import { Avatar } from "../ui/Avatar";
import { cn } from "../ui/cn";
import { StatusMark } from "../ui/StatusMark";
import { TONE_TINTS } from "../ui/tones";
import { Avatar as Face } from "../sdk/ui/table/Cell";
import { PILL, TONES } from "../sdk/ui/table/look";
import { wordTone } from "../sdk/ui/table/values";

function PhotoValue({ id, name }: { id: string; name: string }) {
  const { api } = useOrg();
  return <Thumbnail api={api} file={{ id, name }} className="size-8" />;
}

export function alignOf(field: Field | undefined): string {
  return field && NUMERIC.has(field.type) ? "text-right" : "text-left";
}

// A value as it reads in a list, on a card or in a record. Nothing there shows as a faint dash. `rich`: as the
// catalog's table draws it where a list stands on a page (a choice as a badge in its tone, a reference as a chip).
export function FieldValue({ field, name, record, rich = false }: { field: Field; name: string; record: DataRecord; rich?: boolean }) {
  const value = record[name];
  const text = formatValue(field, value, record, name);
  if (isBlank(value) || text === "") return <span className="text-ink-faint">–</span>;
  if (field.type === "choice" && rich) return <ChoiceBadge field={field} value={String(value)} />;
  if (field.type === "ref" && rich) return <RefChip text={text} />;
  if (field.type === "person" && rich)
    return (
      <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 align-middle">
        <Face name={text} />
        <span className="truncate">{text}</span>
      </span>
    );
  if (field.type === "choice") return <StatusMark field={field} value={String(value)} />;
  if (field.type === "color") return <ColorValue color={String(value)} />;
  if (field.type === "person") return <PersonValue id={String(value)} name={text} />;
  if (field.images) return <PhotoValue id={String(value)} name={text} />;
  if (field.look === "stars") return <Stars count={Number(value)} />;
  if (field.look === "bar") return <Progress percent={Number(value)} text={text} />;
  const sign = signClass(field, value);
  return sign ? <span className={sign}>{text}</span> : <>{text}</>;
}

// A step as the catalog's table shows it: its word on a soft tint, the tone its option brings, else the one its word
// says (done green, rejected red, under way blue, the rest grey).
const WORD_TINTS = { good: TONES.green, bad: TONES.red, info: TONES.blue } as const;
export function ChoiceBadge({ field, value }: { field: Field; value: string }) {
  const option = field.options?.find((one) => one.value === value);
  const said = wordTone(option?.label, value);
  const tint = option?.tone ? TONE_TINTS[option.tone] : said ? WORD_TINTS[said] : TONES.gray;
  return (
    <span className={cn(PILL, tint, "max-w-full min-w-0 align-middle")}>
      <span className="min-w-0 truncate">{option?.label ?? value}</span>
    </span>
  );
}

// Another record a value points at, as the table's chip with the mark of a link.
function RefChip({ text }: { text: string }) {
  return (
    <span className="inline-flex h-[26px] max-w-full min-w-0 items-center gap-1.5 rounded-inner bg-(--ui-tint)/70 pr-2 pl-1 align-middle text-small text-ink">
      <Link2 className="size-3.5 flex-none text-ink-muted" aria-hidden />
      <span className="min-w-0 truncate">{text}</span>
    </span>
  );
}

// A rating as stars: as many filled as it has, the rest pale.
export function Stars({ count, onPick }: { count: number; onPick?: (count: number) => void }) {
  return (
    <span role={onPick ? "radiogroup" : "img"} aria-label={copy.stars(count)} className="inline-flex items-center gap-0.5">
      {Array.from({ length: MOST_STARS }, (_, index) => {
        const star = <Star aria-hidden className={cn("size-4", index < count ? "fill-current text-[#c99a06]" : "text-line-strong")} />;
        return onPick ? (
          <button key={index} type="button" role="radio" aria-checked={index + 1 === count} aria-label={copy.stars(index + 1)} onClick={() => onPick(index + 1)} className="rounded-sm p-1">
            {star}
          </button>
        ) : (
          <span key={index}>{star}</span>
        );
      })}
    </span>
  );
}

// How far something got: a thin bar beside its percent, green once it is all there.
function Progress({ percent, text }: { percent: number; text: string }) {
  const share = Math.min(100, Math.max(0, percent));
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-viz-track">
        <span className={cn("block h-full rounded-full", share >= 100 ? "bg-success" : "bg-brand-strong")} style={{ width: `${share}%` }} />
      </span>
      <span className="tabular-nums">{text}</span>
    </span>
  );
}

// A colleague by name, with their initials in front.
export function PersonValue({ id, name }: { id: string; name: string }) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 align-middle">
      <Avatar id={id} name={name} />
      <span className="truncate">{name}</span>
    </span>
  );
}

// A colour as people know it: the colour itself, with its code beside it for whoever needs the exact one.
export function ColorValue({ color }: { color: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="size-3.5 shrink-0 rounded-full ring-1 ring-black/10" style={{ backgroundColor: color }} />
      <span className="text-ink-muted">{color}</span>
    </span>
  );
}
