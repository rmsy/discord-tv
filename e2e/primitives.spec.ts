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
