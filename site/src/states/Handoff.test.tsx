import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Handoff, type HandoffProps } from "./Handoff";
import { HANDOFF } from "./motion";
import { stubAnimate, stubReducedMotion } from "./testing";

const wrap = (props: Omit<HandoffProps, "children">) => (
  <Handoff {...props}>
    <p>The picture</p>
  </Handoff>
);

function draw(props: Omit<HandoffProps, "children">) {
  const { rerender } = render(wrap(props));
  return { change: (next: typeof props) => rerender(wrap(next)) };
}

/** The element that is hidden and settles: the one around the picture. */
const settling = () => screen.getByText("The picture").parentElement;

let animate: ReturnType<typeof stubAnimate>;
beforeEach(() => {
  animate = stubAnimate();
});
afterEach(() => {
  animate.restore();
  vi.unstubAllGlobals();
});

describe("Handoff", () => {
  it("hides the picture while the page waits for a channel", () => {
    draw({ tuning: true, failed: false });
    expect(settling()).toHaveAttribute("data-waiting");
  });

  it("shows a picture that is already on without settling it", () => {
    draw({ tuning: false, failed: false });
    expect(settling()).not.toHaveAttribute("data-waiting");
    expect(animate.played).toEqual([]);
  });

  it("settles the picture in when the channel is ready", () => {
    const { change } = draw({ tuning: true, failed: false });
    change({ tuning: false, failed: false });

    expect(settling()).not.toHaveAttribute("data-waiting");
    expect(animate.played).toEqual([
      expect.objectContaining({
        element: settling(),
        keyframes: HANDOFF.picture.keyframes,
        options: {
          duration: HANDOFF.picture.duration,
          easing: HANDOFF.easing,
        },
      }),
    ]);
  });

  it("settles nothing when the wait ends because the tune failed", () => {
    const { change } = draw({ tuning: true, failed: false });
    change({ tuning: false, failed: true });
    expect(settling()).not.toHaveAttribute("data-waiting");
    expect(animate.played).toEqual([]);
  });

  it("hides the picture again, settle and all, when another channel is tuned", () => {
    const { change } = draw({ tuning: true, failed: false });
    change({ tuning: false, failed: false });
    change({ tuning: true, failed: false });
    expect(animate.played[0]?.cancel).toHaveBeenCalled();
    expect(settling()).toHaveAttribute("data-waiting");
  });

  it("settles nothing again while the picture stays", () => {
    const { change } = draw({ tuning: true, failed: false });
    change({ tuning: false, failed: false });
    change({ tuning: false, failed: false });
    expect(animate.played).toHaveLength(1);
  });

  it("with reduced motion, simply shows the picture", () => {
    stubReducedMotion(true);
    const { change } = draw({ tuning: true, failed: false });
    change({ tuning: false, failed: false });
    expect(settling()).not.toHaveAttribute("data-waiting");
    expect(animate.played).toEqual([]);
  });
});
