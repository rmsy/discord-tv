import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// A compact viewer count far down a list that scrolls must add nothing to
// what is around the list. Only a real browser lays that out. This draws the
// badge's own stylesheet around the markup the badge writes, which
// site/src/ui/controls.test.tsx holds the badge to.

/** The source file, where the class names are not hashed. */
const STYLESHEET = fileURLToPath(
  new URL("../site/src/ui/ViewerBadge.module.css", import.meta.url),
);

const markup = (outside: string) => `<!doctype html>
<div id="outside" style="position: ${outside}; height: 300px; overflow: hidden">
  <div id="list" style="height: 100%; overflow-y: auto">
    <div style="height: 5000px"></div>
    <span class="badge">
      <span class="compact">3 <span class="unseen">watching</span></span>
    </span>
  </div>
</div>`;

// Left to itself the hidden word is placed from the nearest positioned box,
// as the drawer's panel is, or from the page when there is none.
for (const outside of ["relative", "static"]) {
  test(`a compact count far down a list stretches nothing outside it (${outside} box around the list)`, async ({
    page,
  }) => {
    await page.setContent(markup(outside));
    await page.addStyleTag({ path: STYLESHEET });
    // The stylesheet is in use, and the word is still taken out of the flow.
    await expect(page.getByText("watching")).toHaveCSS("position", "absolute");

    /** How far a box can be scrolled. */
    const scrolls = (box: string) =>
      page.locator(box).evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(await scrolls("#list")).toBeGreaterThan(4000);
    expect(await scrolls("#outside")).toBe(0);
    expect(await scrolls("html")).toBe(0);
  });
}
