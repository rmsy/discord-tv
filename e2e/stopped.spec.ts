import { expect, test } from "@playwright/test";
import { channelAt, useHarness } from "./helpers/harness";
import {
  expectPictureMoving,
  expectWatching,
  picture,
  readPicture,
} from "./helpers/page";

// A picture stopped in its picture in picture window stays stopped, and the
// page offers the way to start it (issue 383). On an iPhone that is what
// closing the window with its × does, with Safari in the background: the
// sound must not come back.
//
// Playwright's WebKit has no picture in picture, and no browser here has a
// window whose × can be pressed. So the video is made to say what Safari's
// says, `webkitPresentationMode`, which the engine reads in any browser. The
// pause itself is real.

const harness = useHarness();

// One tune, then a while stopped.
test.describe.configure({ timeout: 120_000 });

/**
 * How long the picture is left stopped. The playlist reaches 20 seconds
 * back and the picture plays about 8 behind its newest part, so by then the
 * moment it stopped on is gone from the stream.
 */
const STOPPED_FOR_MS = 22_000;

/**
 * How far behind the newest part of the stream a picture back at the live
 * moment may be, in seconds. One that started where it stopped would be 30.
 */
const LIVE_WITHIN_S = 15;

test("a picture paused in picture in picture stays stopped until Play is pressed", async ({
  page,
}) => {
  const channel = channelAt(harness, 0);
  await page.goto(harness.link);
  await expectWatching(page, channel);
  const play = page.getByRole("button", { name: "Play" });
  await expect(play).toBeHidden();

  await picture(page).evaluate(async (video: HTMLVideoElement) => {
    const present = (mode: string) => {
      Object.defineProperty(video, "webkitPresentationMode", {
        value: mode,
        configurable: true,
      });
      video.dispatchEvent(new Event("webkitpresentationmodechanged"));
    };
    present("picture-in-picture");
    const paused = new Promise((told) =>
      video.addEventListener("pause", told, { once: true }),
    );
    video.pause();
    await paused;
    present("inline");
  });

  // Stopped, and said so: the button, "Paused" for "Live", and the controls
  // staying up past the few seconds they otherwise show for.
  await expect(play).toBeVisible();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await page.waitForTimeout(STOPPED_FOR_MS);
  expect((await readPicture(page)).paused).toBe(true);
  await expect(play).toBeVisible();
  await expect(page.getByRole("button", { name: "Channels" })).toBeVisible();

  await play.click();
  await expect(play).toBeHidden();
  await expect(page.getByText("Live", { exact: true })).toBeVisible();
  await expectPictureMoving(page);

  // Back at the live moment, and not as far behind it as it was stopped for.
  await expect
    .poll(
      () =>
        picture(page).evaluate((video: HTMLVideoElement) =>
          video.seekable.length
            ? video.seekable.end(video.seekable.length - 1) - video.currentTime
            : Infinity,
        ),
      { timeout: 20_000 },
    )
    .toBeLessThan(LIVE_WITHIN_S);
});
