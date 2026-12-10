// What a test does on the real page, and how it tells that a channel is on.
// Everything is found as a viewer finds it: by its name or its words.
import { expect, type Locator, type Page } from "@playwright/test";
import type { Channel } from "./harness";

/** The picture. The page has one video element for as long as it is open. */
export const picture = (page: Page) => page.locator("video");

export interface PictureReading {
  /** How far into the stream it is, in seconds. */
  at: number;
  muted: boolean;
  /** From 0 to 1. */
  volume: number;
  /** How wide the picture is, in its own pixels. 0 until there is one. */
  width: number;
  paused: boolean;
}

export const readPicture = (page: Page): Promise<PictureReading> =>
  picture(page).evaluate((video: HTMLVideoElement) => ({
    at: video.currentTime,
    muted: video.muted,
    volume: video.volume,
    width: video.videoWidth,
    paused: video.paused,
  }));

/**
 * There is a picture and it moves on. Not by the clock to the second: the
 * page hurries or slows it by up to a tenth to keep every viewer together.
 */
export async function expectPictureMoving(page: Page) {
  await expect
    .poll(async () => (await readPicture(page)).width, { timeout: 15_000 })
    .toBeGreaterThan(0);
  const before = await readPicture(page);
  await expect
    .poll(async () => (await readPicture(page)).at, { timeout: 10_000 })
    .toBeGreaterThan(before.at + 1.5);
  expect((await readPicture(page)).paused).toBe(false);
}

/** The text, to be matched as it stands inside a regular expression. */
export const escaped = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The whole page while a channel is tuned. */
export const tuningScreen = (page: Page) =>
  page.getByRole("status").filter({ hasText: "Tuning" });

/** The tuning screen is up, and it is this channel's. */
export async function expectTuning(page: Page, { number, name }: Channel) {
  const screen = tuningScreen(page);
  await expect(screen.getByText(number, { exact: true })).toBeVisible();
  // "Tuning KXAS-HD", with what is on after a comma when the guide says.
  await expect(
    screen.getByText(new RegExp(`^Tuning ${escaped(name)}(,|$)`)),
  ).toBeVisible();
}

/**
 * The channel is on: the page says which channel is playing, the tuning
 * screen has gone, and the picture moves.
 */
export async function expectWatching(page: Page, { number, name }: Channel) {
  // "Live 5.1 KXAS-HD", once the home server has the picture ready, a few
  // seconds after it was asked. Until then there is no saying whether a
  // tuning screen is this channel's, or yet to come.
  await expect(
    page.getByText(new RegExp(`^Live\\s*${escaped(`${number} ${name}`)}$`)),
  ).toBeVisible({ timeout: 60_000 });
  // It stays until the picture moves here.
  await expect(tuningScreen(page)).toBeHidden({ timeout: 30_000 });
  await expectPictureMoving(page);
}

/**
 * Brings back the controls over the picture and presses one, as a viewer
 * with a mouse does. They fade once the mouse has been still a few seconds,
 * and take no press while they are away.
 */
export async function pressControl(page: Page, control: Locator) {
  const { width, height } = page.viewportSize() ?? { width: 800, height: 600 };
  let tries = 0;
  await expect(async () => {
    // Somewhere else on the picture each time: a mouse that has not moved
    // is not the viewer.
    tries += 1;
    await page.mouse.move(width * (tries % 2 ? 0.45 : 0.55), height * 0.5);
    // Only whether it could be pressed. The press itself comes once, below.
    await control.click({ trial: true, timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  // They stay a few seconds from the last move, so this does not wait long.
  await control.click({ timeout: 5_000 });
}

/** The side drawer that lists the channels. */
export const channelDrawer = (page: Page) =>
  page.getByRole("dialog", { name: "Channels" });

/** Opens the drawer from the top bar. */
export async function openChannels(page: Page): Promise<Locator> {
  await pressControl(
    page,
    page.getByRole("button", { name: "Channels", exact: true }),
  );
  const drawer = channelDrawer(page);
  await expect(drawer).toBeVisible();
  return drawer;
}

/** The whole page when the home server will not let the viewer in. */
export const privateHeading = (page: Page) =>
  page.getByRole("heading", { name: "Sorry, Discord TV is private." });

/** The invitation the page starts with, where the viewer has a mouse. */
export const unmutePill = (page: Page) =>
  page.getByRole("button", { name: "Click to unmute" });

/**
 * Every channel the page asks the home server to watch from now on, in
 * order. The list grows as the page asks.
 */
export function watchRequests(page: Page, homeServerUrl: string): string[] {
  const asked: string[] = [];
  page.on("request", (request) => {
    const watch =
      request.url() === `${homeServerUrl}/watch` && request.method() === "POST";
    if (!watch) return;
    asked.push((request.postDataJSON() as { channel: string }).channel);
  });
  return asked;
}

/**
 * Every playlist and segment the page asks the home server for from now on.
 * The list grows as the page asks.
 */
export function hlsRequests(page: Page, homeServerUrl: string): URL[] {
  const asked: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === homeServerUrl && url.pathname.startsWith("/hls/")) {
      asked.push(url);
    }
  });
  return asked;
}

/** Each of them is the channel's own, and there is at least one. */
export function expectOnlyChannel(hls: URL[], { number }: Channel) {
  expect(hls.length).toBeGreaterThan(0);
  for (const { pathname } of hls) {
    expect(pathname.startsWith(`/hls/${number}/`), pathname).toBe(true);
  }
}

/** A channel's row in the drawer: the button that changes to it. */
export const channelRow = (drawer: Locator, { number }: Channel) =>
  // Its name starts with the number, as "5.1 KXAS-HD …". "Favorite 5.1" is
  // its star, and "5.10" another channel.
  drawer.getByRole("button", { name: new RegExp(`^${escaped(number)} `) });

/** A channel's star in the drawer. It is pressed when the channel is a favorite. */
export const channelStar = (drawer: Locator, { number }: Channel) =>
  drawer.getByRole("button", { name: `Favorite ${number}`, exact: true });
