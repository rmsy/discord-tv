import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { errors, state, useEnginePage } from "./helpers/enginePage";
import { bearer } from "./helpers/harness";

// The video engine (site/src/video/) playing the home server's own stream in
// a real browser: the fake device's MPEG-2 sample, which carries captions and
// two audio tracks, transcoded by the real server with x264.

const { harness, watch } = useEnginePage();

const leave = (request: APIRequestContext, sessionId: string) =>
  request.post(`${harness.homeServer.url}/watch/leave`, {
    headers: bearer(harness.passcode),
    data: { sessionId },
  });

const position = (page: Page) =>
  page.evaluate(() => window.videoEngine.video.currentTime);

/** The picture moves on by about as much as the clock does. */
async function expectPictureMoving(page: Page) {
  const before = await position(page);
  await page.waitForTimeout(2000);
  expect((await position(page)) - before).toBeGreaterThan(1.5);
}

/** Long enough without a request to say there will be none: a segment and a half. */
const STILL_MS = 3000;

const captionRow = (page: Page) => page.getByText(/^TEST CAPTION \d\d$/);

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
      duration: video.duration,
    };
  });
  expect(video.muted).toBe(true);
  expect(video.inPage).toBe(true);
  expect(video.width).toBeGreaterThan(0);
  // A stream with no end: what has Safari's picture in picture window and an
  // iPhone's full screen player say LIVE.
  expect(video.duration).toBe(Infinity);
  await expectPictureMoving(page);

  // Playlists and segments both, and each with the passcode once, written
  // the way the contract writes it.
  expect(hls.some((url) => url.pathname.endsWith(".m3u8"))).toBe(true);
  expect(hls.some((url) => url.pathname.endsWith(".ts"))).toBe(true);
  for (const url of hls) {
    expect(url.search).toBe(
      `?passcode=${encodeURIComponent(harness.passcode)}`,
    );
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
  await page.route(`${harness.homeServer.url}/hls/**`, (route) => {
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
  await page.route(`${harness.homeServer.url}/hls/**`, (route) =>
    route.abort(),
  );

  await expect
    .poll(() => errors(page), { timeout: 60_000 })
    .toEqual([{ kind: "unreachable" }]);
  expect((await state(page)).playback).toBe("idle");

  // The engine has let go of the stream: nothing more is asked for.
  const asked = hls.length;
  await page.waitForTimeout(STILL_MS);
  expect(hls.length).toBe(asked);
});
