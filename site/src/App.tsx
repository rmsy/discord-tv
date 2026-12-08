/* eslint-disable react-refresh/only-export-components --
   The rule that chooses the phone layouts lives in this file
   (docs/architecture.md), and the scene gallery and the tests read it. */
import { useSyncExternalStore } from "react";
import { PhonePage } from "./pages/PhonePage";
import { PlayerPage } from "./pages/PlayerPage";
import type { Layout } from "./player/PlayerScreen";

/**
 * The longest a phone's shorter side gets, in CSS pixels. The widest iPhone
 * is 440 across and the narrowest iPad is 744.
 */
export const PHONE_SHORT_SIDE = 500;

/**
 * The rule that chooses the phone layouts (D31).
 *
 * A screen gets them when it is worked by touch and its shorter side is at
 * most `PHONE_SHORT_SIDE`: upright when it is taller than it is wide, and
 * sideways otherwise. Everything else gets the desktop layout.
 *
 * Width alone would not do: an iPhone turned sideways is 844 wide, wider
 * than many desktop windows. Size alone would not do either: a friend
 * watching in a small window beside Discord is not on a phone, and going
 * full screen from there must not change the page under the picture. So a
 * window worked with a mouse is desktop however small it is, and a tablet is
 * desktop because it is big.
 */
export function chooseLayout(
  width: number,
  height: number,
  touch: boolean,
): Layout {
  if (!touch || Math.min(width, height) > PHONE_SHORT_SIDE) return "desktop";
  return width > height ? "phoneLandscape" : "phonePortrait";
}

/** A finger is the main way to point. A laptop with a touch screen is not one. */
const TOUCH = "(pointer: coarse)";

function onTouchChange(onChange: () => void) {
  const touch = window.matchMedia(TOUCH);
  touch.addEventListener("change", onChange);
  return () => touch.removeEventListener("change", onChange);
}

/** True on a touch screen: a phone or a tablet. */
export function useTouch(): boolean {
  return useSyncExternalStore(
    onTouchChange,
    () => window.matchMedia(TOUCH).matches,
  );
}

function onResize(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

/** The layout for the window as it is now. It follows turning and resizing. */
export function useLayout(touch: boolean): Layout {
  // The size the page is laid out in. Unlike `innerWidth`, it does not
  // change when the viewer pinches to zoom.
  return useSyncExternalStore(onResize, () =>
    chooseLayout(
      document.documentElement.clientWidth,
      document.documentElement.clientHeight,
      touch,
    ),
  );
}

export function App() {
  const touch = useTouch();
  const layout = useLayout(touch);
  // Turning a phone changes a prop and not the page, so the picture plays on.
  return layout === "desktop" ? (
    <PlayerPage touch={touch} />
  ) : (
    <PhonePage layout={layout} />
  );
}
