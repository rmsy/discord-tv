import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, chooseLayout, PHONE_SHORT_SIDE } from "./App";
import type { PhonePageProps } from "./pages/PhonePage";
import type { PlayerPageProps } from "./pages/PlayerPage";

// The pages are stubs until tickets 32 and 36, and the rule is all that is
// under test here.
vi.mock("./pages/PlayerPage", () => ({
  PlayerPage: ({ touch }: PlayerPageProps) => (
    <p>the desktop page, by {touch ? "touch" : "mouse"}</p>
  ),
}));
vi.mock("./pages/PhonePage", () => ({
  PhonePage: ({ layout }: PhonePageProps) => <p>the phone page, {layout}</p>,
}));

describe("the rule that chooses the phone layouts", () => {
  it.each([
    ["an iPhone held upright", 390, 844, "phonePortrait"],
    ["an iPhone turned sideways", 844, 390, "phoneLandscape"],
    ["the widest iPhone, upright", 440, 956, "phonePortrait"],
    ["the widest iPhone, sideways", 956, 440, "phoneLandscape"],
    ["the smallest iPad, upright", 744, 1133, "desktop"],
    ["the smallest iPad, sideways", 1133, 744, "desktop"],
  ] as const)("gives %s (%i by %i) %s", (_name, width, height, layout) => {
    expect(chooseLayout(width, height, true)).toBe(layout);
  });

  it.each([
    ["a desktop window", 1280, 800],
    ["a small window beside Discord", 854, 480],
    ["a window as wide as a phone turned sideways", 844, 390],
    ["a window as narrow as a phone", 390, 844],
  ] as const)(
    "gives %s (%i by %i) desktop, as it is worked with a mouse",
    (_name, width, height) => {
      expect(chooseLayout(width, height, false)).toBe("desktop");
    },
  );

  it("does not go by width alone", () => {
    // The same width on two touch screens: only the height says which is
    // the phone.
    expect(chooseLayout(844, 390, true)).toBe("phoneLandscape");
    expect(chooseLayout(844, 1100, true)).toBe("desktop");
  });

  it("counts a shorter side of exactly the limit as a phone", () => {
    expect(chooseLayout(PHONE_SHORT_SIDE, 900, true)).toBe("phonePortrait");
    expect(chooseLayout(PHONE_SHORT_SIDE + 1, 900, true)).toBe("desktop");
  });
});

describe("App", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** A window of this size, worked by touch or with a mouse. */
  function open(width: number, height: number, touch: boolean) {
    const page = document.documentElement;
    vi.spyOn(page, "clientWidth", "get").mockReturnValue(width);
    vi.spyOn(page, "clientHeight", "get").mockReturnValue(height);
    // jsdom has no `matchMedia`.
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: touch && query === "(pointer: coarse)",
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    act(() => void window.dispatchEvent(new Event("resize")));
  }

  it("mounts the desktop page in a desktop window", () => {
    open(1280, 800, false);
    render(<App />);
    expect(screen.getByText("the desktop page, by mouse")).toBeVisible();
  });

  it("mounts the phone page on a phone", () => {
    open(390, 844, true);
    render(<App />);
    expect(screen.getByText("the phone page, phonePortrait")).toBeVisible();
  });

  it("mounts the desktop page on a tablet, and says it is touched", () => {
    open(1133, 744, true);
    render(<App />);
    expect(screen.getByText("the desktop page, by touch")).toBeVisible();
  });

  it("keeps the phone page mounted when the phone is turned", () => {
    open(390, 844, true);
    render(<App />);
    const page = screen.getByText(/the phone page/);

    open(844, 390, true);
    expect(page).toHaveTextContent("the phone page, phoneLandscape");
    expect(page).toBeInTheDocument();
  });

  it("keeps the desktop page mounted when a small window goes full screen", () => {
    open(854, 480, false);
    render(<App />);
    const page = screen.getByText(/the desktop page/);

    open(1920, 1080, false);
    expect(page).toBeInTheDocument();
  });
});
