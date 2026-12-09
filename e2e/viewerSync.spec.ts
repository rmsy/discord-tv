import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

// Viewer sync (site/src/video/sync.ts, T5) in a real browser: pages watching
// one channel of the real home server, fed by the fake device, each holding
// its picture at the delay the server asks for.
//
// It drives the engine's development page, as e2e/videoEngine.spec.ts does,
// and starts the same three processes the same way. The copy goes when the
// harness (#39) has a place for it.

const PASSCODE = "e2e passcode";

// What the page leaves on `window`, `videoEngine` and `videoErrors`, is
// declared in e2e/videoEngine.spec.ts for every file here.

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
/** The channel every test here watches. */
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

  // The MPEG-2 sample starts soonest, and the device's lineup says which
  // channels are MPEG-2.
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

/**
 * Opens the engine's page on the channel and waits for the picture to move.
 * Gives the delay the server asks for.
 */
async function watch(page: Page): Promise<number> {
  const answered = page.waitForResponse(
    (response) => response.url() === `${homeServer}/watch`,
    { timeout: 60_000 },
  );
  await page.goto(
    `${site}${PLAYER}?server=${homeServer}&channel=${channel}` +
      `&passcode=${encodeURIComponent(PASSCODE)}`,
  );
  const { sessionId, targetDelayMs } = (await (await answered).json()) as {
    sessionId: string;
    targetDelayMs: number;
  };

  // Before the wait, so that a viewer whose picture never starts still leaves.
  sessions.push(sessionId);
  await expect.poll(() => playback(page), { timeout: 30_000 }).toBe("playing");
  return targetDelayMs;
}

/** Every viewer the running test has put on the channel. */
const sessions: string[] = [];

// A page that is closed may not get its goodbye out, and a viewer left behind
// would keep the channel on into the next test.
test.afterEach(async ({ request }) => {
  for (const sessionId of sessions.splice(0)) {
    await request.post(`${homeServer}/watch/leave`, {
      headers: { Authorization: `Bearer ${encodeURIComponent(PASSCODE)}` },
      data: { sessionId },
    });
  }
});

const playback = (page: Page) =>
  page.evaluate(() => window.videoEngine.state.get().playback);

const errors = (page: Page) => page.evaluate(() => window.videoErrors);

/**
 * How far behind the home server's clock the page's picture is, and its
 * speed. The delay is the engine's own reading, against the server's clock
 * as that page worked it out: site/src/video/engine.test.ts is what holds
 * the working out.
 */
const picture = (page: Page) =>
  page.evaluate(() => {
    const { video } = window.videoEngine;
    // What is loaded past the moment on screen, in the range it is playing.
    let loadedAheadMs = 0;
    for (let range = 0; range < video.buffered.length; range++) {
      if (
        video.buffered.start(range) <= video.currentTime + 0.1 &&
        video.buffered.end(range) >= video.currentTime
      ) {
        loadedAheadMs = Math.round(
          (video.buffered.end(range) - video.currentTime) * 1000,
        );
      }
    }
    return {
      delayMs: window.videoEngine.delayMs() ?? NaN,
      playbackRate: video.playbackRate,
      loadedAheadMs,
    };
  });

/** T5's tolerance: how far apart two viewers of a channel may be. */
const IN_STEP_MS = 500;

/** As close to the target as sync itself brings a picture before leaving it alone. */
const ARRIVED_MS = 100;

/**
 * Waits for the picture to arrive at the delay the server asks for. Its speed
 * is not asked about: where a change of speed costs the browser a moment, as
 * in WebKit on Linux, a picture reaches the target and is corrected again
 * without ever resting at normal speed.
 */
async function expectArrived(
  page: Page,
  targetDelayMs: number,
  timeout: number,
  who: string,
): Promise<void> {
  // What the picture did on the way, a reading a second, printed whether it
  // arrives or not: a run in WebKit cannot be watched any other way.
  const readings: string[] = [];
  let readAt = -Infinity;
  try {
    await expect
      .poll(
        async () => {
          const { delayMs, playbackRate, loadedAheadMs } = await picture(page);
          if (Date.now() - readAt >= 1000) {
            readAt = Date.now();
            readings.push(
              `${delayMs} ms at ${playbackRate}, ${loadedAheadMs} ms loaded`,
            );
          }
          return Math.abs(delayMs - targetDelayMs);
        },
        { timeout, intervals: [250] },
      )
      .toBeLessThan(ARRIVED_MS);
  } finally {
    console.log(`${who} on the way to the target:\n  ${readings.join("\n  ")}`);
  }
}

