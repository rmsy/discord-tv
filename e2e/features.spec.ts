import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { bearer, useHarness, type Channel } from "./helpers/harness";
import {
  channelRow,
  expectPictureMoving,
  expectTuning,
  expectWatching,
  hlsRequests,
  openChannels,
  readPicture,
  tuningScreen,
  watchRequests,
} from "./helpers/page";

// What the main path does not touch: the keyboard (P5) with captions and
// the second sound (P3, P4), the guide (C2), and the viewer count (T5).
//
// The fake device's guide reads as if downloaded early on 2026-12-08, and
// the home server downloads it as it starts. So the guide is moved to now
// and the home server started again on an empty guide folder of its own.

/** Where the home server keeps the guide: named before the harness starts. */
const guideFolder = join(tmpdir(), `discord-tv-e2e-guide-${process.pid}`);
const harness = useHarness({ homeServer: { GUIDE_CACHE_DIR: guideFolder } });

// Tuning takes a few seconds, and each test tunes two channels.
test.describe.configure({ timeout: 120_000 });

// The harness puts the fake device back as it was after each test, guide
// time included, so this holds only while nothing here makes the home server
// download the guide again: no test in this file stops it.
test.beforeAll(async () => {
  test.setTimeout(60_000);
  await harness.device.control("setGuideTime", new Date().toISOString());
  await harness.homeServer.stop();
  await rm(guideFolder, { recursive: true, force: true });
  await harness.homeServer.start();
  // Downloaded once the home server has started, a moment later.
  await expect
    .poll(
      async () => {
        const listed = await fetch(`${harness.homeServer.url}/channels`, {
          headers: bearer(harness.passcode),
        });
        const { channels } = (await listed.json()) as {
          channels: { now: unknown }[];
        };
        return channels.some(({ now }) => now !== null);
      },
      { timeout: 30_000 },
    )
    .toBe(true);
});

test.afterAll(() => rm(guideFolder, { recursive: true, force: true }));

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A channel's row header in the guide: its number, then its name. */
const rowName = ({ number, name }: Channel) =>
  new RegExp(`^${escaped(`${number} ${name}`)}$`);

/** A channel whose stream carries captions and two sounds, other than `not`. */
async function withTracks(not: Channel): Promise<Channel> {
  const lineup = (await (
    await fetch(`${harness.device.url}/lineup.json`)
  ).json()) as { GuideNumber: string; VideoCodec?: string }[];
  // The fake plays its MPEG-2 sample for these (server/testing/README.md).
  const mpeg2 = new Set(
    lineup
      .filter(({ VideoCodec }) => VideoCodec === "MPEG2")
      .map(({ GuideNumber }) => GuideNumber),
  );
  const found = harness.channels.find(
    ({ number }) => number !== not.number && mpeg2.has(number),
  );
  if (!found) throw new Error("The fake device has no MPEG-2 channel to use");
  return found;
}

/** The channel a new viewer opens on. */
function firstChannel(): Channel {
  const [first] = harness.channels;
  if (!first) throw new Error("The home server lists no channels");
  return first;
}

const menu = (page: Page) =>
  page.getByRole("dialog", { name: "Captions and audio" });
const choice = (page: Page, column: "Captions" | "Audio", name: string) =>
  menu(page)
    .getByRole("group", { name: column })
    .getByRole("button", { name, exact: true });
const captionRow = (page: Page) => page.getByText(/^TEST CAPTION \d\d$/);

test("the keyboard changes channel by number, and works captions, sound and the lists", async ({
  page,
}) => {
  const first = firstChannel();
  const target = await withTracks(first);
  await page.goto(harness.link);
  await expectWatching(page, first);

  // A channel number, typed.
  await page.keyboard.type(target.number);
  await expectTuning(page, target);
  await expectWatching(page, target);

  // A opens the captions and audio menu, and Esc closes it. CC1 is listed
  // once its first words have arrived.
  await page.keyboard.press("a");
  await expect(choice(page, "Captions", "CC1")).toBeVisible({
    timeout: 15_000,
  });
  // The other sound: the stream's third playlist, the picture carrying on.
  const hls = hlsRequests(page, harness.homeServer.url);
  await choice(page, "Audio", "Spanish").click();
  await expect(choice(page, "Audio", "Spanish")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // "/hls/5.1/2/…": the second sound's own playlist.
  await expect
    .poll(() => hls.map(({ pathname }) => pathname.split("/")[3]))
    .toContain("2");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();

  // C turns captions on, and off again.
  await page.keyboard.press("c");
  await expect(captionRow(page).first()).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("c");
  await expect(captionRow(page)).toHaveCount(0);

  // M unmutes and mutes. Down turns the volume down a step.
  await page.keyboard.press("m");
  await expect.poll(async () => (await readPicture(page)).muted).toBe(false);
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(async () => (await readPicture(page)).volume)
    .toBeCloseTo(0.95);
  await page.keyboard.press("m");
  await expect.poll(async () => (await readPicture(page)).muted).toBe(true);

  // ? lists the shortcuts, and Esc puts the list away.
  const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await page.keyboard.press("?");
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expectPictureMoving(page);
});

test("two viewers on a channel are counted on both pages, and the guide changes channel", async ({
  page,
  browser,
}) => {
  const first = firstChannel();
  const other = await browser.newContext();
  harness.follow(other);
  try {
    const friend = await other.newPage();
    // Side by side: the second joins the channel the first is tuning.
    await Promise.all(
      [page, friend].map(async (viewer) => {
        await viewer.goto(harness.link);
        await expectWatching(viewer, first);
      }),
    );

    const count = (on: Page, viewers: number) =>
      on.getByRole("button", { name: `${viewers} watching` });
    await expect(count(page, 2)).toBeVisible();
    await expect(count(friend, 2)).toBeVisible();

    // G opens the guide. Choosing what is on now on another channel changes
    // to it.
    const watched = watchRequests(page, harness.homeServer.url);
    await page.keyboard.press("g");
    const guide = page.getByRole("dialog", { name: "Guide" });
    await expect(guide).toBeVisible();
    // Not every channel has something on in the guide.
    const programme = page.getByRole("button", { disabled: false });
    const row = guide
      .getByRole("row")
      .filter({ has: programme })
      .filter({ hasNot: page.getByRole("rowheader", { name: rowName(first) }) })
      .first();
    const header = (await row.getByRole("rowheader").textContent()) ?? "";
    const next = harness.channels.find((channel) =>
      rowName(channel).test(header),
    );
    if (!next) throw new Error(`No channel is listed as ${header}`);
    const onNow = row.getByRole("button", { disabled: false });
    const title = await onNow.textContent();
    await onNow.click();
    await expect(
      tuningScreen(page).getByText(`Tuning ${next.name}, ${title}`),
    ).toBeVisible();
    await expectWatching(page, next);
    expect(watched).toEqual([next.number]);

    // Still two in all, now one on each channel.
    await expect(count(page, 2)).toBeVisible();
    const drawer = await openChannels(friend);
    const onChannel = (channel: Channel) =>
      channelRow(drawer, channel).getByText(/^\d+ watching$/);
    await expect(onChannel(first)).toHaveText("1 watching");
    await expect(onChannel(next)).toHaveText("1 watching");
  } finally {
    await other.close();
  }
});
