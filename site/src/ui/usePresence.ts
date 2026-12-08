import {
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type AnimationEvent,
  type RefObject,
  type TransitionEvent,
} from "react";

export interface PresenceOptions {
  /**
   * Plays the leaving fade from script, as the element begins to leave, for
   * a fade the stylesheet cannot describe. What it plays is cancelled if the
   * element opens again first. Give null when nothing plays.
   */
  leave?: (element: HTMLElement) => Animation | null;
}

/**
 * Keeps an element in the page while it fades away. `mounted` stays true
 * after `open` turns false until every fade the element plays on itself has
 * finished: CSS animations, transitions and animations played from script
 * alike. A fade that never reports its end is given up on after twice its
 * length. An element with nothing to play, as with reduced motion, leaves at
 * once. What its children play does not count.
 *
 * Spread `presenceProps` on the element `ref` points at, and style the fade
 * on its `data-leaving`, or play it with `leave`. Render nothing while
 * `mounted` is false. Pair it with `useHeld` to keep showing what the
 * element showed as it began to leave.
 */
export function usePresence(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  { leave }: PresenceOptions = {},
) {
  const [state, setState] = useState<"open" | "leaving" | "gone">(
    open ? "open" : "gone",
  );
  if (open && state !== "open") setState("open");
  if (!open && state === "open") setState("leaving");

  /** Where the page cannot list the element's animations: what it plays. */
  const styled = useRef<Kind>(null);
  // Played once each time it leaves, whatever draws meanwhile.
  const play = useEffectEvent(
    (element: HTMLElement) => leave?.(element) ?? null,
  );

  useLayoutEffect(() => {
    if (state !== "leaving") return;
    const element = ref.current;
    const played = element && play(element);
    let waiting = true;
    const go = () => {
      if (waiting) setState("gone");
    };
    let limit = STYLED_LIMIT_MS;
    if (typeof element?.getAnimations === "function") {
      const fades = fadesOf(element);
      if (fades.length === 0) {
        setState("gone");
        return;
      }
      limit = 2 * Math.max(...fades.map(timeLeft));
      // Once these are over, whatever then plays: a fade cut short, as when
      // a transition is retargeted, has been replaced by the one to wait for.
      const waitFor = (playing: Animation[]) => {
        const left = new Set(playing);
        for (const animation of playing) {
          const over = () => {
            if (!waiting || !left.delete(animation) || left.size > 0) return;
            const next = fadesOf(element);
            if (next.length === 0) go();
            else waitFor(next);
          };
          animation.addEventListener("finish", over);
          animation.addEventListener("cancel", over);
        }
      };
      waitFor(fades);
    } else {
      styled.current = element && styledFade(element);
      if (!styled.current) {
        setState("gone");
        return;
      }
    }
    const timer = setTimeout(go, limit);
    return () => {
      waiting = false;
      styled.current = null;
      clearTimeout(timer);
      played?.cancel();
    };
  }, [ref, state]);

  const leaving = state === "leaving";
  const ends = (kind: Kind) => (event: AnimationEvent | TransitionEvent) => {
    // A fade inside the element bubbles up here too. Only its own counts.
    const own = event.target === event.currentTarget;
    if (leaving && own && styled.current === kind) setState("gone");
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

type Kind = "animation" | "transition";

/**
 * Where the page cannot list an element's animations (jsdom; every browser
 * the site supports can), how long to wait for the end event of the fade
 * its style plays.
 */
const STYLED_LIMIT_MS = 400;

/**
 * The fades the element is playing on itself and has yet to finish. One
 * that repeats for ever is not a fade.
 */
function fadesOf(element: HTMLElement): Animation[] {
  return element
    .getAnimations()
    .filter(
      (animation) =>
        animation.playState !== "finished" &&
        animation.playState !== "idle" &&
        Number.isFinite(timeLeft(animation)),
    );
}

/** In milliseconds. Infinite for one that repeats for ever. */
function timeLeft(animation: Animation): number {
  const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
  return end - Number(animation.currentTime ?? 0);
}

/**
 * Where the page cannot list the element's animations, what its style says
 * it plays as it leaves: its end event is waited for, an animation's rather
 * than a transition's when it has both.
 */
function styledFade(element: HTMLElement): Kind | null {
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
