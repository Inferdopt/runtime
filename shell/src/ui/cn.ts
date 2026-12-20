import { extendTailwindMerge } from "tailwind-merge";

// The text sizes are ours (index.css), so the merge has to be told that `text-small` is a size, not a colour.
const merge = extendTailwindMerge({ extend: { classGroups: { "font-size": [{ text: ["meta", "small", "body", "prose", "title", "heading", "display"] }] } } });

// Joins class names; where two set the same thing (a height, a padding), the later one wins.
export function cn(...parts: (string | false | null | undefined)[]): string {
  return merge(parts.filter(Boolean).join(" "));
}
