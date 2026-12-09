// How much text stands out from what is behind it, measured from pictures
// of the page rather than from its styles: a shade, a blur, an opacity or a
// picture under the text all count as the viewer sees them.
//
//     const { measured, covered } = await contrastOfText(page);
//     expect(tooFaint(measured)).toEqual([]);
import type { Page } from "@playwright/test";

/**
 * The text below 4.5:1, the least WCAG asks of text, and its contrast in
 * words. Rounded down, so one just short of 4.5 does not read as 4.5.
 */
export const tooFaint = (measured: { text: string; ratio: number }[]) =>
  measured
    .filter(({ ratio }) => ratio < 4.5)
    .map(
      ({ text, ratio }) => `"${text}" is ${Math.floor(ratio * 100) / 100}:1`,
    );

interface Piece {
  text: string;
  /** Whether it is in what was just opened, or on the page when nothing is. */
  front: boolean;
  /** How many of the elements around its own also hold measured text. */
  depth: number;
  /** Where it is drawn, in whole pixels: left, top, right, bottom. */
  boxes: [number, number, number, number][];
}

/**
 * The lowest contrast of each piece of text the viewer can see, measured
 * from pictures of the page. In the first the text is left out, which shows
 * what is behind it. In the next each element that holds text is filled with
 * its text colour, which shows that colour as it comes out through every
 * opacity and blur on the way. Each pixel under the text is then compared
 * between the two, and the worst one counts.
 *
 * An element inside another that is filled would show its colour over that
 * fill, not over what is really behind it. So there is a filled picture for
 * each depth of nesting.
 */
export async function contrastOfText(page: Page) {
  const { pieces, covered } = await page.evaluate(findText);

  const picture = async () => {
    const png = await page.screenshot({ animations: "disabled", scale: "css" });
    return png.toString("base64");
  };
  // Only the glyphs go, and only the ones being measured: icons and lines in
  // the text colour stay, and so does text showing through from underneath.
  const style = await page.addStyleTag({
    content:
      "[data-contrast-text] { -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; }",
  });
  const behind = await picture();

  const filled: string[] = [];
  const depths = 1 + Math.max(-1, ...pieces.map(({ depth }) => depth));
  for (let depth = 0; depth < depths; depth++) {
    await style.evaluate((tag, depth) => {
      // A shade an element draws behind its own text would lie over the
      // fill, so it goes too.
      tag.textContent = `[data-contrast-text="${depth}"] { background: currentColor !important; text-shadow: none !important; } [data-contrast-text="${depth}"]::before, [data-contrast-text="${depth}"]::after { visibility: hidden !important; }`;
    }, depth);
    filled.push(await picture());
  }

  const measured = await page.evaluate(comparePictures, {
    pieces,
    behind,
    filled,
  });
  return { measured, covered };
}

/**
 * Runs in the page. Lists the text that is drawn with nothing painted over
 * it, one letter at a time, and marks each element holding some with
 * `data-contrast-text`. `covered` is the text in front that has something
 * painted over it all the same.
 */
