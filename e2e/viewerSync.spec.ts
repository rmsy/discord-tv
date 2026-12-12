import { expect, test, type Page } from "@playwright/test";
import { errors, playback, useEnginePage } from "./helpers/enginePage";

// Viewer sync (site/src/video/sync.ts, T5) in a real browser: pages watching
// one channel of the real home server, fed by the fake device, each holding
// its picture at the delay the server asks for. It drives the engine's
// development page, as e2e/videoEngine.spec.ts does.

const { harness, watch } = useEnginePage();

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

/**
 * As far from the target as sync leaves a picture alone in the page's
 * browser (site/src/video/sync.ts). Where a change of speed is free, as in
 * Chromium, that is `DRIFTED_MS`. Where it costs the browser a moment, as in
 * WebKit on Linux, sync lets a picture rest as far off as a change costs, up
 * to `MOST_LEFT_ALONE_MS`.
 */
const arrivedMs = (page: Page) =>
  page.context().browser()?.browserType().name() === "webkit" ? 200 : 100;

/**
 * Waits for the picture to arrive at the delay the server asks for. Its speed
 * is not asked about: where a change of speed costs the browser a moment, as
 * in WebKit on Linux, going back to normal speed can put a picture far enough
 * off to be corrected once more before it rests.
 */
async function expectArrived(
  page: Page,
  targetDelayMs: number,
  timeout: number,
  who: string,
  withinMs = arrivedMs(page),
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
      .toBeLessThanOrEqual(withinMs);
  } finally {
    console.log(`${who} on the way to the target:\n  ${readings.join("\n  ")}`);
  }
}

// ---------------------------------------------------------------------------

test.beforeEach(() => {
  // Tuning takes a few seconds, and settling most of a minute.
  test.setTimeout(180_000);
});

test("two viewers of one channel settle on the same moment and stay there", async ({
  page,
  context,
}) => {
  // The first viewer of a channel that has just started is ahead of the
  // target: the stream does not reach far enough back yet. Speed alone
  // brings that back, at a tenth of a second for each second.
  const { targetDelayMs } = await watch(page);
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

  await expectArrived(page, targetDelayMs, 90_000, "The first viewer");
  await expectArrived(second, targetDelayMs, 60_000, "The second viewer");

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
        .map(({ delayMs, playbackRate }) => `${delayMs} ms at ${playbackRate}`)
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
  const { targetDelayMs } = await watch(page);

  // Nothing of the stream arrives until the requests are let go.
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(`${harness.homeServer.url}/hls/**`, async (route) => {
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
  // It may arrive mid-jump, when the picture waits a moment for the seek.
  await expect
    .poll(() => playback(page), {
      message: "The viewer who waited plays again",
      timeout: 10_000,
      intervals: [250],
    })
    .toBe("playing");
  expect(await errors(page)).toEqual([]);
  // A request may be on its way through the route as the test ends.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a page held still past the playlist starts again on target", async ({
  page,
}) => {
  const { targetDelayMs } = await watch(page);

  // As an iPhone holds Safari while another app is in front: nothing on the
  // page runs, and the picture plays out what it had loaded and stands
  // still. The playlist lists 20 s, so by the end the picture is behind all
  // of it, and hls.js would move it to where it reckons the live edge is
  // (issue 399). Held much longer, the home server would take the page for
  // gone: it has a heartbeat every 10 s and is let go after 35 s of none.
  await page.evaluate((holdMs) => {
    const until = Date.now() + holdMs;
    while (Date.now() < until) {
      // Nothing else on the page runs.
    }
  }, 22_000);

  // Within two seconds of the page running again the picture is within T5's
  // half second of the target, and stays there.
  await expectArrived(
    page,
    targetDelayMs,
    2000,
    "The page back after being held",
    IN_STEP_MS,
  );
  for (let reading = 0; reading < 4; reading++) {
    await page.waitForTimeout(1000);
    const { delayMs } = await picture(page);
    expect(Math.abs(delayMs - targetDelayMs)).toBeLessThanOrEqual(IN_STEP_MS);
  }
  expect(await playback(page)).toBe("playing");
  expect(await errors(page)).toEqual([]);
});
