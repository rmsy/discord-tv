import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { channelAt, useHarness, type Channel } from "./helpers/harness";
import { within } from "./helpers/processes";
import {
  channelRow,
  escaped,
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

const harness = useHarness();

// Tuning takes a few seconds, and each test tunes two channels.
test.describe.configure({ timeout: 120_000 });

/** Browsers a test opened for another viewer. */
const others: BrowserContext[] = [];
// Closed only once the harness has looked for a frozen WebKit page among
// every page still open (issue 208). Closed in the test, a friend's page
// that froze was never seen, and the test was not tried again.
test.afterEach(async () => {
  await Promise.all(
    // A frozen page can keep its browser from closing.
    others.splice(0).map((context) => within(5_000, context.close(), null)),
  );
});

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
  const first = channelAt(harness, 0);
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
  const first = channelAt(harness, 0);
  const other = await browser.newContext();
  others.push(other);
  harness.follow(other);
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
});
