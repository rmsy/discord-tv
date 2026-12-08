import {
  useLayoutEffect,
  useRef,
  useState,
  type AnimationEvent,
  type RefObject,
  type TransitionEvent,
} from "react";

/** How long to wait for a leaving fade that never reports its end. */
const LEAVE_LIMIT_MS = 400;

/**
 * Keeps an element in the page while it fades away, whether by an animation
 * or a transition. `mounted` stays true after `open` turns false until the
 * fade on `ref` ends, or for at most 400 milliseconds. An element with
 * nothing to play, as with reduced motion, leaves at once. With an animation
 * it waits for that; otherwise for the first transition to end, so give the
 * element no transition but the fade.
 *
 * Spread `presenceProps` on the element `ref` points at, and style the fade
 * on its `data-leaving`. Render nothing while `mounted` is false. Pair it
 * with `useHeld` to keep showing what the element showed as it began to
 * leave.
 */
export function usePresence(ref: RefObject<HTMLElement | null>, open: boolean) {
  const [state, setState] = useState<"open" | "leaving" | "gone">(
    open ? "open" : "gone",
  );
  if (open && state !== "open") setState("open");
  if (!open && state === "open") setState("leaving");

  /** What the leaving fade is, once it has begun. */
  const fade = useRef<Fade>(null);

  useLayoutEffect(() => {
    if (state !== "leaving") return;
    fade.current = ref.current && fadeOf(ref.current);
    if (!fade.current) {
      setState("gone");
      return;
    }
    const timer = setTimeout(() => setState("gone"), LEAVE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [ref, state]);

  const leaving = state === "leaving";
  const ends = (kind: Fade) => (event: AnimationEvent | TransitionEvent) => {
    // A fade inside the element bubbles up here too. Only its own counts.
    const own = event.target === event.currentTarget;
    if (leaving && own && fade.current === kind) setState("gone");
  };

  return {
    mounted: state !== "gone",
    leaving,
    presenceProps: {
      "data-leaving": leaving || undefined,
      onAnimationEnd: ends("animation"),
      onTransitionEnd: ends("transition"),
    },
  } as const;
}

type Fade = "animation" | "transition" | null;

/** What the element plays as it leaves, if anything. */
function fadeOf(element: HTMLElement): Fade {
  const { animationName, transitionDuration } = getComputedStyle(element);
  if (animationName && animationName !== "none") return "animation";
  const transitions = transitionDuration
    .split(",")
    .some((duration) => parseFloat(duration) > 0);
  return transitions ? "transition" : null;
}

/**
 * The value, or while `hold` is true the value it had when holding began.
 * Pass `!open` to keep what a leaving element showed, when what it is told
 * to show turns empty as it closes.
 */
export function useHeld<T>(value: T, hold: boolean): T {
  const [held, setHeld] = useState(() => value);
  if (!hold && !Object.is(value, held)) setHeld(() => value);
  return hold ? held : value;
}
