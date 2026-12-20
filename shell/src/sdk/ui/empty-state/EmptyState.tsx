import { cn } from "../../../ui/cn";
import { useGhost } from "../basics";
import { EMPTY } from "../style";

export type EmptyStateProps = {
  // one sentence what is missing („Noch keine Aufträge.“); the way to the first entry is the one button in the head
  text: string;
  // its room, empty
  ghost?: boolean;
};

// Where a list or a picture would be when there is nothing yet: one quiet sentence in the middle (style.ts EMPTY), no
// picture, no button.
export function EmptyState({ text, ghost: asked }: EmptyStateProps) {
  const ghost = useGhost(asked);
  return (
    <div data-ghost={ghost || undefined} className="grid min-h-36 flex-1 place-items-center px-4 text-center">
      <p className={cn(EMPTY, "max-w-full min-w-0 wrap-break-word", ghost && "ui-ghost-text")}>{text}</p>
    </div>
  );
}
