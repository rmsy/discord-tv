import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stubAnimations } from "../ui/testing";
import { NumberEntry } from "./NumberEntry";
import css from "./NumberEntry.module.css?raw";

afterEach(() => {
  vi.useRealTimers();
});

/** Gives the entry the fade its stylesheet plays as it leaves. */
function fadeOnLeaving() {
  const animations = stubAnimations();
  animations.fadeOnLeaving(200);
  return animations;
}

describe("Channel number entry", () => {
  it("draws nothing while no number is being typed", () => {
    const { container } = render(<NumberEntry digits={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("draws nothing for no digits at all", () => {
    const { container } = render(<NumberEntry digits="" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the digits as they are typed", () => {
    const { rerender } = render(<NumberEntry digits="2" />);
    expect(screen.getByText("2")).toBeVisible();

    rerender(<NumberEntry digits="20" />);
    expect(screen.getByText("20")).toBeVisible();
    rerender(<NumberEntry digits="20." />);
    expect(screen.getByText("20.")).toBeVisible();
  });

  it("fades the last digits when entry ends, then leaves the page", () => {
    const animations = fadeOnLeaving();
    const { rerender, container } = render(<NumberEntry digits="20" />);
    const entry = container.firstElementChild;
    expect(entry).not.toHaveAttribute("data-leaving");

    rerender(<NumberEntry digits={null} />);
    expect(screen.getByText("20")).toBeInTheDocument();
    expect(entry).toHaveAttribute("data-leaving");

    animations.end(entry!);
    expect(container).toBeEmptyDOMElement();
  });

  it("leaves the page even when no fade reports its end", () => {
    fadeOnLeaving();
    vi.useFakeTimers();
    const { rerender, container } = render(<NumberEntry digits="20" />);

    rerender(<NumberEntry digits={null} />);
    expect(screen.getByText("20")).toBeInTheDocument();
    act(() => {
      vi.runAllTimers();
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("comes straight back when a digit is typed during the fade", () => {
    fadeOnLeaving();
    vi.useFakeTimers();
    const { rerender, container } = render(<NumberEntry digits="20" />);
    rerender(<NumberEntry digits={null} />);

    expect(container.firstElementChild).toHaveAttribute("data-leaving");
    rerender(<NumberEntry digits="7" />);
    expect(container.firstElementChild).not.toHaveAttribute("data-leaving");
    act(() => {
      vi.runAllTimers();
    });
    expect(screen.getByText("7")).toBeVisible();
  });

  it("leaves at once when it has no fade to play", () => {
    const { rerender, container } = render(<NumberEntry digits="20" />);
    rerender(<NumberEntry digits={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("is the size and weight of the number on the tuning screen", () => {
    expect(css).toMatch(/font-size: min\(var\(--text-display\), /);
    expect(css).toContain("font-weight: var(--weight-light)");
    expect(css).toContain("letter-spacing: var(--tracking-display)");
  });

  it("never takes a press meant for what is under it", () => {
    expect(css).toContain("pointer-events: none");
  });
});
