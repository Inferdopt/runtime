import { cn } from "../../../ui/cn";
import { DOTS } from "../../../ui/StatusMark";
import { useGhost } from "../basics";

export type StatusMarkProps = {
  // the state in one or two words („Gesendet“, „Angenommen“)
  text: string;
  // open: a ring, where things start; neutral: under way; quiet: done or set aside; good, warn, bad: a judgement in
  // the status scheme. Default: `neutral`
  tone?: "open" | "neutral" | "quiet" | "good" | "warn" | "bad";
  // a grey dot and a grey box instead of the words
  ghost?: boolean;
};

const TONES = { ...DOTS, warn: "bg-(--ui-warn)" };

// A state as an 8 px dot and its word, never the colour alone (designlinie 11).
export function StatusMark({ text, tone = "neutral", ghost: asked }: StatusMarkProps) {
  const ghost = useGhost(asked);
  return (
    <span data-ghost={ghost || undefined} className="inline-flex w-fit max-w-full min-w-0 items-center gap-2 text-body text-(--ui-text)">
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", ghost ? "ui-ghost" : TONES[tone])} />
      <span className={cn("truncate", ghost && "ui-ghost-text")}>{text}</span>
    </span>
  );
}
