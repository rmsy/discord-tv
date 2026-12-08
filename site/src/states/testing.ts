import { onTestFinished, vi } from "vitest";
// A test helper, so it may use ui/'s test helpers as the tests do.
// eslint-disable-next-line no-restricted-imports
import { stubAnimations } from "../ui/testing";

/**
 * jsdom cannot animate an element from script. This stands in for the
 * browser, `animate` and `getAnimations` both, for one test, and keeps every
 * animation asked for in `played`, to be finished by hand. `restore` takes
 * both away before the test ends.
 */
export function stubAnimate() {
  const animations = stubAnimations();
  function animate(
    this: HTMLElement,
    keyframes: Keyframe[],
    options: KeyframeAnimationOptions,
  ) {
    return animations.play(this, keyframes, options);
  }
  Object.defineProperty(HTMLElement.prototype, "animate", {
    value: animate,
    configurable: true,
    writable: true,
  });
  const unstub = () => {
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
  };
  onTestFinished(unstub);
  return {
    played: animations.played,
    restore: () => {
      unstub();
      animations.restore();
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
