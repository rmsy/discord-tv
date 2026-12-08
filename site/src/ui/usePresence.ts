import {
  useLayoutEffect,
  useState,
  type AnimationEvent,
  type RefObject,
} from "react";

/** How long to wait for a leaving animation that never reports its end. */
const LEAVE_LIMIT_MS = 400;

/**
 * Keeps an overlay in the page while it animates away. `mounted` stays true
 * after `open` turns false until the animation on `ref` ends. An element
 * with no animation to play, as with reduced motion, leaves at once.
 */
export function usePresence(ref: RefObject<HTMLElement | null>, open: boolean) {
  const [state, setState] = useState<"open" | "leaving" | "gone">(
    open ? "open" : "gone",
  );
  if (open && state !== "open") setState("open");
  if (!open && state === "open") setState("leaving");

  useLayoutEffect(() => {
    if (state !== "leaving") return;
    const animation =
      ref.current && getComputedStyle(ref.current).animationName;
    if (!animation || animation === "none") {
      setState("gone");
      return;
    }
    const timer = setTimeout(() => setState("gone"), LEAVE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [ref, state]);

  return {
    mounted: state !== "gone",
    leaving: state === "leaving",
    onAnimationEnd: (event: AnimationEvent) => {
      // An animation inside the overlay bubbles up here too. Only its own counts.
      if (state === "leaving" && event.target === event.currentTarget) {
        setState("gone");
      }
    },
  };
}
