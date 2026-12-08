import { act, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubAnimations } from "./testing";
import { useHeld, usePresence, type PresenceOptions } from "./usePresence";

afterEach(() => {
  vi.useRealTimers();
});

/** Something that is not a dialog, told what to show by a value that turns
 * null when it should go. */
function Note({ text, leave }: { text: string | null } & PresenceOptions) {
  const ref = useRef<HTMLParagraphElement>(null);
  const { mounted, presenceProps } = usePresence(ref, text !== null, {
    leave,
  });
  const shown = useHeld(text, text === null);
  if (!mounted) return null;
  return (
    <p ref={ref} {...presenceProps}>
      {shown}
      <span>inside</span>
    </p>
  );
}

describe("usePresence", () => {
  let animations: ReturnType<typeof stubAnimations>;
  beforeEach(() => {
    animations = stubAnimations();
  });

  /** Plays a fade from script, as `Tuning` does. */
  const play =
    (duration: number) =>
    (element: HTMLElement): Animation =>
      animations.fade(element, duration) as unknown as Animation;

  it("keeps an element faded by an animation played from script until it finishes", () => {
    const { rerender } = render(<Note text="Hello" leave={play(850)} />);
    rerender(<Note text={null} leave={play(850)} />);

    const note = screen.getByText("Hello");
    expect(note).toHaveAttribute("data-leaving");
    expect(animations.played).toHaveLength(1);
    expect(note).toBeInTheDocument();

    act(() => animations.played[0]?.finish());
    expect(note).not.toBeInTheDocument();
  });

  it("keeps an element faded by its stylesheet until the fade ends", () => {
    animations.fadeOnLeaving(200);
    const { rerender } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);

    const note = screen.getByText("Hello");
    expect(note).toHaveAttribute("data-leaving");
    animations.end(note);
    expect(note).not.toBeInTheDocument();
  });

  it("does not wait for what plays inside it", () => {
    const { rerender, container } = render(<Note text="Hello" />);
    animations.fade(screen.getByText("inside"), 200);
    rerender(<Note text={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("waits for every fade the element plays, not the first to end", () => {
    const leave = play(850);
    animations.fadeOnLeaving(250);
    const { rerender } = render(<Note text="Hello" leave={leave} />);
    rerender(<Note text={null} leave={leave} />);
    const note = screen.getByText("Hello");
    const [fromScript, fromStyle] = animations.played;

    act(() => fromStyle?.finish());
    expect(note).toBeInTheDocument();
    act(() => fromScript?.finish());
    expect(note).not.toBeInTheDocument();
  });

  it("waits for the fade that replaces one cut short", () => {
    animations.fadeOnLeaving(250);
    const { rerender } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);
    const note = screen.getByText("Hello");

    // As when a transition is retargeted: the old one is cancelled and a
    // new one takes over.
    const retargeted = animations.fade(note, 250);
    act(() => animations.played[0]?.cancel());
    expect(note).toBeInTheDocument();
    act(() => retargeted.finish());
    expect(note).not.toBeInTheDocument();
  });

  it("plays the fade once, however often the page draws while it leaves", () => {
    const { rerender } = render(<Note text="Hello" leave={play(850)} />);
    rerender(<Note text={null} leave={play(850)} />);
    rerender(<Note text={null} leave={play(850)} />);

    expect(animations.played).toHaveLength(1);
    expect(animations.played[0]?.cancel).not.toHaveBeenCalled();
  });

  it("lets it go at twice the length of a fade that never ends", () => {
    vi.useFakeTimers();
    const leave = play(850);
    const { rerender, container } = render(<Note text="Hello" leave={leave} />);
    rerender(<Note text={null} leave={leave} />);

    act(() => {
      vi.advanceTimersByTime(1699);
    });
    expect(screen.getByText("Hello")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("waits for the fade that replaces one cut short for as long as it plays", () => {
    vi.useFakeTimers();
    animations.fadeOnLeaving(100);
    const { rerender, container } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);
    const note = screen.getByText("Hello");

    act(() => {
      vi.advanceTimersByTime(50);
    });
    animations.fade(note, 400);
    act(() => animations.played[0]?.cancel());
    act(() => {
      vi.advanceTimersByTime(799);
    });
    expect(note).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("counts a fade played slower as the longer time it takes", () => {
    vi.useFakeTimers();
    const { rerender, container } = render(<Note text="Hello" />);
    animations.fade(screen.getByText("Hello"), 200).playbackRate = 0.25;
    rerender(<Note text={null} />);

    act(() => {
      vi.advanceTimersByTime(1599);
    });
    expect(screen.getByText("Hello")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("counts only the time a fade has left", () => {
    vi.useFakeTimers();
    const { rerender, container } = render(<Note text="Hello" />);
    const fading = animations.fade(screen.getByText("Hello"), 250);
    fading.currentTime = 150;
    rerender(<Note text={null} />);

    act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(screen.getByText("Hello")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("lets it go at once with only fades that are over or never end", () => {
    const { rerender, container } = render(<Note text="Hello" />);
    const note = screen.getByText("Hello");
    animations.fade(note, 250).finish();
    animations.fade(note, Infinity);
    rerender(<Note text={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lets it go at once when nothing plays, as with reduced motion", () => {
    const { rerender, container } = render(
      <Note text="Hello" leave={() => null} />,
    );
    rerender(<Note text={null} leave={() => null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lets it go at once where the page cannot list animations", () => {
    animations.restore();
    animations.fadeOnLeaving(200);
    const { rerender, container } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("brings back an element faded by its stylesheet when it opens again while leaving", () => {
    vi.useFakeTimers();
    animations.fadeOnLeaving(200);
    const { rerender } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);
    rerender(<Note text="Again" />);

    const note = screen.getByText("Again");
    expect(note).not.toHaveAttribute("data-leaving");
    act(() => {
      vi.runAllTimers();
    });
    act(() => animations.played[0]?.finish());
    expect(note).toBeInTheDocument();
  });

  it("cancels what it played and stays when it opens again while leaving", () => {
    vi.useFakeTimers();
    const leave = play(850);
    const { rerender } = render(<Note text="Hello" leave={leave} />);
    rerender(<Note text={null} leave={leave} />);
    rerender(<Note text="Again" leave={leave} />);

    const note = screen.getByText("Again");
    expect(animations.played[0]?.cancel).toHaveBeenCalled();
    expect(note).not.toHaveAttribute("data-leaving");
    act(() => {
      vi.runAllTimers();
    });
    expect(note).toBeInTheDocument();
  });
});

describe("useHeld", () => {
  function Held({ value, hold }: { value: string; hold: boolean }) {
    return <p>{useHeld(value, hold)}</p>;
  }

  it("follows the value until it is held, then keeps the value it had", () => {
    const { rerender } = render(<Held value="a" hold={false} />);
    rerender(<Held value="b" hold={false} />);
    expect(screen.getByText("b")).toBeInTheDocument();

    rerender(<Held value="c" hold />);
    rerender(<Held value="d" hold />);
    expect(screen.getByText("b")).toBeInTheDocument();

    rerender(<Held value="e" hold={false} />);
    expect(screen.getByText("e")).toBeInTheDocument();
  });
});
