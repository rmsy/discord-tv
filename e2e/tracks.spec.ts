import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

// The captions and audio menu on the live page (ticket 34): the real home
// server on the fake device, transcoding with x264, and the site's own page.
// The fake device's MPEG-2 channels carry captions on CC1 and two audio
// tracks, English and Spanish; its H.264 channels carry one audio track and
// no captions (server/testing/README.md).
//
// The site reads the home server's address, http://localhost:8080, from
// /config, so the home server listens there. The site's dev server serves
// /config as the built site does. This file starts all three as processes of
// their own until the harness (ticket 39) does it for every spec.

const PASSCODE = "e2e tracks";
const HOME_SERVER = "http://localhost:8080";

interface Running {
  child: ChildProcess;
  said: () => string;
  running: () => boolean;
  stopped: Promise<void>;
}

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

interface LineupEntry {
  GuideNumber: string;
  GuideName: string;
  VideoCodec?: string;
  DRM?: number;
}

const processes: Running[] = [];
let folder: string | undefined;
let site: string;
/** Two channels with captions and two sounds, and one with neither. */
let withTracks: [LineupEntry, LineupEntry];
let plain: LineupEntry;

test.beforeAll(async () => {
  test.setTimeout(240_000);
  folder = await mkdtemp(join(tmpdir(), "discord-tv-e2e-"));
  const sitePort = await freePort();
  site = `http://localhost:${sitePort}`;

  // Vite itself, not `pnpm dev`: pnpm does not pass the signal that stops it.
  const vite = run("site", [
    "node_modules/vite/bin/vite.js",
    ...["--port", String(sitePort), "--strictPort"],
  ]);
  const fake = run("server", ["--import", "tsx", "testing/main.ts"]);
  processes.push(vite, fake);
  const device = await until("The fake device", fake, () => {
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
    PORT: "8080",
  });
  processes.push(server);
  await until("The home server", server, () =>
    server.said().includes('"event":"listening"') ? true : undefined,
  );

  const lineup = (await (
    await fetch(`${device.url}/lineup.json`)
  ).json()) as LineupEntry[];
  const free = lineup.filter((entry) => !entry.DRM);
  const mpeg2 = free.filter((entry) => entry.VideoCodec === "MPEG2");
  const h264 = free.find((entry) => entry.VideoCodec === "H264");
  const [first, second] = mpeg2;
  if (!first || !second || !h264) {
    throw new Error("The fake device has too few channels of each kind");
  }
  withTracks = [first, second];
  plain = h264;

  await until("The dev server", vite, () =>
    fetch(`${site}/config`).then(
      (answer) => (answer.ok ? true : undefined),
      () => undefined,
    ),
  );
});

test.afterAll(async () => {
  for (const { child } of processes) child.kill();
  await Promise.all(processes.map(({ stopped }) => stopped));
  processes.length = 0;
  if (folder) await rm(folder, { recursive: true, force: true });
});

/** Every session the running test's page was given. */
const sessions = new Set<string>();

// A page that is closed may not get its goodbye out, and a viewer left behind
// would keep the channel on into the next test.
test.afterEach(async ({ request }) => {
  await Promise.all(
    [...sessions].map((sessionId) =>
      request.post(`${HOME_SERVER}/watch/leave`, {
        headers: { Authorization: `Bearer ${encodeURIComponent(PASSCODE)}` },
        data: { sessionId },
      }),
    ),
  );
  sessions.clear();
});

// Each tune takes a few seconds, and each test tunes up to three times.
test.describe.configure({ timeout: 150_000 });

/**
 * Opens the page. It starts on the first channel `/channels` lists, so this
 * one lists the channels each test needs, first the one it starts on.
 *
 * Until ticket 29 fills the home server's `/channels`, it answers 500, and
 * then the page is given the channels here, from the device's own lineup.
 */
async function open(page: Page, channels: LineupEntry[]) {
  page.on("response", async (response) => {
    if (response.url() !== `${HOME_SERVER}/watch` || !response.ok()) return;
    const answer = (await response.json().catch(() => null)) as {
      sessionId?: string;
    } | null;
    if (answer?.sessionId) sessions.add(answer.sessionId);
  });
  await page.route(`${HOME_SERVER}/channels`, async (route) => {
    const real = await route.fetch();
    if (real.ok()) return route.fulfill({ response: real });
    await route.fulfill({
      response: real,
      status: 200,
      json: {
        channels: channels.map(({ GuideNumber, GuideName }) => ({
          number: GuideNumber,
          name: GuideName,
          now: null,
          next: null,
        })),
      },
    });
  });
  await page.goto(`${site}/?passcode=${encodeURIComponent(PASSCODE)}`);
}

const video = (page: Page) => page.locator("video");

/** The picture is moving: on the channel, after the tuning screen. */
async function expectPlaying(page: Page) {
  const position = () =>
    video(page).evaluate((element: HTMLVideoElement) => element.currentTime);
  await expect.poll(position, { timeout: 60_000 }).toBeGreaterThan(0);
  const before = await position();
  await expect.poll(position).toBeGreaterThan(before + 1.5);
}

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
  await page.mouse.move(400, 300);
  await page.getByRole("button", { name: "Captions", exact: true }).click();
  await expect(menu(page)).toBeVisible();
}

async function changeTo(page: Page, channel: LineupEntry) {
  await page.mouse.move(400, 300);
  await page.getByRole("button", { name: "Channels", exact: true }).click();
  await page
    .getByRole("button", {
      name: new RegExp(`^${channel.GuideNumber.replaceAll(".", "\\.")}\\b`),
    })
    .click();
  await expect(
    page.getByText(`${channel.GuideNumber} ${channel.GuideName}`),
  ).toBeVisible({ timeout: 60_000 });
  await expectPlaying(page);
}

test("shows captions and switches the sound from the menu", async ({
  page,
}) => {
  // Every request for the stream's playlists: 0 is the picture, 1 and 2 the
  // two sounds.
  const playlists: string[] = [];
  page.on("request", (request) => {
    const playlist = /^\/hls\/[^/]+\/(\d+)\//.exec(
      new URL(request.url()).pathname,
    )?.[1];
    if (playlist !== undefined) playlists.push(playlist);
  });
  await open(page, [withTracks[0]]);
  await expectPlaying(page);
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
  const before = playlists.length;
  await choice(page, "Audio", "Spanish").click();
  await expect(choice(page, "Audio", "Spanish")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect.poll(() => playlists.slice(before)).toContain("2");
  // The picture never stopped.
  await expectPlaying(page);

  await choice(page, "Captions", "Off").click();
  await expect(captionRow(page)).toHaveCount(0);
});

test("keeps captions on across channels, and offers only Off where there are none", async ({
  page,
}) => {
  await open(page, [withTracks[0], plain, withTracks[1]]);
  await expectPlaying(page);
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
