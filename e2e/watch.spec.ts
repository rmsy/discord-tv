import { expect, test } from "@playwright/test";
import { useHarness, type Channel } from "./helpers/harness";
import {
  channelRow,
  channelStar,
  expectOnlyChannel,
  expectPictureMoving,
  expectTuning,
  expectWatching,
  hlsRequests,
  openChannels,
  pressControl,
  readPicture,
  unmutePill,
  watchRequests,
} from "./helpers/page";

// The main path: a friend opens the link and watches. The built site, the
// real home server encoding with x264, and the fake device's sample streams.
//
// No channel is named here. Each test takes its channels from what the home
// server lists.

const harness = useHarness();

// A channel takes a few seconds to tune, and a test tunes up to three.
test.describe.configure({ timeout: 150_000 });

/**
 * The channel a new viewer opens on, the next in the list, and the last,
 * which is a long way down the drawer.
 */
function channels(): { first: Channel; next: Channel; last: Channel } {
  const [first, next] = harness.channels;
  const last = harness.channels.at(-1);
  if (!first || !next || !last || last === next) {
    throw new Error("The fake device lists fewer than three channels");
  }
  return { first, next, last };
}

test("the link opens on a channel, muted, and the volume set is remembered", async ({
  page,
}) => {
  const { first } = channels();
  const watched = watchRequests(page, harness.homeServer.url);
  const hls = hlsRequests(page, harness.homeServer.url);

  // Straight into the player: the first thing on the page is the channel
  // being tuned (A1), with nothing to press on the way.
  await page.goto(harness.link);
  await expectTuning(page, first);
  await expectWatching(page, first);
  expect(watched).toEqual([first.number]);

  // Muted, with the invitation to unmute (P1).
  expect((await readPicture(page)).muted).toBe(true);
  await expect(unmutePill(page)).toBeVisible();

  // What plays is the home server's HLS: playlists and segments of this
  // channel, each asked for with the passcode (S1).
  expectOnlyChannel(hls, first);
  expect(hls.some((url) => url.pathname.endsWith(".m3u8"))).toBe(true);
  expect(hls.some((url) => url.pathname.endsWith(".ts"))).toBe(true);
  for (const url of hls) {
    expect(url.search).toBe(
      `?passcode=${encodeURIComponent(harness.passcode)}`,
    );
  }

  // The viewer's click unmutes, and the picture carries on.
  await pressControl(page, unmutePill(page));
  await expect(
    page.getByRole("button", { name: "Mute", exact: true }),
  ).toBeVisible();
  expect((await readPicture(page)).muted).toBe(false);
  await expectPictureMoving(page);

  // Eight steps down from full.
  const volume = page.getByRole("slider", { name: "Volume" });
  await expect(volume).toHaveAttribute("aria-valuetext", "100%");
  await volume.focus();
  for (let step = 0; step < 8; step += 1) await volume.press("ArrowLeft");
  await expect(volume).toHaveAttribute("aria-valuetext", "60%");
  expect((await readPicture(page)).volume).toBeCloseTo(0.6);
  // The arrow keys moved the volume and nothing else.
  expect(watched).toEqual([first.number]);

  // After a reload the page starts muted again, with the volume where the
  // viewer left it (C4).
  await page.reload();
  await expectWatching(page, first);
  const reloaded = await readPicture(page);
  expect(reloaded.muted).toBe(true);
  expect(reloaded.volume).toBeCloseTo(0.6);
  await pressControl(page, unmutePill(page));
  await expect(volume).toHaveAttribute("aria-valuetext", "60%");
  const unmuted = await readPicture(page);
  expect(unmuted.muted).toBe(false);
  expect(unmuted.volume).toBeCloseTo(0.6);
});

test("changing channel from the drawer shows the tuning screen, then the new picture", async ({
  page,
}) => {
  const { first, next } = channels();
  const hls = hlsRequests(page, harness.homeServer.url);
  await page.goto(harness.link);
  await expectWatching(page, first);

  const drawer = await openChannels(page);
  await expect(channelRow(drawer, first)).toHaveAttribute(
    "aria-current",
    "true",
  );
  await channelRow(drawer, next).click();

  // The whole page is the tuning screen, and the drawer has gone.
  await expectTuning(page, next);
  await expect(drawer).toBeHidden();
  // The first channel went quiet at once, as a television does.
  hls.length = 0;

  await expectWatching(page, next);
  // Everything asked for since is the new channel's.
  expectOnlyChannel(hls, next);
  // The viewer is still muted: changing channel is not the click that unmutes.
  expect((await readPicture(page)).muted).toBe(true);
});

test("a favorite and the last channel watched are still there after a reload", async ({
  page,
}) => {
  const { first, next, last } = channels();
  await page.goto(harness.link);
  await expectWatching(page, first);

  // A new viewer has no favorites, so the drawer opens on every channel.
  let drawer = await openChannels(page);
  const tab = (name: string) => drawer.getByRole("tab", { name });
  await expect(tab("All channels")).toHaveAttribute("aria-selected", "true");
  await expect(drawer.getByRole("listitem")).toHaveCount(
    harness.channels.length,
  );

  // A favorite that is neither the channel on nor the one changed to.
  await expect(channelStar(drawer, next)).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await channelStar(drawer, next).click();
  await expect(channelStar(drawer, next)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await channelRow(drawer, last).click();
  await expectWatching(page, last);

  // After a reload the page asks for the last channel watched and no other
  // (A1, C4).
  const watched = watchRequests(page, harness.homeServer.url);
  await page.reload();
  await expectWatching(page, last);
  expect(watched).toEqual([last.number]);

  // With a favorite the drawer opens on Favorites, and it is the only one
  // there (C3).
  drawer = await openChannels(page);
  await expect(tab("Favorites")).toHaveAttribute("aria-selected", "true");
  await expect(drawer.getByRole("listitem")).toHaveCount(1);
  await expect(channelStar(drawer, next)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(channelRow(drawer, next)).toBeVisible();
});
