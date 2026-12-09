import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { contrastOfText, tooFaint } from "./helpers/contrast";
import { useDevServer } from "./helpers/devServer";
import { settle } from "./helpers/scenes";
import { tooSmall, touchTargets } from "./helpers/targets";

// The design primitives, checked where a real browser lays them out: axe,
// the size of what a finger is asked to hit, the font, and the contrast of
// text against the pixels actually behind it. jsdom can see none of that.
//
// They are checked on the page showing every primitive, `PrimitivesShowcase`
// in site/src/ui/. That page is for development only, so the built site does
// not have it and this file starts the site's dev server to reach it.

const SHOWCASE = "/src/ui/showcase.html";

/** What is open, and the showcase button that opens it. */
const states: { name: string; press?: string }[] = [
  { name: "nothing" },
  { name: "the drawer", press: "Channels" },
  { name: "the guide sheet", press: "Guide" },
  { name: "the popover", press: "5 watching" },
  { name: "the phone sheet", press: "Phone menu" },
  { name: "the scrim", press: "Still watching?" },
];

const devServer = useDevServer(SHOWCASE);

/** Opens the showcase in a state and waits until it has stopped moving. */
async function show(page: Page, press?: string) {
  await page.goto(devServer.origin + SHOWCASE);
  if (press) {
    await page.getByRole("button", { name: press, exact: true }).click();
    // A closed overlay is not in the page, so this is the one just opened.
    await expect(page.getByRole("dialog")).toBeVisible();
  } else {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }

  await settle(page);
}

for (const { name, press } of states) {
  test.describe(`with ${name} open`, () => {
    test.beforeEach(({ page }) => show(page, press));

    test("passes axe", async ({ page }) => {
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(
        violations.map((violation) => ({
          rule: violation.id,
          nodes: violation.nodes.map((node) => node.html),
        })),
      ).toEqual([]);
    });

    test("has nothing to press under 44 by 44 pixels", async ({ page }) => {
      const targets = await page.evaluate(touchTargets);
      expect(targets.length).toBeGreaterThan(10);
      expect(tooSmall(targets)).toEqual([]);
    });

    test("holds 4.5:1 between text and the pixels behind it", async ({
      page,
    }) => {
      const { measured, covered } = await contrastOfText(page);
      // What was just opened is in front, so all of it has to be measured.
      expect(covered).toEqual([]);
      expect(measured.some(({ front }) => front)).toBe(true);
      expect(tooFaint(measured)).toEqual([]);
    });
  });
}

test("asks no other origin for anything, and loads Hanken Grotesk", async ({
  page,
}) => {
  const asked: string[] = [];
  page.context().on("request", (request) => asked.push(request.url()));
  // The dev server's own socket for reloading the page is one of these.
  page.on("websocket", (socket) => asked.push(socket.url()));
  for (const { press } of states) await show(page, press);

  expect(asked).not.toEqual([]);
  const { host } = new URL(devServer.origin);
  expect(asked.filter((address) => new URL(address).host !== host)).toEqual([]);

  const loaded = await page.evaluate(() => {
    const families: string[] = [];
    document.fonts.forEach((face) => {
      if (face.status === "loaded") families.push(face.family);
    });
    return families;
  });
  // Some browsers keep the quotes around a family's name.
  expect(loaded.map((family) => family.replace(/["']/g, ""))).toContain(
    "Hanken Grotesk Variable",
  );
});

// The phone's modal sheet dims the page above it, and a press on the dim
// closes the sheet without pressing what is under it. jsdom does no
// hit-testing, so only a real browser can tell the dim takes the press.
test.describe("the phone sheet's dimmed page, on a touch screen", () => {
  // An upright phone, as in phone.spec.ts.
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });

  interface Point {
    x: number;
    y: number;
  }

  /**
   * Opens the phone sheet, presses the dim over a control in the top bar,
   * and checks the sheet closed and the control heard nothing.
   */
  async function pressAboveSheet(
    page: Page,
    press: (at: Point) => Promise<void>,
  ) {
    await show(page, "Phone menu");
    const sheet = page.getByRole("dialog", { name: "Captions" });
    const under = page.getByRole("button", { name: "5 watching", exact: true });
    const [box, sheetBox] = await Promise.all([
      under.boundingBox(),
      sheet.boundingBox(),
    ]);
    if (!box || !sheetBox)
      throw new Error("The control or sheet is not laid out");
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    expect(at.y).toBeLessThan(sheetBox.y);

    // What the control itself hears, and every click on the page: the window
    // hears a click first, even one the sheet keeps from the page.
    await under.evaluate((control) => {
      for (const type of ["pointerdown", "click"]) {
        control.addEventListener(type, () =>
          control.setAttribute("data-heard", type),
        );
      }
      window.addEventListener(
        "click",
        () => document.body.setAttribute("data-clicked", ""),
        true,
      );
    });

    await press(at);
    // The click has come, and with it anything the control would do.
    await expect(page.locator("body")).toHaveAttribute("data-clicked");
    // Neither the sheet nor the popover the control opens.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(under).not.toHaveAttribute("data-heard");
  }

  test("a tap above the sheet closes it and presses nothing under it", ({
    page,
  }) => pressAboveSheet(page, ({ x, y }) => page.touchscreen.tap(x, y)));

  test("a touch held until the sheet has gone does the same", async ({
    page,
    browserName,
  }) => {
    // Playwright can hold a touch down only through Chromium's own protocol.
    test.skip(browserName !== "chromium", "Only Chromium can hold a touch");
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchEnd", touchPoints: Point[]) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints });

    await pressAboveSheet(page, async (at) => {
      await touch("touchStart", [at]);
      // So it lifts where nothing covers the page, but no later: a long
      // press ends in no click.
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await touch("touchEnd", []);
    });
  });
});
