// The video engine (site/src/video/) in real browsers, playing the fake
// device's sample as the home server will serve it: captions inside the
// picture, two audio tracks, and the passcode on every request.
import { expect, test, type Page } from "@playwright/test";
import { startTestStream, type TestStream } from "./video-engine/stream";

/** The parts of the harness page's `window.harness` the tests use. */
interface Harness {
  engine: {
    getState(): {
      playback: string;
      muted: boolean;
      audioTrack: string | null;
      captionTrack: string | null;
      tracks: {
        captions: { id: string; label: string }[];
        audio: { id: string; label: string; language: string | null }[];
      } | null;
      pictureInPicture: boolean;
      fullScreen: boolean;
      canPictureInPicture: boolean;
    };
    delayMs(): number | null;
    setCaptionTrack(id: string | null): void;
    setAudioTrack(id: string): void;
    destroy(): void;
  };
  errors: { kind: string }[];
}

declare global {
  interface Window {
    harness?: Harness;
  }
}

let stream: TestStream;

test.beforeAll(async () => {
  // Makes the sample, builds the page and waits for the first segments.
  test.setTimeout(180_000);
  stream = await startTestStream();
});

test.afterAll(async () => {
  await stream?.stop();
});

const state = (page: Page) =>
  page.evaluate(() => window.harness!.engine.getState());

/** Opens the page and waits for a moving picture. */
async function watch(page: Page, url = stream.pageUrl) {
  await page.goto(url);
  await expect.poll(async () => (await state(page)).playback).toBe("playing");
  const position = () =>
    page.evaluate(() => document.querySelector("video")!.currentTime);
  const before = await position();
  await expect.poll(position).toBeGreaterThan(before + 1);
}

/** The requests for the stream since a moment, by what they asked for. */
function requestsSince(since: number) {
  const requests = stream.requests().filter((request) => request.at >= since);
  return {
    all: requests,
    refused: requests.filter((request) => !request.authorized),
    paths: (pattern: RegExp) =>
      requests.filter((request) => pattern.test(request.path)),
  };
}

test("plays muted, with the passcode on every playlist and segment", async ({
  page,
}) => {
  const since = Date.now();
  await watch(page);

  const video = page.locator("video");
  expect(await state(page)).toMatchObject({ muted: true });
  expect(await video.evaluate((el: HTMLVideoElement) => el.muted)).toBe(true);
  expect(
    await video.evaluate((el: HTMLVideoElement) => el.videoWidth),
  ).toBeGreaterThan(0);

  const requests = requestsSince(since);
  expect(requests.refused).toEqual([]);
  expect(requests.paths(/\/hls\/5\.1\/index\.m3u8$/)).not.toHaveLength(0);
  expect(requests.paths(/\/0\/index\.m3u8$/)).not.toHaveLength(0);
  expect(requests.paths(/\/0\/seg_\d+\.ts$/)).not.toHaveLength(0);
  expect(requests.paths(/\/1\/seg_\d+\.ts$/)).not.toHaveLength(0);
  expect(await page.evaluate(() => window.harness!.errors)).toEqual([]);

  // Sound needs a click, and the picture carries on through it.
  await page.getByRole("button", { name: "Unmute" }).click();
  await expect.poll(async () => (await state(page)).muted).toBe(false);
  expect(await video.evaluate((el: HTMLVideoElement) => el.muted)).toBe(false);
  expect((await state(page)).playback).toBe("playing");
});

test("holds the delay behind live it is told", async ({ page }) => {
  await watch(page);
  const delay = () => page.evaluate(() => window.harness!.engine.delayMs());

  // It starts on the target, late only by the time the first picture took.
  const started = (await delay()) ?? NaN;
  expect(started).toBeGreaterThan(stream.targetDelayMs - 100);
  expect(started).toBeLessThan(stream.targetDelayMs + 1_500);

  // And stays where it started.
  await page.waitForTimeout(4_000);
  expect(Math.abs(((await delay()) ?? NaN) - started)).toBeLessThan(100);
  expect((await state(page)).playback).toBe("playing");
});

test("shows captions as one centred line on a 75% black box", async ({
  page,
}) => {
  await watch(page);
  const caption = page.locator("video + p > span");

  // The track appears with the stream's first caption, and starts off.
  await expect
    .poll(async () => (await state(page)).tracks?.captions)
    .toEqual([{ id: "cc1", label: "CC1", language: null }]);
  await expect(caption).toHaveCount(0);

  await page.evaluate(() => window.harness!.engine.setCaptionTrack("cc1"));
  // The sample's captions roll up, so one row at a time is new.
  await expect(caption).toHaveText(/^TEST CAPTION \d\d$/, { timeout: 15_000 });
  expect((await state(page)).captionTrack).toBe("cc1");

  const look = await caption.evaluate((line) => {
    const style = getComputedStyle(line);
    const box = line.getBoundingClientRect();
    const picture = document.querySelector("video")!.getBoundingClientRect();
    return {
      background: style.backgroundColor,
      offCentre:
        (box.left + box.right) / 2 - (picture.left + picture.right) / 2,
      lines: box.height / parseFloat(style.lineHeight),
      insidePicture: box.bottom < picture.bottom && box.top > picture.top,
    };
  });
  expect(look.background).toBe("rgba(0, 0, 0, 0.75)");
  expect(Math.abs(look.offCentre)).toBeLessThan(1);
  expect(look.lines).toBeLessThan(2);
  expect(look.insidePicture).toBe(true);
  // The browser is not drawing them a second time in its own look.
  expect(
    await page.evaluate(() =>
      Array.from(document.querySelector("video")!.textTracks, (t) => t.mode),
    ),
  ).toEqual(["hidden"]);

  await page.evaluate(() => window.harness!.engine.setCaptionTrack(null));
  await expect(caption).toHaveCount(0);
  expect((await state(page)).captionTrack).toBeNull();
});

