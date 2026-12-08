import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
  type TestInfo,
} from "@playwright/test";

// The video engine (site/src/video/) playing the home server's own stream in
// a real browser: the fake device's MPEG-2 sample, which carries captions and
// two audio tracks, transcoded by the real server with x264.
//
// It drives the engine's development page, which the built site does not
// have, so this file starts the site's dev server as well as the fake device
// and the home server. All three are processes of their own.

// One that needs encoding, so a passcode written into an address by hand
// would not get through.
const PASSCODE = "e2e pass/&word";

// What the engine's development page leaves on `window`: as much of
// site/src/video/ as this file reads, which it cannot import.
declare global {
  interface Window {
    videoEngine: {
      video: HTMLVideoElement;
      state: {
        get(): {
          playback: string;
          muted: boolean;
          captionTrack: string | null;
          fullScreen: boolean;
          pictureInPicture: boolean;
          stream: {
            tracks: {
              captions: { id: string; label: string }[];
              audio: { id: string; label: string; language: string | null }[];
            };
            audioTrack: string;
          } | null;
        };
      };
      delayMs(): number | null;
      destroy(): void;
    };
    videoErrors: { kind: string }[];
  }
}

// ---------------------------------------------------------------------------
// The three processes
// ---------------------------------------------------------------------------

interface Running {
  child: ChildProcess;
  /** Everything it has written so far. */
  said: () => string;
  running: () => boolean;
  /** Settles when it has stopped, or could not be started. */
  stopped: Promise<void>;
}

/** Runs a script with this Node, in a folder of the repo. */
function run(
  folder: string,
  args: string[],
  env: Record<string, string> = {},
): Running {
  const child = spawn(process.execPath, args, {
    cwd: fileURLToPath(new URL(`../${folder}/`, import.meta.url)),
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk) => (said += String(chunk)));
  }
  let running = true;
  const stopped = once(child, "exit")
    .catch((error) => void (said += String(error)))
    .then(() => void (running = false));
  return { child, said: () => said, running: () => running, stopped };
}

/** Waits until `ready` gives something, for as long as the process runs. */
async function until<T>(
  what: string,
  process: Running,
  ready: () => T | undefined | Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + 90_000;
  for (;;) {
    const value = await ready();
    if (value !== undefined) return value;
    if (!process.running() || Date.now() > deadline) {
      throw new Error(`${what} did not start:\n${process.said().slice(-2000)}`);
    }
    await setTimeout(250);
  }
}

const answers = (url: string) =>
  fetch(url, { signal: AbortSignal.timeout(5_000) }).then(
    (answer) => (answer.ok ? answer : undefined),
    () => undefined,
  );

/** A port nothing is listening on. */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "localhost");
  await once(probe, "listening");
  const address = probe.address();
  probe.close();
  await once(probe, "close");
  if (address === null || typeof address === "string") {
    throw new Error("Could not find a free port");
  }
  return address.port;
}

const processes: Running[] = [];
let folder: string | undefined;
/** The site's dev server. */
let site: string;
let homeServer: string;
/** A channel that plays the sample with captions and two audio tracks. */
let channel: string;

test.beforeAll(async () => {
  test.setTimeout(240_000);
  folder = await mkdtemp(join(tmpdir(), "discord-tv-e2e-"));

  const [sitePort, serverPort] = [await freePort(), await freePort()];
  site = `http://localhost:${sitePort}`;
  homeServer = `http://127.0.0.1:${serverPort}`;

  // Vite itself, not `pnpm dev`: pnpm does not pass the signal that stops it.
  // It gets ready while the other two start.
  const vite = run("site", [
    "node_modules/vite/bin/vite.js",
    ...["--port", String(sitePort), "--strictPort"],
  ]);
  // The fake device prints its addresses once it is ready. Its first start
  // on a machine makes the sample streams.
  const fake = run("server", ["--import", "tsx", "testing/main.ts"]);
  processes.push(vite, fake);
  const device = await until("The fake device", fake, () => {
    // A warning may come before it, so not simply the first line.
    const line = fake
      .said()
      .split("\n")
      .find((line) => line.startsWith('{"') && line.endsWith("}"));
    return line === undefined
      ? undefined
      : (JSON.parse(line) as {
          url: string;
          streamUrl: string;
          guideUrl: string;
        });
  });

  const server = run("server", ["--import", "tsx", "index.ts"], {
    PASSCODE,
    DEVICE_URL: device.url,
    DEVICE_STREAM_URL: device.streamUrl,
    GUIDE_URL: device.guideUrl,
    SITE_ORIGIN: site,
    ENCODER: "x264",
    HLS_DIR: join(folder, "hls"),
    GUIDE_CACHE_DIR: join(folder, "guide"),
    HOST: "127.0.0.1",
    PORT: String(serverPort),
  });
  processes.push(server);
  await until("The home server", server, () =>
    server.said().includes('"event":"listening"') ? true : undefined,
  );

  // The MPEG-2 sample is the one with captions and a second audio track,
  // and the device's lineup says which channels are MPEG-2.
  const lineup = (await (await fetch(`${device.url}/lineup.json`)).json()) as {
    GuideNumber: string;
    VideoCodec?: string;
    DRM?: number;
  }[];
  const found = lineup.find(
    (entry) => entry.VideoCodec === "MPEG2" && !entry.DRM,
  );
  if (!found) throw new Error("The fake device has no MPEG-2 channel to watch");
  channel = found.GuideNumber;

  await until("The dev server", vite, () => answers(`${site}${PLAYER}`));
});

