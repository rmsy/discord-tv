import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addStyle, endAnimation } from "./testing";
import { useHeld, usePresence } from "./usePresence";

afterEach(() => {
  vi.useRealTimers();
});

/** Something that is not a dialog, told what to show by a value that turns
 * null when it should go. */
function Note({ text }: { text: string | null }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const { mounted, presenceProps } = usePresence(ref, text !== null);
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

describe("usePresence", () => {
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
