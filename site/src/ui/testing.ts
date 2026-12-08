import { fireEvent } from "@testing-library/react";
import { onTestFinished, vi } from "vitest";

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

/**
 * Watches the keys that reach the page: a `keydown` spy on the document,
 * removed when the test finishes.
 */
export function pageKeys() {
  const onKey = vi.fn();
  document.addEventListener("keydown", onKey);
  onTestFinished(() => document.removeEventListener("keydown", onKey));
  return onKey;
}
