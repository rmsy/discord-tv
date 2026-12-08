import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HANDOFF, playHandoff } from "./motion";
import { stubAnimate, stubReducedMotion } from "./testing";

describe("the handoff, 4b (D4)", () => {
  it("settles the picture in over a second, from a little larger and blurred", () => {
    expect(HANDOFF.picture).toEqual({
      duration: 1000,
      keyframes: [
        { opacity: 0, transform: "scale(1.05)", filter: "blur(14px)" },
        { opacity: 1, transform: "scale(1)", filter: "blur(0px)" },
      ],
    });
  });

  it("fades the tuning screen out during the settle, gone by 0.85 seconds", () => {
    expect(HANDOFF.text).toEqual({
      duration: 850,
      keyframes: [{ opacity: 1 }, { opacity: 0 }],
      fill: "forwards",
    });
    expect(HANDOFF.text.duration).toBeLessThan(HANDOFF.picture.duration);
  });

  it("eases both the same way", () => {
    expect(HANDOFF.easing).toBe("cubic-bezier(0.4, 0, 0.2, 1)");
  });
});

describe("playHandoff", () => {
  let animate: ReturnType<typeof stubAnimate>;
  beforeEach(() => {
    animate = stubAnimate();
  });
  afterEach(() => {
    animate.restore();
    vi.unstubAllGlobals();
  });

  it("plays a part of the handoff with its duration and the easing", () => {
    const element = document.createElement("div");
    playHandoff(element, HANDOFF.text);
    expect(animate.played).toEqual([
      expect.objectContaining({
        element,
        keyframes: HANDOFF.text.keyframes,
        options: {
          duration: HANDOFF.text.duration,
          easing: HANDOFF.easing,
          fill: "forwards",
        },
      }),
    ]);
  });

  it("plays nothing with reduced motion", () => {
    stubReducedMotion(true);
    expect(playHandoff(document.createElement("div"), HANDOFF.picture)).toBe(
      null,
    );
    expect(animate.played).toEqual([]);
  });

  it("plays where motion is allowed", () => {
    stubReducedMotion(false);
    expect(
      playHandoff(document.createElement("div"), HANDOFF.picture),
    ).not.toBeNull();
  });

  it("plays nothing where the browser cannot animate from script", () => {
    animate.restore();
    expect(playHandoff(document.createElement("div"), HANDOFF.picture)).toBe(
      null,
    );
  });
});
