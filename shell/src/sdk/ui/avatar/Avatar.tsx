import { cn } from "../../../ui/cn";
import { initialsOf } from "../../../ui/Avatar";
import { useGhost } from "../basics";

export type AvatarProps = {
  // the person's name; the mark shows the first letters of the first and the last word („Jana Wolf“ → JW)
  name: string;
  // a grey circle instead of the letters
  ghost?: boolean;
};

// A person as a 22 px circle with their initials, beside their name. Only for people, never for firms or things.
export function Avatar({ name, ghost: asked }: AvatarProps) {
  const ghost = useGhost(asked);
  return (
    <span role="img" aria-label={name} data-ghost={ghost || undefined} className={cn("inline-grid size-5.5 shrink-0 place-items-center rounded-full text-[10px] leading-none font-semibold", ghost ? "ui-ghost text-transparent" : "bg-(--ui-tint) text-(--ui-text)")}>
      {initialsOf(name)}
    </span>
  );
}
