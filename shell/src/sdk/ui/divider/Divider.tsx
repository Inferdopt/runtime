import { useGhost } from "../basics";

export type DividerProps = {
  // as a ghost the line stays: it is shape, not data
  ghost?: boolean;
};

// A hairline between two parts, the whole width.
export function Divider({ ghost: asked }: DividerProps) {
  const ghost = useGhost(asked);
  return <hr data-ghost={ghost || undefined} className="w-full border-0 border-t border-(--ui-line)" />;
}
