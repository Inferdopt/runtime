import type { KeyboardEvent } from "react";
import { cn } from "../../../ui/cn";
import { useGhost } from "../basics";

export type TabsProps<T extends string> = {
  // what the tabs divide, read out („Auftrag“)
  label: string;
  // the parts of one entry, short words („Übersicht“, „Verlauf“, „Dateien“); `count` a figure beside the word
  options: { value: T; label: string; count?: number }[];
  // the open one; `undefined` while it loads draws a ghost
  value: T | undefined;
  // hears the one opened
  onChange: (value: T) => void;
  // grey boxes over the hairline
  ghost?: boolean;
};

// Tabs for the parts of one entry: 14 px words, the open one ink with a 2 px line under it (designlinie 13).
export function Tabs<T extends string>({ label, options, value, onChange, ghost: asked }: TabsProps<T>) {
  const ghost = useGhost(asked) || value === undefined;
  // the arrow keys move between tabs as in any tab list
  const step = (event: KeyboardEvent<HTMLButtonElement>) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!by) return;
    const next = options[(options.findIndex((option) => option.value === value) + by + options.length) % options.length];
    if (!next) return;
    onChange(next.value);
    event.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-tab="${next.value}"]`)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} data-ghost={ghost || undefined} className="flex h-10 min-w-0 gap-5 overflow-x-auto overflow-y-hidden border-b border-(--ui-line) [scrollbar-width:none] touch:h-12">
      {options.map((option) => {
        const open = !ghost && option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            data-tab={option.value}
            aria-selected={open}
            tabIndex={open || (ghost && option === options[0]) ? 0 : -1}
            disabled={ghost}
            onClick={() => onChange(option.value)}
            onKeyDown={step}
            className={cn("-mb-px flex h-full shrink-0 items-center gap-1.5 border-b-2 text-body whitespace-nowrap transition-colors duration-100", open ? "border-(--ui-ink) font-medium text-(--ui-ink)" : "border-transparent text-(--ui-muted) hover:text-(--ui-ink)")}
          >
            <span className={cn(ghost && "ui-ghost-text")}>{option.label}</span>
            {option.count !== undefined && !ghost && <span className="text-small text-(--ui-muted)">{option.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
