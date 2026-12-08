import {
  useEffectEvent,
  useLayoutEffect,
  useState,
  type RefObject,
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

  // Played once each time it leaves, whatever draws meanwhile.
  const play = useEffectEvent(
    (element: HTMLElement) => leave?.(element) ?? null,
  );

  useLayoutEffect(() => {
    if (state !== "leaving") return;
    const element = ref.current;
    if (!element) {
      setState("gone");
      return;
    }
    const played = play(element);
    const fades = fadesOf(element);
    if (fades.length === 0) {
      setState("gone");
      return;
    }
    let waiting = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Once these are over, whatever then plays: a fade cut short, as when a
    // transition is retargeted, has been replaced by the one to wait for.
    // Each time, it is given up on after twice the longest left to play.
    const waitFor = (playing: Animation[]) => {
      clearTimeout(timer);
      timer = setTimeout(
        () => {
          if (waiting) setState("gone");
        },
        2 * Math.max(...playing.map(timeLeft)),
      );
      const left = new Set(playing);
      for (const animation of playing) {
        const over = () => {
          if (!waiting || !left.delete(animation) || left.size > 0) return;
          const next = fadesOf(element);
          if (next.length === 0) setState("gone");
          else waitFor(next);
        };
        animation.addEventListener("finish", over);
        animation.addEventListener("cancel", over);
      }
    };
    waitFor(fades);
    return () => {
      waiting = false;
      clearTimeout(timer);
      played?.cancel();
    };
  }, [ref, state]);

  const leaving = state === "leaving";
  return {
    mounted: state !== "gone",
    leaving,
    presenceProps: { "data-leaving": leaving || undefined },
  } as const;
}

/**
 * The fades the element is playing on itself and has yet to finish. One
 * that repeats for ever is not a fade. Where the page cannot list them, as
 * in jsdom, there are none.
 */
function fadesOf(element: HTMLElement): Animation[] {
  if (typeof element.getAnimations !== "function") return [];
  return element
    .getAnimations()
    .filter(
      (animation) =>
        animation.playState !== "finished" &&
        animation.playState !== "idle" &&
        Number.isFinite(timeLeft(animation)),
    );
}

/**
 * In milliseconds, at the speed it plays. Infinite for one that repeats for
 * ever.
 */
function timeLeft(animation: Animation): number {
  const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
  const left = end - Number(animation.currentTime ?? 0);
  return left / Math.abs(animation.playbackRate || 1);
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
