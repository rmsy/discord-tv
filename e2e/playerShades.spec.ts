import { expect, test, type Locator, type Page } from "@playwright/test";
import { useDevServer } from "./helpers/devServer";
import { GALLERY, sceneAddress, settle } from "./helpers/scenes";

// The player's chrome is drawn over the channel drawer, so that its top bar
// stays usable there. Its two shades must not come with it: they belong
// under the drawer, or they dim its rows. Only a real browser paints, so
// this looks at the pixels.
//
// It looks at a fixture scene, which is a development page: the built site
// does not have it, and this file starts the site's dev server to reach it.

const HEIGHT = 800;

const devServer = useDevServer(GALLERY);

test("the chrome's shades do not dim the last row of the channel drawer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: HEIGHT });
  // The drawer open on a lineup long enough to run under the bottom shade.
  await page.goto(sceneAddress(devServer.origin, "fullLineupDrawer"));
  const drawer = page.getByRole("dialog", { name: "Channels" });

  // A row is named from its channel number on. Its star is "Favorite 68.8".
  const row = drawer.getByRole("button", { name: /^\d/ }).last();
  await row.scrollIntoViewIfNeeded();
  await expect(row).toHaveCSS("color", "rgb(255, 255, 255)");
  // The last row now lies in the last 120 pixels of the screen, where the
  // bottom shade is as dark as it gets.
  const box = await row.boundingBox();
  expect(box?.y).toBeGreaterThanOrEqual(HEIGHT - 120);
  // The chrome is showing, and its bottom block with it.
  await expect(page.getByRole("group", { name: "Controls" })).toBeVisible();

  await settle(page);
  // Under that shade its white text would come out at about 40.
  expect(await whitest(page, row)).toBeGreaterThan(200);
});

/**
 * How near white the whitest pixel of an element is drawn, up to 255. The
 * picture is read in the page, where a PNG can be read without a library.
 */
async function whitest(page: Page, part: Locator) {
  // With everything arrived: the drawer fades in.
  const png = await part.screenshot({ animations: "disabled" });
  return page.evaluate(async (picture) => {
    const bytes = Uint8Array.from(atob(picture), (byte) => byte.charCodeAt(0));
    const image = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser gave no canvas to read with");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);

    let most = 0;
    for (let at = 0; at < data.length; at += 4) {
      // A pixel is as white as its weakest colour.
      most = Math.max(
        most,
        Math.min(data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0),
      );
    }
    return most;
  }, png.toString("base64"));
}
