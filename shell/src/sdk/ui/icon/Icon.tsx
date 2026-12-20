import { DynamicIcon, type IconName } from "lucide-react/dynamic";
import { cn } from "../../../ui/cn";
import { useGhost } from "../basics";
import { ICON, ICON_STROKE } from "../style";

export type IconProps = {
  // a lucide icon by its name („calendar-days“, „truck“)
  name: IconName;
  // small 14 px (in a badge or a small line), normal 16 px, large 20 px. Default: `normal`
  size?: "small" | "normal" | "large";
  // muted: beside text, idle; ink: part of what is picked or pressed. Default: `muted`
  tone?: "muted" | "ink";
  // a grey circle of its size
  ghost?: boolean;
};

const TONES = { muted: "text-(--ui-muted)", ink: "text-(--ui-ink)" };

// A line icon in one of three sizes, stroke 1.75 as beside regular text; never blue, never alone as the only meaning.
export function Icon({ name, size = "normal", tone = "muted", ghost: asked }: IconProps) {
  const ghost = useGhost(asked);
  if (ghost) return <span data-ghost className={cn("ui-ghost inline-block shrink-0 rounded-full", ICON[size])} />;
  const room = cn("shrink-0", ICON[size], TONES[tone]);
  return <DynamicIcon name={name} aria-hidden strokeWidth={ICON_STROKE} className={room} fallback={() => <span aria-hidden className={cn("inline-block", room)} />} />;
}
