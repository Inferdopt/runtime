import { Info as InfoIcon } from "lucide-react";
import { useGhost } from "../basics";

export type InfoProps = {
  // what a reader may want explained (where the figures come from, what a colour means, how to enter): one or two
  // sentences that never stand open on screen
  text: string;
  // keeps its room, shows nothing and does nothing
  ghost?: boolean;
};

// An (i): its text shows while the pointer is on it or it has the focus (a tap on a phone).
export function Info({ text, ghost: asked }: InfoProps) {
  const ghost = useGhost(asked);
  if (ghost) return <span data-ghost aria-hidden className="-mt-1 -mr-2 inline-block size-7 shrink-0" />;
  return (
    <span className="group relative -mt-1 -mr-2 shrink-0">
      <button type="button" aria-label={text} className="relative grid size-7 place-items-center rounded-full text-(--ui-muted) transition-colors duration-100 after:absolute after:-inset-1.5 hover:text-(--ui-ink) focus-visible:text-(--ui-ink) focus-visible:outline-2 focus-visible:outline-brand-strong">
        <InfoIcon className="size-4" strokeWidth={1.75} aria-hidden />
      </button>
      <span role="tooltip" className="pointer-events-none invisible absolute top-full right-0 z-10 mt-1 w-64 max-w-[calc(100vw-3rem)] rounded-control border border-(--ui-line) bg-(--ui-card) px-3 py-2 text-small wrap-break-word text-(--ui-text) opacity-0 shadow-[0_24px_60px_rgba(11,27,46,0.08)] transition-opacity duration-150 group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100">
        {text}
      </span>
    </span>
  );
}
