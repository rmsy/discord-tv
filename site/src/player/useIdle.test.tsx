import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Controls } from "./PlayerScreen";
import { IDLE_MS, useIdle } from "./useIdle";

const setControls = vi.fn<(controls: Controls) => void>();

/**
 * A chrome with one control, over a picture, on a page that does as it is
 * asked. The button outside stands for everything else on the page.
 */
function Page({ start = "shown" as Controls, hold = false, tapHides = false }) {
  const [controls, set] = useState(start);
  const root = useRef<HTMLDivElement>(null);
  useIdle(root, {
    controls,
    hold,
    tapHides,
    setControls: (next) => {
      setControls(next);
      set(next);
    },
  });
  return (
    <>
      <video data-testid="picture" />
      <div ref={root} data-controls={controls}>
        <button>Captions</button>
      </div>
      <button>Elsewhere</button>
    </>
  );
}

const chrome = () => document.querySelector("[data-controls]");
const control = () => screen.getByRole("button", { name: "Captions" });
const elsewhere = () => screen.getByRole("button", { name: "Elsewhere" });
const picture = () => screen.getByTestId("picture");
const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

/** The pointer moves to a new place each time, as a hand does. */
let x = 0;
const movePointer = (target: Element | Document = document, type = "mouse") =>
  fireEvent.pointerMove(target, { screenX: (x += 10), pointerType: type });
const pressKey = (key: string) => fireEvent.keyDown(document, { key });
const focus = (target: HTMLElement) => act(() => target.focus());

const stirrings: [string, () => void][] = [
  ["the pointer moves", () => movePointer()],
  ["the viewer clicks or taps", () => fireEvent.click(document)],
  ["a key is pressed", () => pressKey("m")],
  ["focus moves", () => focus(elsewhere())],
];

