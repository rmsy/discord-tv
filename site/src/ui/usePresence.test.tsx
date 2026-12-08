import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addStyle, endAnimation } from "./testing";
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

const fade = (rule: string) => addStyle(`[data-leaving] { ${rule} }`);

/** A fade as the browser lists it: one of `element.getAnimations()`. */
class Fade {
  playState: AnimationPlayState = "running";
  cancel = vi.fn(() => {
    this.playState = "idle";
    this.reject(new DOMException("Cancelled", "AbortError"));
  });
  finished: Promise<void>;
  effect: { getComputedTiming: () => ComputedEffectTiming };
  private resolve = () => {};
  private reject: (reason: unknown) => void = () => {};

  constructor(
    readonly element: Element,
    endTime: number,
    public currentTime = 0,
  ) {
    this.effect = { getComputedTiming: () => ({ endTime }) };
    this.finished = new Promise<void>((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
    this.finished.catch(() => {});
  }

  finish() {
    this.playState = "finished";
    this.resolve();
    return this.finished;
  }
}

describe("usePresence, where the page lists an element's animations", () => {
  let fades: Fade[];
  /** Gives each element that leaves these fades, as CSS would. */
  let styled: (element: Element) => Fade[];
  let styledPlayed: boolean;

  beforeEach(() => {
    fades = [];
    styled = () => [];
    styledPlayed = false;
    Object.defineProperty(HTMLElement.prototype, "getAnimations", {
      configurable: true,
      value: function (this: HTMLElement) {
        // The stylesheet's fades begin when it starts to leave.
        if (this.hasAttribute("data-leaving") && !styledPlayed) {
          styledPlayed = true;
          fades.push(...styled(this));
        }
        return fades.filter(({ element }) => element === this);
      },
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "getAnimations");
  });

  /** Plays a fade from script, as `Tuning` does. */
  const play =
    (length: number) =>
    (element: HTMLElement): Animation => {
      const fade = new Fade(element, length);
      fades.push(fade);
      return fade as unknown as Animation;
    };

  it("keeps an element faded by an animation played from script until it finishes", async () => {
    const { rerender } = render(<Note text="Hello" leave={play(850)} />);
    rerender(<Note text={null} leave={play(850)} />);

    const note = screen.getByText("Hello");
    expect(note).toHaveAttribute("data-leaving");
    expect(fades).toHaveLength(1);
    await act(() => Promise.resolve());
    expect(note).toBeInTheDocument();

    await act(() => fades[0]?.finish());
    expect(note).not.toBeInTheDocument();
  });

  it("waits for every fade the element plays, not the first to end", async () => {
    const leave = play(850);
    styled = (element) => [new Fade(element, 250)];
    const { rerender } = render(<Note text="Hello" leave={leave} />);
    rerender(<Note text={null} leave={leave} />);
    const note = screen.getByText("Hello");

    await act(() => fades[1]?.finish());
    expect(note).toBeInTheDocument();
    await act(() => fades[0]?.finish());
    expect(note).not.toBeInTheDocument();
  });

  it("waits for the fade that replaces one cut short", async () => {
    styled = (element) => [new Fade(element, 250)];
    const { rerender } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);
    const note = screen.getByText("Hello");

    // As when a transition is retargeted: the old one is cancelled and a
    // new one takes over.
    const retargeted = new Fade(note, 250);
    fades.push(retargeted);
    await act(() => {
      fades[0]?.cancel();
      return Promise.resolve();
    });
    expect(note).toBeInTheDocument();
    await act(() => retargeted.finish());
    expect(note).not.toBeInTheDocument();
  });

  it("plays the fade once, however often the page draws while it leaves", () => {
    const { rerender } = render(<Note text="Hello" leave={play(850)} />);
    rerender(<Note text={null} leave={play(850)} />);
    rerender(<Note text={null} leave={play(850)} />);

    expect(fades).toHaveLength(1);
    expect(fades[0]?.cancel).not.toHaveBeenCalled();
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

  it("counts only the time a fade has left", () => {
    vi.useFakeTimers();
    styled = (element) => [new Fade(element, 250, 150)];
    const { rerender, container } = render(<Note text="Hello" />);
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
    styled = (element) => {
      const over = new Fade(element, 250);
      void over.finish();
      return [over, new Fade(element, Infinity)];
    };
    const { rerender, container } = render(<Note text="Hello" />);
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

  it("cancels what it played and stays when it opens again while leaving", async () => {
    vi.useFakeTimers();
    const leave = play(850);
    const { rerender } = render(<Note text="Hello" leave={leave} />);
    rerender(<Note text={null} leave={leave} />);
    rerender(<Note text="Again" leave={leave} />);

    const note = screen.getByText("Again");
    expect(fades[0]?.cancel).toHaveBeenCalled();
    expect(note).not.toHaveAttribute("data-leaving");
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(note).toBeInTheDocument();
  });
});

describe("usePresence, where the page cannot list animations (jsdom)", () => {
  it("keeps an element that is not a dialog until its transition ends", () => {
    fade("transition-duration: 0.2s;");
    const { rerender } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);

    const note = screen.getByText("Hello");
    expect(note).toHaveAttribute("data-leaving");
    // A transition ending inside it is not its own.
    fireEvent.transitionEnd(screen.getByText("inside"));
    expect(note).toBeInTheDocument();
    fireEvent.transitionEnd(note);
    expect(note).not.toBeInTheDocument();
  });

  it("keeps it until its animation ends", () => {
    fade("animation-name: leave;");
    const { rerender } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);

    const note = screen.getByText("Hello");
    expect(note).toHaveAttribute("data-leaving");
    endAnimation(note);
    expect(note).not.toBeInTheDocument();
  });

  it("waits for its animation, not a transition that ends first", () => {
    fade("animation-name: leave; transition-duration: 0.1s;");
    const { rerender } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);

    const note = screen.getByText("Hello");
    fireEvent.transitionEnd(note);
    expect(note).toBeInTheDocument();
    endAnimation(note);
    expect(note).not.toBeInTheDocument();
  });

  it("lets it go when no fade reports its end", () => {
    fade("transition-duration: 0.2s;");
    vi.useFakeTimers();
    const { rerender, container } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);
    expect(screen.getByText("Hello")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(screen.getByText("Hello")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("lets it go at once when it has no fade to play", () => {
    fade("transition-duration: 0s, 0s;");
    const { rerender, container } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("brings it straight back when it opens again while leaving", () => {
    fade("transition-duration: 0.2s;");
    vi.useFakeTimers();
    const { rerender } = render(<Note text="Hello" />);
    rerender(<Note text={null} />);
    rerender(<Note text="Again" />);

    const note = screen.getByText("Again");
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
