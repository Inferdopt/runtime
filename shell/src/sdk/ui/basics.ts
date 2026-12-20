import { createContext, useContext } from "react";

// What the basic parts (README.md, „Grundteile“) share: whether they stand in a ghost, inside a text or in a card's
// head, and the few class strings more than one of them draws with.

// A ghost spreads to everything inside it: `<Page ghost>` or a card before its data turns every part in it grey.
export const GhostContext = createContext(false);
export const useGhost = (ghost: boolean | undefined) => useContext(GhostContext) || Boolean(ghost);

// Text inside text is a span, not a second paragraph.
export const InText = createContext(false);

// A button in a card's or a page's head is 32 px instead of 36, so the head keeps its height.
export const InHead = createContext(false);

// the part of a page written as code a component stands in (sdk/PageGrid.tsx): a table in a part that fills takes the
// height left there instead of its own
export const PartContext = createContext<{ fill: boolean } | null>(null);

// How long a title stands whole on one line (designlinie 3): a figure's card is narrow. The page check notes a longer
// one (scripts/module-ui-build.mjs, TITLE_FIGURE and TITLE_MOST).
export const TITLE_LONGEST = { figure: 24, card: 36 } as const;

// A title longer than `most` is cut after its last whole word with „…“; the whole of it goes behind the (i).
export function cutTitle(title: string, most: number): [string, string | undefined] {
  if (title.length <= most) return [title, undefined];
  const cut = title.slice(0, most - 1);
  const word = cut.lastIndexOf(" ");
  return [`${(word > most / 2 ? cut.slice(0, word) : cut).trimEnd()}…`, title];
}

// The gaps of the 4 px grid by name; layouts take only these.
export const GAPS = { xs: "gap-1", sm: "gap-2", md: "gap-4", lg: "gap-6", xl: "gap-8" } as const;
export type Gap = keyof typeof GAPS;

// What the library's controls add to the shell's field (designlinie 12, order form): a placeholder that still reads
// (4.5 : 1), and with the focus a pale blue ring around the blue edge.
export const CONTROL = "placeholder:text-(--ui-muted) focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ui-ramp-4)_18%,transparent)]";

// A control as a ghost: its shape in grey, breathing, nothing in it.
export const GHOST_CONTROL = "ui-ghost block h-9 w-full rounded-control touch:h-11";

// The status scheme as a tint with its text: only for judgements, always with a word (designlinie 11).
export const JUDGED = {
  good: "bg-(--ui-good-soft) text-(--ui-good-text)",
  warn: "bg-(--ui-warn-soft) text-(--ui-warn-text)",
  bad: "bg-(--ui-bad-soft) text-(--ui-bad-text)",
} as const;
