import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { frames } from "../site/src/dev/frames";

// A window on a computer keeps the desktop layout however small it is (D31),
// so every scene must still fit one. Only a real browser lays a page out, so
// this draws every fixture scene in the two small windows the gallery shows
// and checks that nothing is cut off or lies over something else, that the
// page does not scroll sideways, and that every control can be pressed.
//
// The scenes are development pages: the built site does not have them, and
// this file starts the site's dev server to reach them.

const GALLERY = "/src/dev/gallery.html";

/** The gallery's desktop windows smaller than the artboards. */
const windows = frames.filter(
  ({ touch, width, height }) => !touch && (width < 1280 || height < 800),
);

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
    fetch(origin + GALLERY, { signal: AbortSignal.timeout(5_000) }).then(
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

/** The address of every scene, as the gallery lists them. */
async function sceneAddresses(page: Page): Promise<string[]> {
  await page.goto(origin + GALLERY);
  const links = page
    .getByRole("navigation", { name: "Scenes" })
    .getByRole("link");
  const queries = await links.evaluateAll((all) =>
    all.map((link) => (link as HTMLAnchorElement).search),
  );
  expect(queries.length).toBeGreaterThan(25);
  return queries.map((query) => `/src/dev/scene.html${query}`);
}

// The overlays arrive at once, as they do for anyone who asks for less motion.
test.use({ reducedMotion: "reduce" });

for (const { name, width, height } of windows) {
  test(`every scene fits the ${name.toLowerCase()}, ${width} by ${height}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    const problems: string[] = [];

    for (const address of await sceneAddresses(page)) {
      const found = await check(page, origin + address);
      problems.push(...found.map((problem) => `${address}: ${problem}`));
    }

    expect(problems).toEqual([]);
  });
}

/**
 * Draws a scene and says what is wrong with it. The dev server reloads the
 * page if it finds a dependency it has not bundled yet, which ends the
 * check part way, so then it is tried again.
 */
async function check(page: Page, address: string): Promise<string[]> {
  for (let tries = 1; ; tries++) {
    try {
      await page.goto(address);
      await settle(page);
      return await page.evaluate(unreachable);
    } catch (error) {
      const reloaded = String(error).includes("context was destroyed");
      if (!reloaded || tries === 2) throw error;
    }
  }
}

/**
 * Waits for the fonts and for whatever still moves. Motion is reduced, so
 * this is only a guard; the tuning sweep never ends and is not waited for.
 */
async function settle(page: Page) {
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

/**
 * Runs in the page. What is wrong with the scene as drawn:
 *
 * - the page scrolls sideways;
 * - a control cannot be pressed anywhere, once it is scrolled into view in
 *   whatever list or grid holds it;
 * - a control is cut off by the edge of the window, or touches it;
 * - two pieces of text lie over each other.
 *
 * Something that covers the whole window and takes presses, as a prompt or
 * the tuning screen does, hides what is under it on purpose, so what lies
 * under it is not looked at. Anything less lying over a part of the screen
 * is two parts that do not fit together.
 */
function unreachable(): string[] {
  const problems: string[] = [];
  const page = document.scrollingElement ?? document.documentElement;
  if (page.scrollWidth > page.clientWidth) {
    problems.push(
      `the page scrolls sideways, ${page.scrollWidth} wide in ${page.clientWidth}`,
    );
  }

  type Box = { left: number; top: number; right: number; bottom: number };
  const intersect = (a: Box, b: Box): Box => ({
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  });

  const overlap = (a: Box, b: Box) => {
    const both = intersect(a, b);
    return both.right - both.left > 2 && both.bottom - both.top > 2;
  };

  /** What of a box is seen: inside the window and every box that clips it. */
  const seen = (element: Element, box: Box): Box | null => {
    let shows = intersect(box, {
      left: 0,
      top: 0,
      right: innerWidth,
      bottom: innerHeight,
    });
    for (let at = element.parentElement; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.overflowX !== "visible" || style.overflowY !== "visible") {
        shows = intersect(shows, at.getBoundingClientRect());
      }
    }
    return shows.right - shows.left > 1 && shows.bottom - shows.top > 1
      ? shows
      : null;
  };

  const shown = (element: Element) =>
    !element.closest("[inert]") &&
    element.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    });

  /** Whether what is at this point of the window hides `element` on purpose. */
  const coveredAt = (element: Element, x: number, y: number) => {
    for (
      let at = document.elementFromPoint(x, y);
      at && at !== document.body;
      at = at.parentElement
    ) {
      const box = at.getBoundingClientRect();
      if (
        box.left <= 0 &&
        box.top <= 0 &&
        box.right >= innerWidth &&
        box.bottom >= innerHeight &&
        getComputedStyle(at).pointerEvents !== "none"
      ) {
        return !at.contains(element);
      }
    }
    return false;
  };
  const middle = (box: Box) =>
    [(box.left + box.right) / 2, (box.top + box.bottom) / 2] as const;
  const named = (element: Element) =>
    (element.getAttribute("aria-label") ?? element.textContent ?? "")
      .trim()
      .slice(0, 30);

  // Each line of text, as far as it is seen. This comes before the
  // controls are scrolled into view, which slides some under others.
  const lines: { element: Element; text: string; box: Box }[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.parentElement;
    const text = node.textContent?.trim();
    if (!element || !text || !shown(element)) continue;
    // Text for screen readers only is drawn in a box a pixel wide.
    const own = element.getBoundingClientRect();
    if (own.width <= 1 || own.height <= 1) continue;

    const range = document.createRange();
    range.selectNodeContents(node);
    for (const line of range.getClientRects()) {
      // A line box can be taller than the glyphs its element makes room for.
      const box = seen(element, intersect(line, own));
      if (box && !coveredAt(element, ...middle(box))) {
        lines.push({ element, text: text.slice(0, 30), box });
      }
    }
  }
  for (const [at, a] of lines.entries()) {
    for (const b of lines.slice(at + 1)) {
      if (a.element !== b.element && overlap(a.box, b.box)) {
        problems.push(`"${a.text}" and "${b.text}" lie over each other`);
      }
    }
  }

  const controls = document.querySelectorAll(
    'button, a[href], input, select, textarea, [role="tab"], [role="slider"]',
  );
  for (const control of controls) {
    if (!shown(control)) continue;
    control.scrollIntoView({ block: "nearest", inline: "nearest" });
    const box = seen(control, control.getBoundingClientRect());
    if (box === null) {
      problems.push(`"${named(control)}" is out of the window`);
      continue;
    }
    if (coveredAt(control, ...middle(box))) continue;

    // A programme can be wider than the timeline showing it, and slide under
    // the channel names, so a few points across the control are tried.
    const points = [0.5, 0.1, 0.9].flatMap((across) =>
      [0.5, 0.2, 0.8].map(
        (down) =>
          [
            box.left + (box.right - box.left) * across,
            box.top + (box.bottom - box.top) * down,
          ] as const,
      ),
    );
    const pressed = points.some(([x, y]) =>
      control.contains(document.elementFromPoint(x, y)),
    );
    if (!pressed) {
      const top = document.elementFromPoint(...middle(box));
      problems.push(
        `"${named(control)}" cannot be pressed: ${top?.tagName.toLowerCase() ?? "nothing"} lies over it`,
      );
    }
    if (box.left < 8 || box.right > innerWidth - 8) {
      problems.push(`"${named(control)}" runs to the edge of the window`);
    }
  }

  return [...new Set(problems)];
}
