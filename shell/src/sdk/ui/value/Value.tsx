import { useContext } from "react";
import { formatDate } from "../../../lib/format";
import { cn } from "../../../ui/cn";
import { InText, useGhost } from "../basics";
import { FIGURE, formatFigure, numberOf, type Format } from "../style";

export type ValueProps = {
  // the figure or the day (ISO, „2026-12-10“); `undefined` while it loads draws a ghost, `null` a dash
  value: number | string | null | undefined;
  // how it is written, German: number „1.234,5“, count „1.234“, money „29.600 €“, percent „25 %“, date „10.12.2026“.
  // Default: `number`
  format?: Format | "date";
  // normal: in a line or a list (14 px); large: the one figure of a Kennzahl (38 px). Default: `normal`
  size?: "normal" | "large";
  // a grey box of its size instead of the figure
  ghost?: boolean;
};

// inside a `Text` a normal value takes the size of the line around it
const SIZES = { normal: "text-body font-medium text-(--ui-ink) tabular-nums", inline: "font-medium text-(--ui-ink) tabular-nums", large: cn(FIGURE, "block text-[38px] leading-none narrow:text-[28px]") };
// a ghost's width: a typical figure of each size
const GHOST_WIDTH = { normal: "w-16", inline: "w-16", large: "w-40" };

// A figure, an amount or a day as the standard screens write it.
export function Value({ value, format = "number", size = "normal", ghost: asked }: ValueProps) {
  const ghost = useGhost(asked) || value === undefined;
  const inText = useContext(InText);
  const look = size === "normal" && inText ? "inline" : size;
  if (ghost) return <span data-ghost className={cn(SIZES[look], "ui-ghost-text inline-block max-w-full", GHOST_WIDTH[look])}>&nbsp;</span>;
  const shown = value === null || value === "" ? "–" : format === "date" ? formatDate(String(value)) : formatFigure(format, numberOf(value));
  return <span className={cn(SIZES[look], "whitespace-nowrap")}>{shown}</span>;
}
