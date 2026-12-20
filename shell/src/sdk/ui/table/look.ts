import { BADGE, FOOT_LINE, TINTS } from "../style";

// The table's look in class names, only with the library's tokens (tokens.css): taken from the shell's list
// (ListScreen.tsx, TableCells.tsx and ui/Pill.tsx on proto/workshop-overhaul, the look of 9./10.12.). A header row
// of 36 px, rows of 40 px between soft hairlines (no vertical lines), values 14 px, the first column 500 in ink, a
// footer of 40 px: dense, so a page shows its table beside figures and a chart. Editing, a range and the rights, which the list has not, are drawn as quietly as it allows.

// the row under the pointer (a `group/row`), a hair darker than the card; a range, a hair of blue; both opaque, so the pinned first
// column never lets the cells scrolled under it show through
export const HOVERED = "group-hover/row:bg-[color-mix(in_srgb,var(--ui-ground)_60%,var(--ui-card))]";
export const RANGED = "bg-[color-mix(in_srgb,var(--ui-ramp-4)_5%,var(--ui-card))]";
export const FOCUS = "focus-visible:outline-2 focus-visible:outline-(--ui-ramp-4)";

export const ROW = "flex h-10 min-w-full flex-none";
// each cell its own layer (`isolate`): what stacks inside it (faces, the selection's ring, the editor) stays under the
// pinned column and the header when the table scrolls
export const CELL = "relative isolate box-border flex h-10 flex-none items-center overflow-hidden border-b border-(--ui-line-soft) bg-(--ui-card) px-4 whitespace-nowrap";
// the row numbers sit in the card's left padding
export const GUTTER = "sticky left-0 z-[1] justify-end border-b-transparent pr-[5px] pl-0 text-[10.5px] text-(--ui-muted) tabular-nums";
export const GUTTER_NARROW = "pr-[3px] text-[9.5px]";
// the first column names the row, its left in the gutter, staying when the table scrolls sideways
export const FIRST = "sticky z-[1] pl-0 font-medium text-(--ui-ink)";
export const FILLER = "min-w-0 flex-1 p-0";
export const RIGHT = "justify-end tabular-nums";
// a step a row offers, quiet beside the page's one primary button
export const ROW_ACTION = "inline-flex h-7 flex-none cursor-pointer items-center rounded-inner px-2.5 text-[13px] leading-none font-medium text-(--ui-ink) shadow-[inset_0_0_0_1px_var(--ui-line)] transition-colors duration-100 hover:bg-(--ui-ground) disabled:cursor-default disabled:opacity-50";

export const HEADER_ROW = "sticky top-0 z-[3] h-9";
export const HEADER_CELL = "h-9 text-[12.5px] leading-4 font-medium text-(--ui-muted)";
export const FOOT_ROW = "sticky bottom-0 z-[3] h-10";
// the scroller ends two px above the card's edge, where the footer is only card colour: at a place between two
// pixels (the workshop frames the app at 80 %) the sticky footer is drawn one px higher than the scroller is cut,
// and a sliver of the row behind showed under it. Not above a sideways scrollbar, which lies there
export const FOOT_EDGE = "[clip-path:inset(0_0_2px_0)]";
export const FOOT_CELL = `${FOOT_LINE} cursor-default border-b-0`;
// the gutter and the first column stand over the cells scrolled under them
export const PINNED_EDGE = "z-[4]";

// a state in words on a soft tint of its tone, 6 px corners: the catalog's badge (style.ts BADGE, TINTS)
export const PILL = `${BADGE} leading-[22px]`;
export const TONES = { gray: TINTS.grey, blue: TINTS.blue, green: TINTS.good, red: TINTS.bad } as const;

// a cell's words in a tone (DataTable `tone`), the same inks the pills write in
export const INK = { gray: "", blue: "text-(--ui-ramp-5)", green: "text-(--ui-good-text)", red: "text-(--ui-bad-text)" } as const;

// a person's face: initials on a soft grey circle with a soft ring
export const FACE = "inline-grid size-5 flex-none box-border place-items-center rounded-full bg-(--ui-tint) text-[9px] leading-none font-semibold tracking-[0.02em] text-(--ui-ink) shadow-[inset_0_0_0_1px_var(--ui-line-soft)]";

// what floats above the table: lists, menus, the month, an (i)'s words
export const POP = "fixed z-50 box-border max-h-[340px] overflow-auto rounded-card bg-(--ui-card) p-1.5 text-small leading-[1.4] text-(--ui-ink) shadow-floating";
export const SEARCH = "mb-1 box-border h-8 w-full rounded-inner border border-(--ui-line-strong) bg-(--ui-card) px-2.5 text-(--ui-ink) outline-none focus:border-(--ui-ramp-4) focus:shadow-[0_0_0_1px_var(--ui-ramp-4)]";
export const OPTION = "flex h-8 w-full cursor-pointer items-center gap-2 rounded-inner px-2 text-left text-(--ui-ink) hover:bg-(--ui-ground) [&>svg]:flex-none [&>svg]:text-(--ui-muted)";
export const OPTION_ON = "ml-auto text-(--ui-ink)!";
export const RULE = "-mx-1.5 my-1.5 h-px bg-(--ui-line)";

// the ghost's grey boxes, breathing together (tokens.css `.ui-ghost`)
export const GHOST_BOX = "ui-ghost inline-block h-2.5 flex-none rounded-[4px]";

// the words that say how many and what is chosen, in the footer
export const STATEMENT = "m-0 min-w-0 truncate text-small leading-[18px] text-(--ui-muted) [&_strong]:font-semibold [&_strong]:text-(--ui-ink)";
export const LINK = "cursor-pointer p-0 text-(--ui-ramp-4) hover:text-(--ui-ramp-5)";