test.afterAll(async () => {
  for (const { child } of processes) child.kill();
  await Promise.all(processes.map(({ stopped }) => stopped));
  processes.length = 0;
  if (folder) await rm(folder, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

const PLAYER = "/src/video/dev/player";

interface Watching {
  /** Every request for a playlist or a segment so far. */
  hls: URL[];
  sessionId: string;
  targetDelayMs: number;
}

/** Opens the engine's page on the channel and waits for the picture to move. */
async function watch(page: Page): Promise<Watching> {
  const hls: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === homeServer && url.pathname.startsWith("/hls/")) {
      hls.push(url);
    }
  });
  const answered = page.waitForResponse(
    (response) => response.url() === `${homeServer}/watch`,
    { timeout: 60_000 },
  );
  // The passcode as a link carries it (site/src/api/passcode.ts).
  await page.goto(
    `${site}${PLAYER}?server=${homeServer}&channel=${channel}` +
      `&passcode=${encodeURIComponent(PASSCODE)}`,
  );
  const { sessionId, targetDelayMs } = (await (await answered).json()) as {
    sessionId: string;
    targetDelayMs: number;
  };

  await expect
    .poll(() => state(page).then(({ playback }) => playback), {
      timeout: 30_000,
    })
    .toBe("playing");
  sessions.push(sessionId);
  return { hls, sessionId, targetDelayMs };
}

/** Every viewer the running test has put on the channel. */
const sessions: string[] = [];

const leave = (request: APIRequestContext, sessionId: string) =>
  request.post(`${homeServer}/watch/leave`, {
    headers: { Authorization: `Bearer ${encodeURIComponent(PASSCODE)}` },
    data: { sessionId },
  });

// A page that is closed may not get its goodbye out, and a viewer left behind
// would keep the channel on into the next test.
test.afterEach(async ({ request }) => {
  for (const sessionId of sessions.splice(0)) await leave(request, sessionId);
});

const state = (page: Page) =>
  page.evaluate(() => window.videoEngine.state.get());

const position = (page: Page) =>
  page.evaluate(() => window.videoEngine.video.currentTime);

/** The picture moves on by about as much as the clock does. */
async function expectPictureMoving(page: Page) {
  const before = await position(page);
  await page.waitForTimeout(2000);
  expect((await position(page)) - before).toBeGreaterThan(1.5);
}

const errors = (page: Page) => page.evaluate(() => window.videoErrors);

/** Long enough without a request to say there will be none: a segment and a half. */
const STILL_MS = 3000;

const captionRow = (page: Page) => page.getByText(/^TEST CAPTION \d\d$/);

// ---------------------------------------------------------------------------
// A WebKit page that freezes
// ---------------------------------------------------------------------------

// Now and then Playwright's WebKit for Linux stops running a page as its
// video starts: the page answers nothing, not even an evaluate, and the test
// times out (#208). Safari plays through another media backend. A test whose
// WebKit page froze is tried once more, from a new worker and page; a test
// that failed for any other reason fails again at once, so nothing else is
// retried.
test.describe.configure({ retries: 1 });

/**
 * Whether a page still runs script, given a few seconds to say so. A page that
 * crashed or closed answers at once with an error, so it counts as answering:
 * only a page that hangs is taken for the freeze.
 */
const responds = (page: Page) =>
  Promise.race([
    page.evaluate(() => true).catch(() => true),
    setTimeout(5_000, false, { ref: false }),
  ]);

/**
 * Left by a try whose page froze, for the retry to find. It lives in the
 * project's output folder, which Playwright empties at the start of each run.
 */
const frozenMark = ({ project, testId }: TestInfo) =>
  join(project.outputDir, `froze-${testId}`);

test.beforeEach(async () => {
  const testInfo = test.info();
  if (testInfo.retry === 0) return;
  const froze = await rm(frozenMark(testInfo)).then(
    () => true,
    () => false,
  );
  if (!froze) {
    throw new Error(
      "Not retried: the first try failed, and not because WebKit froze.",
    );
  }
});