function findText() {
  // A shade takes no presses, and it still covers what is under it.
  const style = document.createElement("style");
  style.textContent = "* { pointer-events: auto !important; }";
  document.head.append(style);

  /** Whether it paints anything, itself or with a shade drawn before or after it. */
  function paints(element: Element) {
    // A shade faded right out is there, and paints nothing.
    if (!element.checkVisibility({ opacityProperty: true })) return false;
    return [null, "::before", "::after"].some((pseudo) => {
      const { backgroundColor, backgroundImage, content } = getComputedStyle(
        element,
        pseudo,
      );
      if (pseudo && content === "none") return false;
      return (
        backgroundImage !== "none" ||
        !/^transparent$|^rgba\(.*,\s*0\)$/.test(backgroundColor)
      );
    });
  }
  /** Whether an element shows at a point. It is absent where a scroller cuts it off. */
  function showsAt(element: Element, x: number, y: number) {
    const stack = document.elementsFromPoint(x, y);
    const at = stack.findIndex((hit) => element.contains(hit));
    if (at < 0) return "absent";
    return stack.slice(0, at).some(paints) ? "covered" : "shown";
  }

  const front = document.querySelector('[role="dialog"]') ?? document.body;
  const found: { piece: Piece; holder: Element }[] = [];
  const covered: string[] = [];
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const letter = document.createRange();
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const holder = node.parentElement;
    const text = node.nodeValue ?? "";
    const drawn = holder?.checkVisibility({
      visibilityProperty: true,
      opacityProperty: true,
    });
    if (!holder || !drawn || text.trim() === "") continue;

    // The filled picture fills the holder, so only pixels inside it count.
    // Its outermost pixels may be shared with what is beside it.
    const edge = holder.getBoundingClientRect();
    const boxes: Piece["boxes"] = [];
    let hidden = false;
    for (let at = 0; at < text.length; at++) {
      if (text.charAt(at).trim() === "") continue;
      letter.setStart(node, at);
      letter.setEnd(node, at + 1);
      const glyph = letter.getBoundingClientRect();
      const left = Math.ceil(Math.max(glyph.left, edge.left + 1));
      const top = Math.ceil(Math.max(glyph.top, edge.top + 1));
      const right = Math.floor(Math.min(glyph.right, edge.right - 1));
      const bottom = Math.floor(Math.min(glyph.bottom, edge.bottom - 1));
      if (right <= left || bottom <= top) continue;

      const corners = [
        showsAt(holder, left + 0.5, top + 0.5),
        showsAt(holder, right - 0.5, top + 0.5),
        showsAt(holder, left + 0.5, bottom - 0.5),
        showsAt(holder, right - 0.5, bottom - 0.5),
      ];
      if (corners.every((corner) => corner === "shown")) {
        boxes.push([left, top, right, bottom]);
      } else if (corners.includes("covered")) {
        hidden = true;
      }
    }

    const inFront = front.contains(holder);
    if (hidden && inFront) covered.push(text.trim());
    if (boxes.length > 0) {
      holder.setAttribute("data-contrast-text", "");
      const piece = { text: text.trim(), front: inFront, depth: 0, boxes };
      found.push({ piece, holder });
    }
  }
  style.remove();

  for (const { piece, holder } of found) {
    const marked = "[data-contrast-text]";
    let around = holder.parentElement?.closest(marked);
    for (; around; around = around.parentElement?.closest(marked))
      piece.depth++;
    holder.setAttribute("data-contrast-text", String(piece.depth));
  }
  return { pieces: found.map(({ piece }) => piece), covered };
}

/**
 * Runs in the page, which is where a PNG can be read without a library.
 * Gives the lowest WCAG contrast ratio found under each piece of text.
 */
async function comparePictures({
  pieces,
  behind,
  filled,
}: {
  pieces: Piece[];
  behind: string;
  filled: string[];
}) {
  async function pixels(png: string) {
    const bytes = Uint8Array.from(atob(png), (byte) => byte.charCodeAt(0));
    const image = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    if (image.width !== innerWidth || image.height !== innerHeight) {
      throw new Error("The picture is not one pixel to one CSS pixel");
    }
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser gave no canvas to read with");
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  }
  const under = await pixels(behind);
  const over = await Promise.all(filled.map(pixels));

  /** The relative luminance of the pixel that starts at an index. */
  function luminance(data: Uint8ClampedArray, index: number) {
    const linear = (offset: number) => {
      const channel = (data[index + offset] ?? 0) / 255;
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * linear(0) + 0.7152 * linear(1) + 0.0722 * linear(2);
  }

  return pieces.map(({ text, front, depth, boxes }) => {
    const colour = over[depth];
    if (!colour) throw new Error(`No filled picture for depth ${depth}`);
    let ratio = Infinity;
    for (const [left, top, right, bottom] of boxes) {
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const index = 4 * (y * innerWidth + x);
          const a = luminance(under, index);
          const b = luminance(colour, index);
          ratio = Math.min(
            ratio,
            (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
          );
        }
      }
    }
    return { text, front, ratio };
  });
}
