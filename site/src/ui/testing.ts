import { act } from "@testing-library/react";
import { onTestFinished, vi } from "vitest";

/**
 * An animation as the browser lists it in `element.getAnimations()`. It
 * stays at its start until it is finished or cancelled by hand. Unlike the
 * browser's, it tells its listeners at once rather than in a later task.
 */
class FakeAnimation {
  playState: AnimationPlayState = "running";
  /** Set it to have the animation played faster or slower. */
  playbackRate = 1;
  /** In milliseconds. Set it to have part of the animation played. */
  currentTime = 0;
  readonly effect: { getComputedTiming: () => { endTime: number } };
  readonly cancel = vi.fn(() => this.end("idle", "cancel"));
  private readonly listeners: { type: string; listener: () => void }[] = [];

  constructor(
    readonly element: Element,
    readonly keyframes: Keyframe[],
    readonly options: KeyframeAnimationOptions,
  ) {
    const endTime = Number(options.duration ?? 0);
    this.effect = { getComputedTiming: () => ({ endTime }) };
  }

  addEventListener(type: "finish" | "cancel", listener: () => void) {
    this.listeners.push({ type, listener });
  }

  /** Ends it, as the browser does when its time is up. */
  finish() {
    this.end("finished", "finish");
  }

  private end(state: AnimationPlayState, type: string) {
    this.playState = state;
    for (const each of this.listeners) if (each.type === type) each.listener();
  }
}

/**
 * jsdom cannot list an element's animations. This stands in for the
 * browser's `getAnimations` for one test, and lists the animations played
 * with `play` or `fade`, and the fade a stylesheet plays as an element
 * leaves, given with `fadeOnLeaving`. By default nothing plays and an
 * element leaves at once.
 */
export function stubAnimations() {
  const played: FakeAnimation[] = [];
  const play = (
    element: Element,
    keyframes: Keyframe[],
    options: KeyframeAnimationOptions,
  ) => {
    const animation = new FakeAnimation(element, keyframes, options);
    played.push(animation);
    return animation;
  };
  let leaving: number | null = null;
  const styled = new WeakSet<Element>();

  function getAnimations(this: Element, options: GetAnimationsOptions = {}) {
    if (
      leaving !== null &&
      !styled.has(this) &&
      this.matches("[data-leaving]")
    ) {
      styled.add(this);
      play(this, [], { duration: leaving });
    }
    return played.filter(({ element }) =>
      options.subtree ? this.contains(element) : element === this,
    );
  }
  Object.defineProperty(Element.prototype, "getAnimations", {
    value: getAnimations,
    configurable: true,
    writable: true,
  });
  const restore = () => {
    Reflect.deleteProperty(Element.prototype, "getAnimations");
  };
  onTestFinished(restore);

  return {
    /** Every animation played so far, oldest first. */
    played,
    play,
    /** Plays a fade of `duration` milliseconds on the element. */
    fade: (element: Element, duration: number) =>
      play(element, [], { duration }),
    /**
     * Gives each element a fade of `duration` milliseconds as it leaves, as
     * a stylesheet styling `data-leaving` would. It starts the first time the
     * page lists the element's animations while it is leaving.
     */
    fadeOnLeaving: (duration: number) => {
      leaving = duration;
    },
    /** Finishes every animation the element is playing on itself. */
    end: (element: Element) => {
      act(() => {
        for (const animation of played) {
          if (
            animation.element === element &&
            animation.playState === "running"
          ) {
            animation.finish();
          }
        }
      });
    },
    restore,
  };
}

/**
 * Watches the keys that reach the page: a `keydown` spy on the document,
 * removed when the test finishes.
 */
export function pageKeys() {
  const onKey = vi.fn();
  document.addEventListener("keydown", onKey);
  onTestFinished(() => document.removeEventListener("keydown", onKey));
  return onKey;
}