test.afterEach(async ({ context, browserName }, testInfo) => {
  if (
    browserName !== "webkit" ||
    testInfo.retry > 0 ||
    testInfo.status === testInfo.expectedStatus
  ) {
    return;
  }
  for (const page of context.pages()) {
    if (await responds(page)) continue;
    console.log(
      `WebKit stopped running the page in "${testInfo.title}". Trying it once more (#208).`,
    );
    await mkdir(testInfo.project.outputDir, { recursive: true });
    await writeFile(frozenMark(testInfo), "");
    return;
  }
});

// ---------------------------------------------------------------------------

test.beforeEach(() => {
  // Tuning takes a few seconds, and each test watches for a while after.
  test.setTimeout(120_000);
});

test("plays the home server's stream muted, with the passcode on every request", async ({
  page,
}) => {
  const { hls } = await watch(page);

  const video = await page.evaluate(() => {
    const { video } = window.videoEngine;
    return {
      muted: video.muted,
      width: video.videoWidth,
      inPage: video.isConnected,
    };
  });
  expect(video.muted).toBe(true);
  expect(video.inPage).toBe(true);
  expect(video.width).toBeGreaterThan(0);
  await expectPictureMoving(page);

  // Playlists and segments both, and each with the passcode once, written
  // the way the contract writes it.
  expect(hls.some((url) => url.pathname.endsWith(".m3u8"))).toBe(true);
  expect(hls.some((url) => url.pathname.endsWith(".ts"))).toBe(true);
  for (const url of hls) {
    expect(url.search).toBe(`?passcode=${encodeURIComponent(PASSCODE)}`);
  }

  // The viewer's click unmutes, and the picture carries on.
  await page.getByRole("button", { name: "Unmute" }).click();
  await expect(
    page.getByRole("button", { name: "Mute", exact: true }),
  ).toBeVisible();
  expect((await state(page)).muted).toBe(false);
  await expectPictureMoving(page);
  expect(await errors(page)).toEqual([]);
});

test("draws captions as centred rows on a 75% black box, and turns them off", async ({
  page,
}) => {
  await watch(page);
  // Off until chosen, and the track is listed once its first words arrive.
  await expect(captionRow(page)).toHaveCount(0);
  const cc1 = page.getByRole("button", { name: "CC1" });
  await expect(cc1).toBeVisible({ timeout: 15_000 });

  await cc1.click();
  await expect(captionRow(page).first()).toBeVisible({ timeout: 15_000 });
  const box = captionRow(page).first().locator("xpath=..");
  await expect(box).toHaveCSS("background-color", "rgba(0, 0, 0, 0.75)");
  await expect(box).toHaveCSS("text-align", "center");
  // As design/Player-idle.dc.html has it: 26px type in a window 1280 wide.
  await expect(box).toHaveCSS("font-size", "26px");

  // Centred over the picture, 7% up from its bottom edge.
  const viewport = page.viewportSize();
  const placed = await box.boundingBox();
  if (!viewport || !placed) throw new Error("Nothing was laid out");
  expect(placed.x + placed.width / 2).toBeCloseTo(viewport.width / 2, 0);
  expect(viewport.height - (placed.y + placed.height)).toBeCloseTo(
    viewport.height * 0.07,
    0,
  );

  // The browser is not drawing them as well.
  const showing = await page.evaluate(
    () =>
      Array.from(window.videoEngine.video.textTracks).filter(
        (track) => track.mode === "showing",
      ).length,
  );
  expect(showing).toBe(0);

  // The words change as the stream goes on.
  const first = await captionRow(page).last().textContent();
  await expect
    .poll(() => captionRow(page).last().textContent(), { timeout: 10_000 })
    .not.toBe(first);

  await page.getByRole("button", { name: "Off" }).click();
  await expect(captionRow(page)).toHaveCount(0);
  await expectPictureMoving(page);
});

