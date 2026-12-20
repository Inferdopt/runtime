import type { DeclaredTone } from "../api";
import { cn } from "./cn";
import { TONE_TINTS } from "./tones";

const TONES = Object.keys(TONE_TINTS) as DeclaredTone[];

// The letters a person or a record is known by: the first letters of its first two words that begin with a letter
// once brackets and marks are left out ("Anna (Demo)": AD), titles ("Dr.") left out.
export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter((word) => !word.endsWith("."))
    .map((word) => word.replace(/^[^\p{L}\p{N}]+/u, "").charAt(0))
    .filter((letter) => /\p{L}/u.test(letter))
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

// The same person always gets the same of the seven tones, wherever they are shown.
export function avatarTone(id: string): DeclaredTone {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length] ?? "gray";
}

// A person as a small round mark with their initials, beside their name.
export function Avatar({ id, name, className }: { id: string; name: string; className?: string }) {
  return (
    <span aria-hidden className={cn("inline-grid size-5 shrink-0 place-items-center rounded-full text-[9px] leading-none font-semibold tracking-[0.02em]", TONE_TINTS[avatarTone(id)], className)}>
      {initialsOf(name)}
    </span>
  );
}
