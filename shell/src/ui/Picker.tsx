import { Check, Plus, Search, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { copy } from "../copy";
import { cn } from "./cn";
import { MENU_ROW, Popover } from "./Popover";

// `hint`: a quiet line under the label that tells similar options apart; `picture`: a small photo before it
export type PickOption = { value: string; label: string; hint?: string; mark?: ReactNode; picture?: ReactNode };

type Row = { key: string; content: ReactNode; selected?: boolean; tall?: boolean; run: () => void };

// One list for every choice a person makes from options: a status, a customer found by typing, a colleague.
// Arrow keys move, Enter picks, Esc closes; typing searches when the options come from the server (`searched`: the
// text they were found for). Enter before the options for what was typed are there picks the first of them once they
// are, not one of those for the text before. `onMore`, given while there is more than the options (also while it
// loads), is asked for the next ones when the end of the list comes into sight, by scrolling or by the arrow keys.
export function Picker({
  anchor, label, options, selected, loading = false, searched, width = 260, onPick, onClose, onSearch, onMore, onClear, create,
}: {
  anchor: RefObject<HTMLElement | null>;
  label: string;
  options: PickOption[];
  selected?: string | null;
  loading?: boolean;
  searched?: string;
  width?: number;
  onPick: (option: PickOption) => void;
  onClose: () => void;
  onSearch?: (text: string) => void;
  onMore?: () => void;
  onClear?: () => void;
  create?: { label: (text: string) => string; run: (text: string) => void };
}) {
  const listId = useId();
  const search = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  // the popover shows itself in a layout effect; only then can the field it opens with take the keys
  useEffect(() => search.current?.focus(), []);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLParagraphElement>(null);
  const keyed = useRef(false);

  const close = () => {
    onClose();
    anchor.current?.focus();
  };

  const rows: Row[] = [
    ...options.map((option) => ({
      key: option.value,
      selected: option.value === selected,
      tall: Boolean(option.hint || option.picture),
      run: () => onPick(option),
      content: (
        <>
          {option.picture}
          <span className="min-w-0 flex-1">
            <span className="block truncate">{option.mark ?? option.label}</span>
            {option.hint && <span className="block truncate text-small text-ink-faint">{option.hint}</span>}
          </span>
          {option.value === selected && <Check className="size-4 shrink-0 text-ink" aria-hidden />}
        </>
      ),
    })),
    ...(create ? [{ key: "+create", run: () => create.run(text.trim()), content: (<><Plus className="size-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1 truncate">{create.label(text.trim())}</span></>) }] : []),
    ...(onClear && selected ? [{ key: "+clear", run: onClear, content: (<><X className="size-4 shrink-0" aria-hidden /><span>{copy.picker.clear}</span></>) }] : []),
  ];
  const at = Math.min(active, rows.length - 1);
  const pending = Boolean(onSearch) && (loading || (searched !== undefined && searched !== text.trim()));
  const awaiting = useRef(false);
  useEffect(() => {
    if (!awaiting.current || pending) return;
    awaiting.current = false;
    // what was typed found nothing: Enter keeps the value picked before instead of clearing it
    rows.find((row) => row.key !== "+clear")?.run();
  });

  const more = useRef(onMore);
  useEffect(() => {
    more.current = onMore;
  });
  // asked again each time more arrived: the end may still be in sight
  const hasMore = Boolean(onMore);
  const shown = options.length;
  useEffect(() => {
    const element = end.current;
    if (!element || !hasMore) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) more.current?.();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, shown]);

  useLayoutEffect(() => {
    if (!keyed.current) return;
    keyed.current = false;
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      // past the last option the next ones come, instead of the first again
      if (step === 1 && onMore && at === options.length - 1) onMore();
      else {
        keyed.current = true;
        setActive((at + step + rows.length) % Math.max(1, rows.length));
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (pending) awaiting.current = true;
      else rows[at]?.run();
    } else if (event.key === "Tab") {
      close();
    }
  };

  return (
    // as a sheet on a narrow frame, one that is typed into stands tall, so the keyboard leaves its first rows in sight
    <Popover anchor={anchor} onClose={close} width={width} label={label} className={onSearch ? "narrow:min-h-[75dvh]" : undefined}>
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- keys reach the list from the search field or the list itself */}
      <div onKeyDown={onKeyDown}>
        {onSearch && (
          <label className="flex h-10 items-center gap-2 border-b border-hairline px-3">
            <Search className="size-4 shrink-0 text-ink-faint" aria-hidden />
            <input
              ref={search}
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-label={label}
              value={text}
              placeholder={copy.picker.search}
              onChange={(event) => {
                setText(event.target.value);
                setActive(0);
                onSearch(event.target.value);
              }}
              className="h-full min-w-0 flex-1 bg-transparent text-body text-ink placeholder:text-ink-faint focus:outline-none"
            />
          </label>
        )}
        <div
          id={listId}
          role="listbox"
          aria-label={label}
          tabIndex={onSearch ? -1 : 0}
          ref={(element) => {
            list.current = element;
            if (!onSearch) element?.focus();
          }}
          className={cn("max-h-[min(36rem,60vh)] overflow-y-auto py-1 focus:outline-none narrow:max-h-none", loading && "opacity-60")}
        >
          {rows.map((row, index) => (
            <div
              key={row.key}
              role="option"
              tabIndex={-1}
              aria-selected={Boolean(row.selected)}
              onPointerMove={() => setActive(index)}
              onClick={row.run}
              onKeyDown={undefined}
              className={cn(MENU_ROW, "cursor-pointer", row.tall && "h-auto min-h-9 py-1.5 touch:h-auto touch:min-h-11", index === at && "bg-surface-sunken text-ink", row.key.startsWith("+") && "text-ink-muted")}
            >
              {row.content}
            </div>
          ))}
          {rows.length === 0 && <p className="px-3 py-2 text-body text-ink-muted">{loading ? copy.frame.loading : copy.picker.nothing}</p>}
          {onMore && rows.length > 0 && (
            <p ref={end} className="px-3 py-2 text-small text-ink-faint">
              {copy.frame.loading}
            </p>
          )}
        </div>
      </div>
    </Popover>
  );
}
