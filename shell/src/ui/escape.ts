import { useEffect, useRef } from "react";

// Esc closes what is on top: a picker inside a dialog closes before the dialog does.
const stack: { current: () => void }[] = [];

function onKeyDown(event: KeyboardEvent): void {
  const top = stack.at(-1);
  if (event.key !== "Escape" || !top) return;
  event.preventDefault();
  top.current();
}

export function useEscape(close: () => void, active = true): void {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!active) return;
    if (stack.length === 0) document.addEventListener("keydown", onKeyDown);
    stack.push(latest);
    return () => {
      stack.splice(stack.indexOf(latest), 1);
      if (stack.length === 0) document.removeEventListener("keydown", onKeyDown);
    };
  }, [active]);
}