test("lists the audio tracks and changes track without stopping the picture", async ({
  page,
}) => {
  const { hls } = await watch(page);
  const { stream } = await state(page);
  expect(stream?.tracks.audio).toEqual([
    { id: "0", label: "English", language: "en" },
    { id: "1", label: "Spanish", language: "es" },
  ]);
  expect(stream?.audioTrack).toBe("0");

  /** The playlists asked for: 0 is the picture, 1 and 2 the audio tracks. */
  const asked = (from: number) =>
    new Set(
      hls
        .slice(from)
        .map((url) => /^\/hls\/[^/]+\/(\d+)\//.exec(url.pathname)?.[1])
        .filter((playlist) => playlist !== undefined),
    );
  expect(asked(0)).toEqual(new Set(["0", "1"]));

  const before = hls.length;
  await page.getByRole("button", { name: "Spanish" }).click();
  expect((await state(page)).stream?.audioTrack).toBe("1");
  await expect.poll(() => asked(before).has("2")).toBe(true);

  // The picture never stopped, and the first track is no longer fetched.
  await expectPictureMoving(page);
  const settled = hls.length;
  await expectPictureMoving(page);
  expect(asked(settled)).toEqual(new Set(["0", "2"]));
  expect((await state(page)).playback).toBe("playing");
  expect(await errors(page)).toEqual([]);
});

test("a second viewer starts near the delay the server asks for", async ({
  page,
  context,
}) => {
  const { targetDelayMs } = await watch(page);
  // Long enough on for the stream to reach further back than the target.
  await page.waitForTimeout(targetDelayMs + 4000);

  const second = await context.newPage();
  await watch(second);
  await second.waitForTimeout(1000);
  const delay = await second.evaluate(() => window.videoEngine.delayMs());
  console.log(
    `A second viewer plays ${delay} ms behind the server's clock (target ${targetDelayMs}).`,
  );
  // hls.js places the start against the newest segment it knows of, which is
  // up to a segment old, and starting takes a moment. Sync (ticket 35) is
  // what holds it closer.
  expect(delay).toBeGreaterThan(targetDelayMs - 2000);
  expect(delay).toBeLessThan(targetDelayMs + 4000);
});

test("goes full screen with its captions, and back", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Playwright's WebKit has no full screen without a window.",
  );
  await watch(page);
  await page.getByRole("button", { name: "CC1" }).click({ timeout: 15_000 });
  await expect(captionRow(page).first()).toBeVisible({ timeout: 15_000 });

  const fullScreen = page.getByRole("button", { name: "Full screen" });
  await fullScreen.click();
  await expect.poll(() => state(page).then((s) => s.fullScreen)).toBe(true);
  expect(await page.evaluate(() => document.fullscreenElement !== null)).toBe(
    true,
  );
  // The page went full screen, not the video alone, so what the page draws
  // over the picture is still seen.
  await expect(captionRow(page).first()).toBeVisible();

  await fullScreen.click();
  await expect.poll(() => state(page).then((s) => s.fullScreen)).toBe(false);
  await expectPictureMoving(page);
});

test("opens picture in picture, and closes it", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Playwright's WebKit has no picture in picture.",
  );
  await watch(page);
  const inPictureInPicture = () =>
    page.evaluate(() => {
      const { video, state } = window.videoEngine;
      return [
        state.get().pictureInPicture,
        document.pictureInPictureElement === video,
      ];
    });

  const button = page.getByRole("button", { name: "Picture in picture" });
  await button.click();
  await expect.poll(inPictureInPicture).toEqual([true, true]);
  await expectPictureMoving(page);

  await button.click();
  await expect.poll(inPictureInPicture).toEqual([false, false]);
  await expectPictureMoving(page);
});

test("destroying the engine stops every request and frees the video element", async ({
  page,
}) => {
  const { hls } = await watch(page);
  const video = await page.evaluateHandle(() => window.videoEngine.video);
  await page.evaluate(() => window.videoEngine.destroy());
  const asked = hls.length;

  expect(
    await video.evaluate((element) => ({
      inPage: element.isConnected,
      source: element.getAttribute("src"),
      loaded: element.readyState,
    })),
  ).toEqual({ inPage: false, source: null, loaded: 0 });
  await page.waitForTimeout(STILL_MS);
  expect(hls.length).toBe(asked);
});

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

test("a stream that stops is reported as ended", async ({ page, request }) => {
  const { sessionId } = await watch(page);
  // The only viewer leaves, so the home server stops the channel.
  expect((await leave(request, sessionId)).status()).toBe(204);

  await expect
    .poll(() => errors(page), { timeout: 30_000 })
    .toEqual([{ kind: "ended" }]);
  expect((await state(page)).playback).toBe("idle");
});

test("a refused passcode is reported as unauthorized", async ({ page }) => {
  await watch(page);
  // From here on the stream's requests carry a passcode the server refuses.
  await page.route(`${homeServer}/hls/**`, (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("passcode", "not the passcode");
    return route.continue({ url: url.href });
  });

  await expect
    .poll(() => errors(page), { timeout: 30_000 })
    .toEqual([{ kind: "unauthorized" }]);
  expect((await state(page)).playback).toBe("idle");
});

test("a home server that stops answering is reported as unreachable, and no request follows", async ({
  page,
}) => {
  const { hls } = await watch(page);
  await page.route(`${homeServer}/hls/**`, (route) => route.abort());

  await expect
    .poll(() => errors(page), { timeout: 60_000 })
    .toEqual([{ kind: "unreachable" }]);
  expect((await state(page)).playback).toBe("idle");

  // The engine has let go of the stream: nothing more is asked for.
  const asked = hls.length;
  await page.waitForTimeout(STILL_MS);
  expect(hls.length).toBe(asked);
});
