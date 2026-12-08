import { heartbeatResponses, NOW } from "@discord-tv/shared/fixtures";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StillWatching, type StillWatchingProps } from "./StillWatching";
import { axeViolations, button, expectFocusKept } from "./testing";

const asked = heartbeatResponses.asked.stillWatching;
const SECOND = 1000;

const prompt = (props: Partial<StillWatchingProps> = {}) => (
  <StillWatching
    asking={asked}
    now={NOW}
    actions={{ keepWatching: vi.fn(), stop: vi.fn() }}
    {...props}
  />
);

function draw(props: Partial<StillWatchingProps> = {}) {
  const actions = { keepWatching: vi.fn(), stop: vi.fn() };
  const { rerender, container } = render(prompt({ actions, ...props }));
  return {
    actions,
    container,
    change: (changes: Partial<StillWatchingProps>) =>
      rerender(prompt({ actions, ...props, ...changes })),
  };
}

const line = () => screen.getByText(/^The stream will stop in/).textContent;
const bar = () =>
  screen.getByRole("progressbar", { name: "Time left" }).ariaValueNow;
function pass(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Still watching?", () => {
  it("is not in the page until the viewer is asked", () => {
    const started = vi.spyOn(globalThis, "setInterval");
    draw({ asking: null });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(started).not.toHaveBeenCalled();
  });

  it("asks, says when the stream stops and offers the two answers", () => {
    draw();
    expect(
      screen.getByRole("dialog", { name: "Still watching?" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Still watching?" }),
    ).toBeVisible();
    expect(line()).toBe("The stream will stop in 60 seconds.");
    expect(bar()).toBe("100");
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Keep watching", "Stop"]);
  });

  it("counts down by itself, second by second", () => {
    vi.useFakeTimers();
    draw();

    pass(SECOND);
    expect(line()).toBe("The stream will stop in 59 seconds.");
    pass(29 * SECOND);
    expect(line()).toBe("The stream will stop in 30 seconds.");
    expect(bar()).toBe("50");
    pass(29 * SECOND);
    expect(line()).toBe("The stream will stop in 1 second.");
    expect(bar()).toBe("2");
  });

  it("says 0 only when the time is up", () => {
    draw({ now: asked.stopsAt - 400 });
    expect(line()).toBe("The stream will stop in 1 second.");
  });

  it("is right after time passed that no tick counted", () => {
    vi.useFakeTimers();
    draw();

    // A computer that slept: the clock moved on and one late tick follows.
    vi.setSystemTime(Date.now() + 40 * SECOND);
    pass(SECOND);
    expect(line()).toBe("The stream will stop in 19 seconds.");
  });

  it("stops at nothing left", () => {
    vi.useFakeTimers();
    draw();

    pass(60 * SECOND);
    expect(line()).toBe("The stream will stop in 0 seconds.");
    expect(bar()).toBe("0");
    pass(5 * SECOND);
    expect(line()).toBe("The stream will stop in 0 seconds.");
  });

  it("follows the page's clock when that moves", () => {
    vi.useFakeTimers();
    const { change } = draw();
    pass(10 * SECOND);

    change({ now: NOW + 45 * SECOND });
    expect(line()).toBe("The stream will stop in 15 seconds.");
    pass(SECOND);
    expect(line()).toBe("The stream will stop in 14 seconds.");
  });

  it("starts from the time that is left when it opens late", () => {
    draw({ now: asked.stopsAt - 20 * SECOND });
    expect(line()).toBe("The stream will stop in 20 seconds.");
    expect(bar()).toBe("33");
  });

  it("stops counting once it is answered", () => {
    const started = vi.spyOn(globalThis, "setInterval");
    const stopped = vi.spyOn(globalThis, "clearInterval");
    const { change } = draw();
    expect(started).toHaveBeenCalledTimes(1);

    change({ asking: null });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(stopped).toHaveBeenCalledExactlyOnceWith(
      started.mock.results[0]?.value,
    );
  });

  it("passes on each answer", () => {
    const { actions } = draw();

    fireEvent.click(button("Keep watching"));
    expect(actions.keepWatching).toHaveBeenCalledWith();
    expect(actions.stop).not.toHaveBeenCalled();

    fireEvent.click(button("Stop"));
    expect(actions.stop).toHaveBeenCalledWith();
    expect(actions.keepWatching).toHaveBeenCalledTimes(1);
  });

  it("has to be answered: Esc does nothing", async () => {
    const { actions } = draw();

    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(actions.keepWatching).not.toHaveBeenCalled();
    expect(actions.stop).not.toHaveBeenCalled();
  });

  it("keeps focus while it is open and gives it back after", async () => {
    await expectFocusKept((open) => prompt(open ? {} : { asking: null }), {
      startsOn: "Keep watching",
      first: "Keep watching",
      last: "Stop",
    });
  });

  it("passes axe", async () => {
    const { container } = draw();
    expect(await axeViolations(container)).toEqual([]);
  });
});
