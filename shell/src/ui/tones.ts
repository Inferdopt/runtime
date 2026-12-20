import type { DeclaredTone } from "../api";

// The tones a manifest may give a choice's options, as a dot (a badge, a board's column, a calendar's mark), as a
// pale tint with its text (an entry on a calendar) and as a colour in charts. One palette, calm next to the shell's ink
// and one blue, the same whatever accent a module has (index.css `--color-tone-*`).
export const TONE_DOTS: Record<DeclaredTone, string> = {
  gray: "bg-tone-gray",
  blue: "bg-tone-blue",
  green: "bg-tone-green",
  yellow: "bg-tone-yellow",
  orange: "bg-tone-orange",
  red: "bg-tone-red",
  purple: "bg-tone-purple",
};

export const TONE_TINTS: Record<DeclaredTone, string> = {
  gray: "bg-surface-tint text-ink",
  blue: "bg-[#eef2fd] text-[#173db0]",
  green: "bg-[#e6f3ee] text-success",
  yellow: "bg-[#fbf3d9] text-[#7a5c00]",
  orange: "bg-[#fbeee2] text-warning",
  red: "bg-[#f9e6e2] text-danger",
  purple: "bg-[#efe9fa] text-[#5a37a8]",
};

export const toneColour = (tone: DeclaredTone) => `var(--color-tone-${tone})`;
