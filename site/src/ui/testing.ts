import { fireEvent } from "@testing-library/react";
import { onTestFinished } from "vitest";

/**
 * Adds a stylesheet for one test. The page's stylesheets are not loaded in
 * tests, so by default nothing fades and an element leaves at once. This
 * gives it a fade to wait for.
 */
export function addStyle(css: string) {
  const sheet = document.createElement("style");
  sheet.textContent = css;
  document.head.append(sheet);
  onTestFinished(() => sheet.remove());
}

/**
 * Ends an animation on the element. jsdom has no AnimationEvent, so React
 * listens there under the old WebKit name. Browsers send the standard one.
 */
export const endAnimation = (element: Element) =>
  fireEvent(element, new Event("webkitAnimationEnd", { bubbles: true }));
