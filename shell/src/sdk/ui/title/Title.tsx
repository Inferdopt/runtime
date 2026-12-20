import { cn } from "../../../ui/cn";
import { useGhost } from "../basics";
import { TITLE } from "../style";

export type TitleProps = {
  // one to four words („Umsatz je Monat“), no subtitle
  children: string;
  // a grey box of its size instead of the words
  ghost?: boolean;
};

// The title of a card or a part: 15 px, semibold, ink, one line (designlinie 3).
export function Title({ children, ghost: asked }: TitleProps) {
  const ghost = useGhost(asked);
  return (
    <h3 className={cn(TITLE, "min-w-0 truncate")} title={ghost ? undefined : children} data-ghost={ghost || undefined}>
      <span className={cn(ghost && "ui-ghost-text")}>{children}</span>
    </h3>
  );
}
