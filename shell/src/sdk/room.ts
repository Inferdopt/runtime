import { useLayoutEffect, useState, type RefObject } from "react";

// How much height an element has from where it starts down to the bottom of the screen (at least `least`), again
// when the window changes: a screen gives its lists that height, so they scroll inside and the page does not.
export function useRoomBelow(ref: RefObject<HTMLElement | null>, least = 200): number {
  const [room, setRoom] = useState(least);
  useLayoutEffect(() => {
    const measure = () => {
      if (ref.current) setRoom(Math.max(least, Math.floor(window.innerHeight - ref.current.getBoundingClientRect().top - 24)));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  });
  return room;
}
