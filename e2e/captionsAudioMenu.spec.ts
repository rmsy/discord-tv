import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

// The captions and audio menu is placed a fixed distance up from the bottom
// of the screen, and the controls sit lower on a channel with no programme,
// where the chrome draws no progress row. The menu must end the same
// distance above the controls either way. Only a real browser lays it out.
//
// It looks at a fixture scene, which is a development page: the built site
// does not have it, and this file starts the site's dev server to reach it.
// No scene opens the menu on a channel with no programme, and the fixtures
// are frozen, so until one does this adds it to them as the page loads them:
// the captionsAudio scene on 55.12, the one channel with no guide data.

const SCENE = "captionsAudio";
const NO_PROGRAMME = "captionsAudioNoProgramme";
const sceneUrl = (scene: string) => `/src/dev/scene.html?scene=${scene}`;

/** Appended to the fixtures' scenes module as the dev server sends it. */
const ADD_SCENE = `
scenes.${NO_PROGRAMME} = {
  ...scenes.captionsAudio,
  channels: scenes.fullLineupDrawer.channels,
  picture: { ...scenes.captionsAudio.picture, channel: "55.12" },
};
`;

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
    fetch(origin + sceneUrl(SCENE), {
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

/** Adds the scene with no programme to the fixtures the page loads. */
async function addSceneWithoutProgramme(page: Page) {
  await page.route("**/shared/fixtures/scenes.ts*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: (await response.text()) + ADD_SCENE,
    });
  });
}

/** How far above the controls the menu ends in a scene, once it is still. */
async function menuGap(page: Page, scene: string) {
  await page.goto(origin + sceneUrl(scene));
  const menu = page.getByRole("dialog", { name: "Captions and audio" });
  const controls = page.getByRole("group", { name: "Controls" });
  await expect(menu).toBeVisible();
  await expect(controls).toBeVisible();

  await page.evaluate(async () => {
    await document.fonts.ready;
    // Everything that ends, such as the menu rising as it comes in.
    const ending = document
      .getAnimations()
      .filter(({ effect }) => effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(ending.map((animation) => animation.finished));
  });
  const [menuBox, controlsBox] = await Promise.all([
    menu.boundingBox(),
    controls.boundingBox(),
  ]);
  if (!menuBox || !controlsBox) throw new Error("Nothing was laid out");
  return controlsBox.y - (menuBox.y + menuBox.height);
}

const progressRow = (page: Page) =>
  page.getByRole("progressbar", { name: "Programme progress" });

// At 1280 by 800, and in the small window the gallery draws at 854 by 480.
for (const [width, height] of [
  [1280, 800],
  [854, 480],
] as const) {
  test(`the menu ends as far above the controls without a programme as with one (${width} by ${height})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const withProgramme = await menuGap(page, SCENE);
    await expect(progressRow(page)).toBeVisible();
    // As design/Menu-captions-audio.dc.html has it.
    expect(withProgramme).toBeCloseTo(51, 0);

    await addSceneWithoutProgramme(page);
    const withoutProgramme = await menuGap(page, NO_PROGRAMME);
    await expect(page.getByText("55.12 EMLW")).toBeVisible();
    await expect(progressRow(page)).toHaveCount(0);
    expect(withoutProgramme).toBeCloseTo(withProgramme, 0);
  });
}