// ---------------------------------------------------------------------------

test.beforeEach(() => {
  // Tuning takes a few seconds, and settling most of a minute.
  test.setTimeout(180_000);
});

// TEMPORARY, to be taken out before review: the test is run six times over,
// and the second viewer is read every two seconds from the moment it joins,
// to catch what CI's WebKit does on the runs where it does not arrive.
for (const round of [1, 2, 3, 4, 5, 6])
  test(`two viewers of one channel settle on the same moment and stay there (round ${round})`, async ({
    page,
    context,
  }) => {
    // The first viewer of a channel that has just started is ahead of the
    // target: the stream does not reach far enough back yet. Speed alone
    // brings that back, at a tenth of a second for each second.
    const targetDelayMs = await watch(page);
    const started = await picture(page);
    console.log(
      `The first viewer starts ${started.delayMs} ms behind the server's clock (target ${targetDelayMs}).`,
    );

    // One who joins once the stream reaches further back starts a little
    // behind it.
    await page.waitForTimeout(targetDelayMs + 2000);
    const second = await context.newPage();
    await watch(second);
    const joined = await picture(second);
    console.log(`A second viewer starts ${joined.delayMs} ms behind it.`);

    const joinedAt = Date.now();
    const sampled: string[] = [];
    const sampler = setInterval(() => {
      void picture(second)
        .then(({ delayMs, playbackRate, loadedAheadMs }) =>
          sampled.push(
            `${Math.round((Date.now() - joinedAt) / 1000)} s in: ${delayMs} ms at ${playbackRate}, ${loadedAheadMs} ms loaded`,
          ),
        )
        .catch(() => {});
    }, 2000);
    try {
      await expectArrived(page, targetDelayMs, 90_000, "The first viewer");
      await expectArrived(second, targetDelayMs, 60_000, "The second viewer");
    } finally {
      clearInterval(sampler);
      console.log(
        `The second viewer since it joined (round ${round}):\n  ${sampled.join("\n  ")}`,
      );
    }

    // From there they stay in step. Each is read against the server's clock,
    // so the two delays differ by as much as the two pictures do.
    let furthestApart = 0;
    const readings: string[] = [];
    for (let reading = 0; reading < 10; reading++) {
      await page.waitForTimeout(1000);
      const [one, other] = await Promise.all([picture(page), picture(second)]);
      furthestApart = Math.max(
        furthestApart,
        Math.abs(one.delayMs - other.delayMs),
      );
      readings.push(
        [one, other]
          .map(
            ({ delayMs, playbackRate }) => `${delayMs} ms at ${playbackRate}`,
          )
          .join(" and "),
      );
    }
    console.log(
      `Once both had arrived the two were never more than ${Math.round(furthestApart)} ms apart:\n  ${readings.join("\n  ")}`,
    );
    expect(furthestApart).toBeLessThan(IN_STEP_MS);

    for (const viewer of [page, second]) {
      expect(await playback(viewer)).toBe("playing");
      expect(await errors(viewer)).toEqual([]);
    }
  });

test("a picture that waited for the stream catches up once it is back", async ({
  page,
}) => {
  const targetDelayMs = await watch(page);

  // Nothing of the stream arrives until the requests are let go.
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(`${homeServer}/hls/**`, async (route) => {
    await held;
    // hls.js gives up on a request held this long and asks again, and its
    // first try is gone by the time it is let go.
    await route.continue().catch(() => {});
  });
  // The picture plays out what it had loaded and then stands still, until it
  // is far behind. Not every browser says that it is waiting, so the delay
  // is what tells. Held much longer than this takes, the part of the stream
  // it waits for would be gone from the playlist.
  await expect
    .poll(() => picture(page).then(({ delayMs }) => delayMs), {
      timeout: 30_000,
      intervals: [250],
    })
    .toBeGreaterThan(targetDelayMs + 4000);

  letGo();
  // Speed alone would take most of a minute to make up four seconds: it
  // jumps, once enough of the stream is loaded to land in.
  await expectArrived(page, targetDelayMs, 30_000, "The viewer who waited");
  expect(await playback(page)).toBe("playing");
  expect(await errors(page)).toEqual([]);
  // A request may be on its way through the route as the test ends.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
