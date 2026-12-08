import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The design primitives, checked where a real browser lays them out: axe,
// the size of what a finger is asked to hit, the font, and the contrast of
// text against the pixels actually behind it. jsdom can see none of that.
//
// They are checked on the page showing every primitive, `Showcase` in
// site/src/ui/. That page is for development only, so the built site does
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

let server: ChildProcess | undefined;
/** Settles when the dev server has stopped, or could not be started. */
let stopped: Promise<void> | undefined;
let origin: string;

test.beforeAll(async () => {
  test.setTimeout(90_000);

  const port = await freePort();
  origin = `http://localhost:${port}`;
  // Vite itself, not `pnpm dev`: pnpm does not pass the signal that stops it.
  server = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "--port", String(port), "--strictPort"],
    {
      cwd: fileURLToPath(new URL("../site/", import.meta.url)),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let said = "";
  for (const stream of [server.stdout, server.stderr]) {
    stream?.on("data", (chunk) => (said += String(chunk)));
  }
  let running = true;
  stopped = once(server, "exit")
    .catch((error) => void (said += String(error)))
    .then(() => void (running = false));

  const deadline = Date.now() + 60_000;
  const answers = () =>
    fetch(origin + SHOWCASE, { signal: AbortSignal.timeout(5_000) }).then(
      (answer) => answer.ok,
      () => false,
    );
  while (!(await answers())) {
    if (!running || Date.now() > deadline) {
      throw new Error(`The dev server did not answer:\n${said}`);
    }
    await setTimeout(250);
  }
});

test.afterAll(async () => {
  server?.kill();
  await stopped;
});

/** A port nothing is listening on. */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "localhost");
  await once(probe, "listening");
  const address = probe.address();
  probe.close();
  await once(probe, "close");
  if (address === null || typeof address === "string") {
    throw new Error("Could not find a free port for the dev server");
  }
  return address.port;
}

/** Opens the showcase in a state and waits until it has stopped moving. */
async function show(page: Page, press?: string) {
  await page.goto(origin + SHOWCASE);
  if (press) {
    await page.getByRole("button", { name: press, exact: true }).click();
    // A closed overlay is not in the page, so this is the one just opened.
    await expect(page.getByRole("dialog")).toBeVisible();
  } else {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }

  await page.evaluate(async () => {
    await document.fonts.ready;
    // Everything that ends: an overlay arriving, a hover fading in. The
    // waiting bar sweeps for ever.
    const ending = document
      .getAnimations()
      .filter(({ effect }) => effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(ending.map((animation) => animation.finished));
  });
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

    test("has no button, link or tab under 44 by 44 pixels", async ({
      page,
    }) => {
      const targets = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            'button, a[href], [role="button"], [role="link"], [role="tab"]',
          ),
        )
          // One that is drawn at no size at all is too small, not hidden.
          .filter((target) =>
            target.checkVisibility({ visibilityProperty: true }),
          )
          .map((target) => {
            const { width, height } = target.getBoundingClientRect();
            return {
              target: target.getAttribute("aria-label") ?? target.textContent,
              width,
              height,
            };
          }),
      );
      expect(targets.length).toBeGreaterThan(10);
      expect(
        targets.filter(({ width, height }) => width < 44 || height < 44),
      ).toEqual([]);
    });

    test("holds 4.5:1 between text and the pixels behind it", async ({
      page,
    }) => {
      const { measured, covered } = await contrastOfText(page);
      // What was just opened is in front, so all of it has to be measured.
      expect(covered).toEqual([]);
      expect(measured.some(({ front }) => front)).toBe(true);
      expect(
        measured
          .filter(({ ratio }) => ratio < 4.5)
          // Rounded down, so one just short of 4.5 does not read as 4.5.
          .map(({ text, ratio }) => ({
            text,
            ratio: Math.floor(ratio * 100) / 100,
          })),
      ).toEqual([]);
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
  const { host } = new URL(origin);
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
async function contrastOfText(page: Page) {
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
      tag.textContent = `[data-contrast-text="${depth}"] { background: currentColor !important; }`;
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

  function paints(element: Element) {
    const { backgroundColor, backgroundImage } = getComputedStyle(element);
    return (
      backgroundImage !== "none" ||
      !/^transparent$|^rgba\(.*,\s*0\)$/.test(backgroundColor)
    );
  }
  /** Whether an element shows at a point. It is absent where a scroller cuts it off. */
  function seen(element: Element, x: number, y: number) {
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
        seen(holder, left + 0.5, top + 0.5),
        seen(holder, right - 0.5, top + 0.5),
        seen(holder, left + 0.5, bottom - 0.5),
        seen(holder, right - 0.5, bottom - 0.5),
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
