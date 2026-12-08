import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

// A prompt or a full page state draws the wordmark where the top bar has
// it, so that over the player there is one wordmark and not two. Upright on
// a phone, where no top bar lies over the picture, they still all draw it in
// one place. Only a real browser lays it out, so this compares where the
// text lands, in each frame of the scene gallery.
//
// It looks at fixture scenes, which are development pages: the built site
// does not have them, and this file starts the site's dev server to reach
// them.

const sceneUrl = (scene: string, touch = false) =>
  `/src/dev/scene.html?scene=${scene}${touch ? "&touch" : ""}`;

/** The gallery's frames, and whether each draws a top bar over the picture. */
const FRAMES = [
  { name: "desktop", width: 1280, height: 800, touch: false, topBar: true },
  { name: "small window", width: 854, height: 480, touch: false, topBar: true },
  {
    name: "phone sideways",
    width: 844,
    height: 390,
    touch: true,
    topBar: true,
  },
  {
    name: "phone upright",
    width: 390,
    height: 844,
    touch: true,
    topBar: false,
  },
];

/** Every scene that draws a wordmark of its own over, or instead of, the player. */
const SCENES = [
  "channelUnavailable",
  "noSignal",
  "tuneFailed",
  "tuning",
  "private",
  "offline",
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
    fetch(origin + sceneUrl("playing"), {
      signal: AbortSignal.timeout(5_000),
    }).then(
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

for (const frame of FRAMES) {
  const where = frame.topBar ? "on the top bar's" : "in one place";
  test(`the wordmark lands ${where} in the ${frame.name} frame`, async ({
    page,
  }) => {
    await page.setViewportSize(frame);
    const playing = await wordmarks(page, sceneUrl("playing", frame.touch));
    // Only the top bar draws one while the player plays.
    expect(playing).toHaveLength(frame.topBar ? 1 : 0);

    let at = playing[0];
    for (const scene of SCENES) {
      const drawn = await wordmarks(page, sceneUrl(scene, frame.touch));
      // Its own, and the top bar's if the scene has one under it.
      expect(drawn.length, scene).toBeGreaterThan(0);
      at ??= drawn[0];
      for (const box of drawn) {
        for (const side of ["x", "y", "width", "height"] as const) {
          expect(box[side], `${scene}, ${side}`).toBeCloseTo(at![side], 0);
        }
      }
    }
  });
}

/**
 * Opens a scene and, once it is still, gives the box of every "Discord TV"
 * on it: the box of the text itself, which is what the viewer sees line up.
 */
async function wordmarks(page: Page, url: string) {
  await page.goto(origin + url);
  // The screen is drawn.
  await page.locator("[data-layout]").waitFor();
  return page.evaluate(async () => {
    await document.fonts.ready;
    // Everything that ends, such as a prompt fading in.
    const ending = document
      .getAnimations()
      .filter(({ effect }) => effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(ending.map((animation) => animation.finished));

    const boxes = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (text.textContent?.trim() !== "Discord TV") continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const { x, y, width, height } = range.getBoundingClientRect();
      boxes.push({ x, y, width, height });
    }
    return boxes;
  });
}
