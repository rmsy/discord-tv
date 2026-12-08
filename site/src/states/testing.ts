import { vi } from "vitest";

/** What a test sees of an animation the handoff asked the browser for. */
export interface PlayedAnimation {
  element: HTMLElement;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  cancel: () => void;
  onfinish: (() => void) | null;
}

/**
 * jsdom cannot animate an element from script. This stands in for the
 * browser and keeps every animation asked for, to be finished by hand.
 * Call the returned `restore` after the test.
 */
export function stubAnimate() {
  const played: PlayedAnimation[] = [];
  const animate = vi.fn(function (
    this: HTMLElement,
    keyframes: Keyframe[],
    options: KeyframeAnimationOptions,
  ) {
    const animation: PlayedAnimation = {
      element: this,
      keyframes,
      options,
      cancel: vi.fn(),
      onfinish: null,
    };
    played.push(animation);
    return animation;
  });
  Object.defineProperty(HTMLElement.prototype, "animate", {
    value: animate,
    configurable: true,
    writable: true,
  });
  return {
    played,
    restore: () => {
      Reflect.deleteProperty(HTMLElement.prototype, "animate");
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
