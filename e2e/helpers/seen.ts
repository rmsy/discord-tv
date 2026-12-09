// Whether the viewer can see something: drawn, and not faded out. A control
// over the picture fades once the viewer is still, and stays in the page.
//
// And the other checks that functions run in the page share. Such a function
// goes to the page as its source alone and cannot import, so `withChecks`
// writes the checks' source into it:
//
//     const names = await page.evaluate(
//       withChecks(({ seen, named }) =>
//         [...document.querySelectorAll("button")].filter(seen).map(named),
//       ),
//     );
import type { Locator } from "@playwright/test";

/** A part of the window, in pixels from its top left corner. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Runs in the page. Whether the viewer can see an element: drawn, and not faded out. */
function isSeen(element: Element): boolean {
  return element.checkVisibility({
    opacityProperty: true,
    visibilityProperty: true,
  });
}

/**
 * Runs in the page. Whether something filling the window and taking
 * presses, as a prompt or the tuning screen does, lies over the middle of
 * `box`, a part of the element, and hides the element on purpose.
 */
function isCovered(element: Element, box: Box): boolean {
  const x = (box.left + box.right) / 2;
  const y = (box.top + box.bottom) / 2;
  for (
    let at = document.elementFromPoint(x, y);
    at && at !== document.body;
    at = at.parentElement
  ) {
    const { left, top, right, bottom } = at.getBoundingClientRect();
    const fills =
      left <= 0 && top <= 0 && right >= innerWidth && bottom >= innerHeight;
    if (fills && getComputedStyle(at).pointerEvents !== "none") {
      return !at.contains(element);
    }
  }
  return false;
}

/** Runs in the page. An element's name in a problem: its label or its words, cut short. */
function nameOf(element: Element): string {
  return (element.getAttribute("aria-label") ?? element.textContent ?? "")
    .trim()
    .slice(0, 30);
}

const checks = { seen: isSeen, covered: isCovered, named: nameOf };

/** What `withChecks` gives a function run in the page. */
export type Checks = typeof checks;

/** The checks as source, an object literal the page can read. */
const checksSource = `{ ${Object.entries(checks)
  .map(([name, check]) => `${name}: ${check.toString()}`)
  .join(", ")} }`;

/** Whether the viewer can see it: drawn, and not faded out. */
export const seen = (locator: Locator) => locator.evaluate(isSeen);

/**
 * `inPage` with the checks written into it, for `page.evaluate`, which
 * sends a function to the page as its source alone. So `inPage` can use
 * nothing from outside itself but the checks and what the page has.
 */
export function withChecks<Result>(
  inPage: (checks: Checks) => Result,
): () => Result {
  // Built from source on purpose: that source is all the page will get.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function(
    `return (${inPage.toString()})(${checksSource});`,
  ) as () => Result;
}