test("switches to the second audio track without stopping the picture", async ({
  page,
}) => {
  await watch(page);
  expect(await state(page)).toMatchObject({
    audioTrack: "audio-1",
    tracks: {
      audio: [
        { id: "audio-1", label: "English", language: "en" },
        { id: "audio-2", label: "Spanish", language: "es" },
      ],
    },
  });

  const switched = Date.now();
  await page.evaluate(() => window.harness!.engine.setAudioTrack("audio-2"));
  await expect.poll(async () => (await state(page)).audioTrack).toBe("audio-2");

  // The Spanish rendition is what it fetches from now on.
  await expect
    .poll(() => requestsSince(switched).paths(/\/2\/seg_\d+\.ts$/).length)
    .toBeGreaterThan(0);
  const settled = Date.now() + 2_500;
  await page.waitForTimeout(6_000);
  expect(requestsSince(settled).paths(/\/1\/seg_\d+\.ts$/)).toEqual([]);
  expect(requestsSince(settled).paths(/\/2\/seg_\d+\.ts$/)).not.toHaveLength(0);
  expect(requestsSince(switched).refused).toEqual([]);

  expect((await state(page)).playback).toBe("playing");
  expect(await page.evaluate(() => window.harness!.errors)).toEqual([]);
});

test("carries on when the picture leaves the page and comes back", async ({
  page,
}) => {
  await watch(page);

  await page.getByRole("button", { name: "Take the picture away" }).click();
  await expect.poll(async () => (await state(page)).playback).toBe("idle");

  await page.getByRole("button", { name: "Put the picture back" }).click();
  await expect.poll(async () => (await state(page)).playback).toBe("playing");
  expect(await page.evaluate(() => window.harness!.errors)).toEqual([]);
});

test("a refused passcode is a private error and nothing plays", async ({
  page,
}) => {
  const since = Date.now();
  await page.goto(stream.pageUrlWithPasscode("not the passcode"));

  await expect
    .poll(() => page.evaluate(() => window.harness?.errors))
    .toEqual([{ kind: "private" }]);
  expect((await state(page)).playback).toBe("idle");

  // It asked once, was refused, and did not keep asking.
  await page.waitForTimeout(3_000);
  expect(requestsSince(since).all).toHaveLength(1);
});

test("destroying the engine stops every request and frees the video", async ({
  page,
}) => {
  await watch(page);

  await page.evaluate(() => window.harness!.engine.destroy());
  // A request already on its way may still land.
  await page.waitForTimeout(500);
  const stopped = Date.now();
  await page.waitForTimeout(6_000);

  expect(requestsSince(stopped).all).toEqual([]);
  expect(
    await page.evaluate(() => {
      const video = document.querySelector("video")!;
      return {
        source: video.getAttribute("src"),
        loaded: video.readyState,
        tracks: video.querySelectorAll("track").length,
      };
    }),
  ).toEqual({ source: null, loaded: 0, tracks: 0 });
});

test("full screen and picture in picture", async ({ page, browserName }) => {
  // Playwright's WebKit has neither on Linux, where CI runs.
  test.skip(browserName !== "chromium", "Chromium only");
  await watch(page);
  await page.evaluate(() => window.harness!.engine.setCaptionTrack("cc1"));
  const caption = page.locator("video + p > span");
  await expect(caption).toHaveText(/TEST CAPTION/, { timeout: 15_000 });

  // The whole page goes full screen, so the caption the page draws comes too.
  await page.getByRole("button", { name: "Full screen" }).click();
  await expect.poll(async () => (await state(page)).fullScreen).toBe(true);
  expect(
    await page.evaluate(
      () => document.fullscreenElement === document.documentElement,
    ),
  ).toBe(true);
  await expect(caption).toHaveText(/TEST CAPTION/, { timeout: 15_000 });
  await page.getByRole("button", { name: "Full screen" }).click();
  await expect.poll(async () => (await state(page)).fullScreen).toBe(false);

  // Picture in picture shows the video alone, so the browser draws the
  // captions there and the page draws none.
  test.skip(
    !(await state(page)).canPictureInPicture,
    "This Chromium has no picture in picture",
  );
  await page.getByRole("button", { name: "Picture in picture" }).click();
  await expect
    .poll(async () => (await state(page)).pictureInPicture)
    .toBe(true);
  await expect(caption).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      Array.from(document.querySelector("video")!.textTracks, (t) => t.mode),
    ),
  ).toEqual(["showing"]);
  await page.getByRole("button", { name: "Picture in picture" }).click();
  await expect
    .poll(async () => (await state(page)).pictureInPicture)
    .toBe(false);
  expect((await state(page)).playback).toBe("playing");
});
