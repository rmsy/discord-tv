import { expect, test, type Page } from "@playwright/test";
import { useHarness, type Channel } from "./helpers/harness";
import {
  channelRow,
  expectPictureMoving,
  expectWatching,
  hlsRequests,
  openChannels,
  pressControl,
} from "./helpers/page";
import { channelsByCodec } from "./helpers/lineup";

// The captions and audio menu on the live page (ticket 34): the built site,
// the real home server encoding with x264, and the fake device's sample
// streams. No channel is named here: the device's lineup says which carry
// captions and two sounds (helpers/lineup.ts).

const harness = useHarness();

// Each tune takes a few seconds, and each test tunes up to three times.
test.describe.configure({ timeout: 150_000 });

/** Two channels with captions and two sounds, and one with neither. */
let withTracks: [Channel, Channel];
let plain: Channel;

// After the harness's own, which fills it in.
test.beforeAll(async () => {
  const ofCodec = await channelsByCodec(harness);
  const [first, second] = ofCodec("MPEG2");
  const [h264] = ofCodec("H264");
  if (!first || !second || !h264) {
    throw new Error("The fake device has too few channels of each kind");
  }
  withTracks = [first, second];
  plain = h264;
});

const captionRow = (page: Page) => page.getByText(/^TEST CAPTION \d\d$/);
const menu = (page: Page) =>
  page.getByRole("dialog", { name: "Captions and audio" });
type Column = "Captions" | "Audio";
const choices = (page: Page, column: Column) =>
  menu(page).getByRole("group", { name: column }).getByRole("button");
const choice = (page: Page, column: Column, name: string) =>
  menu(page)
    .getByRole("group", { name: column })
    .getByRole("button", { name, exact: true });

async function openMenu(page: Page) {
  await pressControl(
    page,
    page.getByRole("button", { name: "Captions", exact: true }),
  );
  await expect(menu(page)).toBeVisible();
}

async function changeTo(page: Page, channel: Channel) {
  const drawer = await openChannels(page);
  await channelRow(drawer, channel).click();
  await expectWatching(page, channel);
}

/** Opens the link and watches the channel, changing to it if need be. */
async function openOn(page: Page, channel: Channel) {
  await page.goto(harness.link);
  const [opensOn = channel] = harness.channels;
  await expectWatching(page, opensOn);
  if (opensOn.number !== channel.number) await changeTo(page, channel);
}

test("shows captions and switches the sound from the menu", async ({
  page,
}) => {
  const hls = hlsRequests(page, harness.homeServer.url);
  await openOn(page, withTracks[0]);
  await openMenu(page);

  // Off until chosen. CC1 is listed once its first words arrive.
  await expect(choice(page, "Captions", "Off")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(captionRow(page)).toHaveCount(0);
  await choice(page, "Captions", "CC1").click({ timeout: 15_000 });
  await expect(captionRow(page).first()).toBeVisible({ timeout: 15_000 });
  await expect(choice(page, "Captions", "CC1")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // The two sounds the stream carries, the first playing.
  await expect(choices(page, "Audio")).toHaveText(["English", "Spanish"]);
  await expect(choice(page, "Audio", "English")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const before = hls.length;
  await choice(page, "Audio", "Spanish").click();
  await expect(choice(page, "Audio", "Spanish")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The playlists asked for since: 0 is the picture, 1 and 2 the two sounds.
  await expect
    .poll(() =>
      hls
        .slice(before)
        .map(({ pathname }) => /^\/hls\/[^/]+\/(\d+)\//.exec(pathname)?.[1]),
    )
    .toContain("2");
  // The picture never stopped.
  await expectPictureMoving(page);

  await choice(page, "Captions", "Off").click();
  await expect(captionRow(page)).toHaveCount(0);
});

test("keeps captions on across channels, and offers only Off where there are none", async ({
  page,
}) => {
  await openOn(page, withTracks[0]);
  await openMenu(page);
  await choice(page, "Captions", "CC1").click({ timeout: 15_000 });
  await expect(captionRow(page).first()).toBeVisible({ timeout: 15_000 });

  await changeTo(page, plain);
  await openMenu(page);
  // The stream has said what it carries once its one sound is listed. The
  // first channel's words would have arrived by now: it plays.
  await expect(choices(page, "Audio")).toHaveCount(1);
  await page.waitForTimeout(3000);
  await expect(choices(page, "Captions")).toHaveText(["Off"]);
  await expect(choice(page, "Captions", "Off")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(captionRow(page)).toHaveCount(0);

  // On again by themselves where the channel carries them.
  await changeTo(page, withTracks[1]);
  await expect(captionRow(page).first()).toBeVisible({ timeout: 15_000 });
  await openMenu(page);
  await expect(choice(page, "Captions", "CC1")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