beforeEach(() => {
  vi.useFakeTimers();
  setControls.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("when the viewer is still", () => {
  it("asks to hide once the wait is over, and not before", () => {
    render(<Page />);
    wait(IDLE_MS - 1);
    expect(chrome()).toHaveAttribute("data-controls", "shown");
    expect(setControls).not.toHaveBeenCalled();

    wait(1);
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
    expect(chrome()).toHaveAttribute("data-controls", "hidden");
  });

  it("asks once", () => {
    render(<Page />);
    wait(IDLE_MS * 5);
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
  });

  it.each(stirrings)("starts the wait again when %s", (_what, stir) => {
    render(<Page />);
    wait(IDLE_MS - 1);
    stir();
    wait(IDLE_MS - 1);
    expect(setControls).not.toHaveBeenCalled();

    wait(1);
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
  });

  it("does not take the page itself taking focus for the viewer", () => {
    render(<Page start="hidden" />);
    // As when a layer leaves with nothing to hand focus back to.
    fireEvent.focusIn(document.body);
    expect(setControls).not.toHaveBeenCalled();
  });

  it("does not take a pointer that has not moved for the viewer", () => {
    render(<Page />);
    movePointer();
    wait(IDLE_MS - 1);
    // What a browser sends when the page changes under a still pointer.
    fireEvent.pointerMove(document, { screenX: x, pointerType: "mouse" });
    wait(1);
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
  });

  it("does not take the page moving under a still pointer for the viewer", () => {
    render(<Page />);
    movePointer();
    wait(IDLE_MS - 1);
    // As when the window goes full screen: the same place on the screen.
    fireEvent.pointerMove(document, {
      screenX: x,
      clientX: 200,
      pointerType: "mouse",
    });
    wait(1);
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
  });
});

describe("when the chrome is hidden", () => {
  it("comes back for a mouse whose place on the screen never changes", () => {
    render(<Page start="hidden" />);
    // Playwright's WebKit puts every move at 0,0 on the screen.
    fireEvent.pointerMove(document, { clientX: 10, pointerType: "mouse" });
    wait(IDLE_MS);
    setControls.mockClear();
    fireEvent.pointerMove(document, { clientX: 20, pointerType: "mouse" });
    expect(setControls).toHaveBeenCalledExactlyOnceWith("shown");
  });

  it.each(stirrings)("asks for it back when %s", (_what, stir) => {
    render(<Page start="hidden" />);
    wait(IDLE_MS * 2);
    expect(setControls).not.toHaveBeenCalled();

    stir();
    expect(setControls).toHaveBeenCalledExactlyOnceWith("shown");
    expect(chrome()).toHaveAttribute("data-controls", "shown");
  });

  it("hides again after the next wait", () => {
    render(<Page start="hidden" />);
    movePointer();
    wait(IDLE_MS - 1);
    expect(chrome()).toHaveAttribute("data-controls", "shown");
    wait(1);
    expect(chrome()).toHaveAttribute("data-controls", "hidden");
  });

  it("does not ask for what it already has", () => {
    render(<Page />);
    movePointer();
    pressKey("m");
    expect(setControls).not.toHaveBeenCalled();
  });
});

describe("while the viewer is using it", () => {
  it("stays while it is held, and hides after it is let go", () => {
    const { rerender } = render(<Page hold />);
    wait(IDLE_MS * 3);
    expect(setControls).not.toHaveBeenCalled();

    rerender(<Page />);
    wait(IDLE_MS - 1);
    expect(setControls).not.toHaveBeenCalled();
    wait(1);
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
  });

  it("stays while the mouse rests on a control", () => {
    render(<Page />);
    movePointer(control());
    wait(IDLE_MS * 3);
    expect(setControls).not.toHaveBeenCalled();

    movePointer(elsewhere());
    wait(IDLE_MS);
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
  });

  it("hides once the mouse has left the page from a control", () => {
    render(<Page />);
    movePointer(control());
    fireEvent.pointerLeave(document.documentElement);
    wait(IDLE_MS);
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
  });

  it("hides under a finger that touched a control: a finger does not hover", () => {
    render(<Page />);
    movePointer(control(), "touch");
    wait(IDLE_MS);
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
  });

  it("hides once the control under a still mouse has gone", () => {
    render(<Page />);
    movePointer(control());
    wait(IDLE_MS);
    // The browser reports the still pointer again, over what is there now.
    fireEvent.pointerMove(elsewhere(), { screenX: x, pointerType: "mouse" });
    wait(IDLE_MS);
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
  });

  it("does not take the pointer leaving a control for leaving the page", () => {
    render(<Page />);
    movePointer(control());
    fireEvent.pointerLeave(elsewhere());
    wait(IDLE_MS * 3);
    expect(setControls).not.toHaveBeenCalled();
  });

  it("hides with the keyboard's focus on a control, and any key brings it back", () => {
    render(<Page />);
    pressKey("Tab");
    focus(control());
    wait(IDLE_MS);
    expect(chrome()).toHaveAttribute("data-controls", "hidden");

    pressKey("Enter");
    expect(chrome()).toHaveAttribute("data-controls", "shown");
  });
});

describe("under a finger", () => {
  it("comes back on the tap, not while the finger is still down", () => {
    render(<Page start="hidden" />);
    fireEvent.pointerDown(document, { pointerType: "touch" });
    movePointer(document, "touch");
    fireEvent.pointerUp(document, { pointerType: "touch" });
    expect(setControls).not.toHaveBeenCalled();

    fireEvent.click(document);
    expect(setControls).toHaveBeenCalledExactlyOnceWith("shown");
  });

  it("keeps the wait from running out while the finger moves on a control", () => {
    render(<Page />);
    wait(IDLE_MS - 1);
    movePointer(control(), "touch");
    wait(IDLE_MS - 1);
    expect(setControls).not.toHaveBeenCalled();
  });
});

describe("a tap on the picture, where a tap hides it", () => {
  /** A press and its click, as a finger or a mouse makes them. */
  const tap = (target: Element, type = "touch") => {
    fireEvent.pointerDown(target, { pointerType: type });
    fireEvent.pointerUp(target, { pointerType: type });
    fireEvent.click(target);
  };

  it("hides it at once while it shows, and brings it back while it is hidden", () => {
    render(<Page tapHides />);
    tap(picture());
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
    expect(chrome()).toHaveAttribute("data-controls", "hidden");

    setControls.mockClear();
    tap(picture());
    expect(setControls).toHaveBeenCalledExactlyOnceWith("shown");
    expect(chrome()).toHaveAttribute("data-controls", "shown");

    tap(picture());
    expect(chrome()).toHaveAttribute("data-controls", "hidden");
  });

  it.each([
    ["a tap on a control", true, control, "touch"],
    ["a tap on the rest of the page", true, elsewhere, "touch"],
    ["a mouse's click on the picture", true, picture, "mouse"],
    [
      "a tap on the picture where a tap does not hide it, as on a desktop",
      false,
      picture,
      "touch",
    ],
  ] as const)("only keeps it up for %s", (_what, tapHides, target, type) => {
    render(<Page tapHides={tapHides} />);
    wait(IDLE_MS - 1);
    tap(target(), type);
    wait(IDLE_MS - 1);
    expect(setControls).not.toHaveBeenCalled();
  });

  it("keeps it up for a tap made while it was held", () => {
    // As when the press closes a menu, which lets go before the click
    // arrives, and the click lands on the picture.
    const { rerender } = render(<Page tapHides hold />);
    fireEvent.pointerDown(picture(), { pointerType: "touch" });
    rerender(<Page tapHides />);
    fireEvent.click(picture());
    expect(setControls).not.toHaveBeenCalled();
    expect(chrome()).toHaveAttribute("data-controls", "shown");
  });

  it("hides it for a pen's tap too", () => {
    render(<Page tapHides />);
    tap(picture(), "pen");
    expect(setControls).toHaveBeenCalledExactlyOnceWith("hidden");
  });

  it.each([
    // As when the finger drags instead of tapping.
    [
      "a press the browser cancelled",
      () => fireEvent.pointerCancel(picture(), { pointerType: "touch" }),
    ],
    ["a press that has had its click", () => fireEvent.click(elsewhere())],
  ])("does not let %s decide a later click", (_what, end) => {
    render(<Page tapHides />);
    fireEvent.pointerDown(picture(), { pointerType: "touch" });
    end();
    wait(IDLE_MS);
    setControls.mockClear();
    // A click that no press came before, as a screen reader can make.
    fireEvent.click(picture());
    expect(setControls).toHaveBeenCalledExactlyOnceWith("shown");
  });

  it("does not bring it back for a tap begun before it hid on its own", () => {
    render(<Page tapHides />);
    wait(IDLE_MS - 1);
    fireEvent.pointerDown(picture(), { pointerType: "touch" });
    wait(1);
    setControls.mockClear();
    fireEvent.click(picture());
    expect(setControls).not.toHaveBeenCalled();
    expect(chrome()).toHaveAttribute("data-controls", "hidden");
  });
});

it("stops listening and waiting when it is taken away", () => {
  const { unmount } = render(<Page />);
  unmount();
  wait(IDLE_MS * 2);
  movePointer();
  pressKey("m");
  fireEvent.pointerLeave(document.documentElement);
  wait(IDLE_MS * 2);
  expect(setControls).not.toHaveBeenCalled();
});
