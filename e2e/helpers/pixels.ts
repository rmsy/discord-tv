// What a real browser painted, read from a picture of it.
import type { Locator, Page } from "@playwright/test";

/**
 * How near white the whitest pixel of an element is drawn, up to 255. The
 * picture is read in the page, where a PNG can be read without a library.
 */
export async function whitest(page: Page, part: Locator): Promise<number> {
  // With everything arrived: a drawer fades in.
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
