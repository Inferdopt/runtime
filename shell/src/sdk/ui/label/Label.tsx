import { cn } from "../../../ui/cn";
import { useGhost } from "../basics";

export type LabelProps = {
  // what a value or a field is called, one to three words („Kunde“)
  children: string;
  // a grey box of its size instead of the words
  ghost?: boolean;
};

// The name over a value or a field: 13 px, medium, grey (designlinie 3, „Bezeichnung“).
export function Label({ children, ghost: asked }: LabelProps) {
  const ghost = useGhost(asked);
  return (
    <span className="min-w-0 truncate text-small font-medium text-(--ui-muted)" title={ghost ? undefined : children} data-ghost={ghost || undefined}>
      <span className={cn(ghost && "ui-ghost-text")}>{children}</span>
    </span>
  );
}
