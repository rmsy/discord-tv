// Whether the viewer can see something: drawn, and not faded out. A control
// over the picture fades once the viewer is still, and stays in the page.
import type { Locator, Page } from "@playwright/test";

/** Runs in the page. Whether the viewer can see an element. */
export type Seen = (element: Element) => boolean;

/** Runs in the page. Whether the viewer can see the element: drawn, and not faded out. */
function isSeen(element: Element): boolean {
  return element.checkVisibility({
    opacityProperty: true,
    visibilityProperty: true,
  });
}

/** Whether the viewer can see it: drawn, and not faded out. */
export const seen = (locator: Locator) => locator.evaluate(isSeen);

/**
 * Runs `inPage` in the page and gives it `isSeen`. A function run in the
 * page goes there as its source alone, so it cannot import anything.
 */
export function evaluateWithSeen<Result>(
  page: Page,
  inPage: (seen: Seen) => Result,
): Promise<Awaited<Result>> {
  return page.evaluate(`(${inPage.toString()})(${isSeen.toString()})`);
}
