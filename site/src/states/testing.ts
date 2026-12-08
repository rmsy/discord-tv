import { vi } from "vitest";

/** What a test sees of an animation the handoff asked the browser for. */
export interface PlayedAnimation {
  element: HTMLElement;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  playState: AnimationPlayState;
  /** At its start, and staying there until finished by hand. */
  currentTime: number;
  effect: { getComputedTiming: () => { endTime: number } };
  finished: Promise<void>;
  cancel: () => void;
  /** Ends it, as the browser does when its time is up. */
  finish: () => Promise<void>;
}

/**
 * jsdom cannot animate an element from script. This stands in for the
 * browser, `animate` and `getAnimations` both, and keeps every animation
 * asked for, to be finished by hand (awaited in `act`, since what waits
 * for it hears through a promise). Call the returned `restore` after the
 * test.
 */
export function stubAnimate() {
  const played: PlayedAnimation[] = [];
  const animate = vi.fn(function (
    this: HTMLElement,
    keyframes: Keyframe[],
    options: KeyframeAnimationOptions,
  ) {
    let resolve = () => {};
    let reject: (reason: unknown) => void = () => {};
    const finished = new Promise<void>((done, failed) => {
      resolve = done;
      reject = failed;
    });
    // Nothing need wait for it to say it was cancelled.
    finished.catch(() => {});
    const animation: PlayedAnimation = {
      element: this,
      keyframes,
      options,
      playState: "running",
      currentTime: 0,
      effect: {
        getComputedTiming: () => ({ endTime: Number(options.duration ?? 0) }),
      },
      finished,
      cancel: vi.fn(() => {
        animation.playState = "idle";
        reject(new DOMException("Cancelled", "AbortError"));
      }),
      finish: () => {
        animation.playState = "finished";
        resolve();
        return finished;
      },
    };
    played.push(animation);
    return animation;
  });
  function getAnimations(this: HTMLElement) {
    return played.filter(({ element }) => element === this);
  }
  for (const [name, value] of Object.entries({ animate, getAnimations })) {
    Object.defineProperty(HTMLElement.prototype, name, {
      value,
      configurable: true,
      writable: true,
    });
  }
  return {
    played,
    restore: () => {
      Reflect.deleteProperty(HTMLElement.prototype, "animate");
      Reflect.deleteProperty(HTMLElement.prototype, "getAnimations");
    },
  };
}

/** The viewer's motion setting. jsdom has no `matchMedia`. */
export function stubReducedMotion(reduced: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query === "(prefers-reduced-motion: reduce)",
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}
