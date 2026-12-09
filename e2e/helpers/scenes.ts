// The fixture scenes the gallery lists: every screen, menu, prompt and state
// of the player, drawn from fixtures on a development page. The built site
// does not have them, so a spec that uses these starts the site's dev server.
//
//     const devServer = useDevServer(GALLERY);
//
//     test("every scene", async ({ page }) => {
//       for (const address of await sceneAddresses(page, devServer.origin)) {
//         await showScene(page, address);
//       }
//     });
import { expect, type Page } from "@playwright/test";

/** The gallery, which lists every scene. */
export const GALLERY = "/src/dev/gallery.html";

/** The page that draws one scene, named in its query. */
const SCENE = "/src/dev/scene.html";

/**
 * The address of every scene, as the gallery lists them. With `touch`, each
 * is drawn as on a phone, worked by touch.
 */
export async function sceneAddresses(
  page: Page,
  origin: string,
  { touch = false } = {},
): Promise<string[]> {
  await page.goto(origin + GALLERY);
  const links = page
    .getByRole("navigation", { name: "Scenes" })
    .getByRole("link");
  const queries = await links.evaluateAll((all) =>
    all.map((link) => (link as HTMLAnchorElement).search),
  );
  expect(queries.length).toBeGreaterThan(25);
  return queries.map(
    (query) => `${origin}${SCENE}${query}${touch ? "&touch" : ""}`,
  );
}

/** The address of one scene, by its name, drawn as on a phone with `touch`. */
export const sceneAddress = (
  origin: string,
  scene: string,
  { touch = false } = {},
) =>
  `${origin}${SCENE}?scene=${encodeURIComponent(scene)}${touch ? "&touch" : ""}`;

/** The scene's name, from its address. */
export const sceneOf = (address: string) =>
  new URL(address).searchParams.get("scene") ?? address;

/**
 * Draws a scene, waits until it is still, and gives what `look` finds in it.
 * The dev server reloads the page if it finds a dependency it has not
 * bundled yet, which ends the wait or the look part way, so then it is all
 * tried again.
 */
export async function showScene(page: Page, address: string): Promise<void>;
export async function showScene<Found>(
  page: Page,
  address: string,
  look: () => Promise<Found>,
): Promise<Found>;
export async function showScene<Found>(
  page: Page,
  address: string,
  look?: () => Promise<Found>,
) {
  for (let tries = 1; ; tries++) {
    try {
      await page.goto(address);
      await settle(page);
      return await look?.();
    } catch (error) {
      const reloaded = String(error).includes("context was destroyed");
      if (!reloaded || tries === 2) throw error;
    }
  }
}

/**
 * Waits for the fonts and for everything that is moving and will end: an
 * overlay arriving, a hover fading in. The tuning sweep never ends and is
 * not waited for.
 */
export async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === "running" &&
            animation.effect?.getComputedTiming().endTime !== Infinity,
        )
        .map((animation) => animation.finished),
    );
  });
}
