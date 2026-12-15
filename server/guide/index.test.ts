import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Timestamp } from "@discord-tv/shared";
import { HOUR, MINUTE } from "@discord-tv/shared/fixtures";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { loadConfig, type Config } from "../config";
import { guideSchema, nowAndNext } from "../core";
import { createDevice } from "../device";
import { createRuntime } from "../runtime";
import { startFakeDevice, type FakeDevice } from "../testing";
import { captureLog } from "../testing/capture-log";
import { FakeClock } from "../testing/fake-clock";
import { startTestServer } from "../testing/harness";
import { createGuide, GUIDE_CACHE_FILE, type GuideModule } from "./index";

/** When the fake's guide reads as downloaded, until `setGuideTime` moves it. */
const START: Timestamp = Date.UTC(2026, 11, 8, 5, 44);

let fake: FakeDevice;
let folder: string;
let started: GuideModule[];

beforeAll(async () => {
  fake = await startFakeDevice();
}, 120_000);
afterAll(() => fake.stop());

beforeEach(async () => {
  fake.reset();
  folder = await mkdtemp(join(tmpdir(), "discord-tv-guide-"));
  started = [];
});
afterEach(async () => {
  await Promise.all(started.map((guide) => guide.stop()));
  await rm(folder, { recursive: true, force: true });
});

/**
 * The guide module as the server builds it, on the fake device and a clock
 * the test moves. Each call is a start of the server: calls in one test
 * share the folder the guide is cached in.
 *
 * @param options.random What stands in for `Math.random()`: 0.5 puts the
 *   next download 24 hours after the last.
 */
function server(
  options: {
    clock?: FakeClock;
    random?: number;
    config?: Partial<Config>;
  } = {},
) {
  const clock = options.clock ?? new FakeClock(START);
  const { log, entries, lines } = captureLog(clock);
  const config: Config = {
    ...loadConfig({
      PASSCODE: "passcode",
      DEVICE_URL: fake.url,
      DEVICE_STREAM_URL: fake.streamUrl,
      GUIDE_URL: fake.guideUrl,
      GUIDE_CACHE_DIR: folder,
    }),
    ...options.config,
  };
  const runtime = createRuntime({ clock, log, sessions: config.sessions });
  const device = createDevice({ config, runtime, log });
  const guide = createGuide({
    config,
    runtime,
    log,
    device,
    random: () => options.random ?? 0.5,
  });
  started.push(guide);

  /**
   * Resolves, once the guide is waiting for its next download or its next
   * try, with the moment it said that will be.
   */
  const nextDownload = () =>
    vi.waitFor(() => {
      const last = entries().at(-1);
      expect(last?.event).toBe("guide_next_download");
      const at = Date.parse(String(last?.at));
      // An earlier wait, already over, is not the one meant.
      expect(at).toBeGreaterThan(clock.now());
      return at;
    });

  return {
    clock,
    runtime,
    guide,
    lines,
    events: () => entries().map((entry) => entry.event),
    cacheFile: join(config.guideCacheDir, GUIDE_CACHE_FILE),
    nextDownload,
    /**
     * Resolves once a guide downloaded at `time` is the one in use and the
     * wait for the next download is on, with the moment that will be.
     */
    downloadedAt: async (time: Timestamp) => {
      await vi.waitFor(() =>
        expect(runtime.state.guide?.downloadedAt).toBe(time),
      );
      return nextDownload();
    },
  };
}

/** A server that downloaded the guide at `START` and was stopped. */
async function stoppedServer() {
  const first = server();
  await first.guide.start();
  await first.downloadedAt(START);
  await first.guide.stop();
  return first;
}

const cached = async (file: string) =>
  guideSchema.parse(JSON.parse(await readFile(file, "utf8")));

describe("the first start", () => {
  test("downloads the guide, and does not wait for it", async () => {
    const { runtime, guide, clock, downloadedAt } = server();

    await guide.start();
    expect(runtime.state.guide).toBeNull();
    await downloadedAt(START);

    expect(fake.guideRequests()).toEqual([
      { deviceAuth: fake.deviceAuth, status: 200 },
    ]);
    expect(nowAndNext(runtime.state.guide, "4.1", clock.now())).toMatchObject({
      now: { title: "Extra" },
      next: { title: "TMZ" },
    });
  });

  test("keeps the parsed guide on disk", async () => {
    const { runtime, guide, cacheFile, downloadedAt } = server();

    await guide.start();
    await downloadedAt(START);

    expect(await cached(cacheFile)).toEqual(runtime.state.guide);
  });
});

describe("once a day", () => {
  test("downloads once for each day that passes", async () => {
    const { guide, clock, downloadedAt } = server();
    await guide.start();
    expect(await downloadedAt(START)).toBe(START + 24 * HOUR);

    for (let day = 1; day <= 5; day++) {
      clock.advance(24 * HOUR);
      await downloadedAt(START + day * 24 * HOUR);
      expect(fake.guideRequests()).toHaveLength(1 + day);
    }
  });

  test("waits 20 to 28 hours, by the number drawn, and not a moment less", async () => {
    const { guide, clock, nextDownload, downloadedAt } = server({ random: 0 });
    await guide.start();
    expect(await downloadedAt(START)).toBe(START + 20 * HOUR);

    clock.advance(20 * HOUR - 1);
    expect(await nextDownload()).toBe(START + 20 * HOUR);
    expect(fake.guideRequests()).toHaveLength(1);

    // A download begun any earlier would carry an earlier time.
    clock.advance(1);
    expect(await downloadedAt(START + 20 * HOUR)).toBe(START + 40 * HOUR);
    expect(fake.guideRequests()).toHaveLength(2);
  });

  test("replaces the guide with the one downloaded", async () => {
    const { runtime, guide, clock, cacheFile, downloadedAt } = server();
    await guide.start();
    await downloadedAt(START);
    const first = runtime.state.guide;

    const nextDay = START + 24 * HOUR;
    fake.setGuideTime(new Date(nextDay).toISOString());
    clock.advance(24 * HOUR);
    await downloadedAt(nextDay);

    const before = first?.programmes["4.1"]?.[0];
    expect(runtime.state.guide?.programmes["4.1"]?.[0]).toEqual({
      ...before,
      startsAt: (before?.startsAt ?? 0) + 24 * HOUR,
      endsAt: (before?.endsAt ?? 0) + 24 * HOUR,
    });
    expect(await cached(cacheFile)).toEqual(runtime.state.guide);
  });

  // It changes, and Silicondust refuses an old one.
  test("reads a fresh DeviceAuth from the device for every download", async () => {
    const { guide, clock, downloadedAt } = server();
    await guide.start();
    await downloadedAt(START);
    const first = fake.deviceAuth;

    const second = fake.rotateDeviceAuth();
    clock.advance(24 * HOUR);
    await downloadedAt(START + 24 * HOUR);

    expect(second).not.toBe(first);
    expect(fake.guideRequests()).toEqual([
      { deviceAuth: first, status: 200 },
      { deviceAuth: second, status: 200 },
    ]);
  });
});

describe("a restart", () => {
  test("uses the guide on disk, and does not download while it is fresh", async () => {
    const first = await stoppedServer();
    first.clock.advance(10 * HOUR);

    const again = server({ clock: first.clock });
    await again.guide.start();

    // There as soon as the start is over, with no download to wait for.
    expect(again.runtime.state.guide).toEqual(first.runtime.state.guide);
    expect(again.events()).toContain("guide_read_from_cache");
    // Due 24 hours after it was downloaded, not after the restart.
    expect(await again.nextDownload()).toBe(START + 24 * HOUR);

    again.clock.advance(14 * HOUR);
    await again.downloadedAt(START + 24 * HOUR);
    expect(fake.guideRequests()).toHaveLength(2);
  });

  test("does not wait again for a download that came due while stopped", async () => {
    const first = await stoppedServer();
    first.clock.advance(30 * HOUR);

    const again = server({ clock: first.clock });
    await again.guide.start();

    // The old guide serves until the new one is in.
    expect(again.runtime.state.guide).toEqual(first.runtime.state.guide);
    await again.downloadedAt(START + 30 * HOUR);
    expect(fake.guideRequests()).toHaveLength(2);
  });

  test("keeps the guide on disk when the download at the start fails", async () => {
    const first = await stoppedServer();
    first.clock.advance(30 * HOUR);
    fake.setGuideFailing(true);

    const again = server({ clock: first.clock });
    await again.guide.start();
    expect(await again.nextDownload()).toBe(START + 30 * HOUR + 5 * MINUTE);

    expect(again.events()).toContain("guide_download_failed");
    expect(fake.guideRequests()).toHaveLength(2);
    expect(again.runtime.state.guide).toEqual(first.runtime.state.guide);
    expect(await cached(again.cacheFile)).toEqual(first.runtime.state.guide);
  });

  test.each([
    ["is not JSON", "{ half a guide"],
    ["is not a guide", JSON.stringify({ downloadedAt: "yesterday" })],
    [
      "holds a programme that never ends",
      JSON.stringify({
        downloadedAt: START,
        programmes: {
          "4.1": [{ title: "Extra", subtitle: null, startsAt: 5, endsAt: 5 }],
        },
      }),
    ],
  ])("downloads the guide when the one on disk %s", async (_, contents) => {
    const { guide, runtime, events, cacheFile, downloadedAt } = server();
    await writeFile(cacheFile, contents);

    await guide.start();
    expect(runtime.state.guide).toBeNull();
    expect(events()).toContain("guide_cache_unreadable");
    await downloadedAt(START);

    expect(await cached(cacheFile)).toEqual(runtime.state.guide);
  });

  test("downloads the guide when the one on disk is from after what the clock reads", async () => {
    await stoppedServer();

    const again = server({ clock: new FakeClock(START - 48 * HOUR) });
    await again.guide.start();
    await again.downloadedAt(START - 48 * HOUR);

    expect(fake.guideRequests()).toHaveLength(2);
  });
});

describe("a download that fails", () => {
  test("keeps the guide it had, and tries again later", async () => {
    const {
      runtime,
      guide,
      clock,
      events,
      cacheFile,
      nextDownload,
      downloadedAt,
    } = server();
    await guide.start();
    await downloadedAt(START);
    const first = runtime.state.guide;
    const failed = START + 24 * HOUR;

    // Five minutes later, and ten after that.
    fake.setGuideFailing(true);
    clock.advance(24 * HOUR);
    expect(await nextDownload()).toBe(failed + 5 * MINUTE);
    expect(events()).toContain("guide_download_failed");
    expect(runtime.state.guide).toBe(first);
    expect(await cached(cacheFile)).toEqual(first);

    clock.advance(5 * MINUTE);
    expect(await nextDownload()).toBe(failed + 15 * MINUTE);
    expect(runtime.state.guide).toBe(first);

    // Back to once a day, counted from the download that worked.
    fake.setGuideFailing(false);
    clock.advance(10 * MINUTE);
    expect(await downloadedAt(failed + 15 * MINUTE)).toBe(
      failed + 15 * MINUTE + 24 * HOUR,
    );
    expect(fake.guideRequests().map((request) => request.status)).toEqual([
      200, 500, 500, 200,
    ]);

    // And the next failure waits five minutes again.
    fake.setGuideFailing(true);
    clock.advance(24 * HOUR);
    expect(await nextDownload()).toBe(failed + 20 * MINUTE + 24 * HOUR);
  });

  test("leaves every channel without titles when there was no guide, and tries again", async () => {
    const { runtime, guide, clock, cacheFile, nextDownload, downloadedAt } =
      server();
    fake.setGuideFailing(true);

    await guide.start();
    expect(await nextDownload()).toBe(START + 5 * MINUTE);
    expect(runtime.state.guide).toBeNull();
    expect(existsSync(cacheFile)).toBe(false);

    fake.setGuideFailing(false);
    clock.advance(5 * MINUTE);
    await downloadedAt(START + 5 * MINUTE);
  });

  test("is one where the device does not answer, and Silicondust is not asked", async () => {
    // Nothing listens on port 1.
    const { runtime, guide, events, nextDownload } = server({
      config: { deviceUrl: "http://127.0.0.1:1" },
    });

    await guide.start();
    expect(await nextDownload()).toBe(START + 5 * MINUTE);

    expect(events()).toContain("guide_download_failed");
    expect(fake.guideRequests()).toEqual([]);
    expect(runtime.state.guide).toBeNull();
  });

  test("still serves the guide when it cannot be kept on disk", async () => {
    // A file where the folder should be.
    const blocked = join(folder, "blocked");
    await writeFile(blocked, "");
    const { guide, events, downloadedAt } = server({
      config: { guideCacheDir: join(blocked, "guide") },
    });

    await guide.start();
    // The next download is a day away all the same.
    expect(await downloadedAt(START)).toBe(START + 24 * HOUR);

    expect(events()).toContain("guide_cache_not_written");
  });
});

describe("DeviceAuth", () => {
  test("is never logged and never written to the cache", async () => {
    const auths = [fake.deviceAuth];
    const first = server();
    await first.guide.start();
    await first.downloadedAt(START);

    // A download that the guide refuses, then one with a new DeviceAuth.
    fake.setGuideFailing(true);
    first.clock.advance(24 * HOUR);
    await first.nextDownload();
    fake.setGuideFailing(false);
    auths.push(fake.rotateDeviceAuth());
    first.clock.advance(5 * MINUTE);
    await first.downloadedAt(START + 24 * HOUR + 5 * MINUTE);
    await first.guide.stop();

    // A download that cannot connect, to an address that carries it.
    const again = server({
      clock: new FakeClock(START + 72 * HOUR),
      config: { guideUrl: "http://127.0.0.1:1/api/xmltv" },
    });
    await again.guide.start();
    await again.nextDownload();
    await again.guide.stop();

    const written = [
      ...first.lines,
      ...again.lines,
      await readFile(first.cacheFile, "utf8"),
    ].join("\n");
    expect(first.events()).toContain("guide_download_failed");
    expect(again.events()).toContain("guide_download_failed");
    for (const auth of auths) expect(written).not.toContain(auth);
    expect(written).not.toMatch(/DeviceAuth/i);
  });
});

describe("stop", () => {
  test("gives up a download in flight, and nothing of it is kept", async () => {
    const { runtime, guide, clock, events, cacheFile } = server();

    await guide.start();
    await guide.stop();

    expect(runtime.state.guide).toBeNull();
    expect(existsSync(cacheFile)).toBe(false);
    expect(clock.pending).toBe(0);
    // Stopping is not a failure.
    expect(events()).toEqual([]);
  });

  test("does not wait for a device that is not answering", async () => {
    const { guide } = server();
    fake.setUnresponsive(true);

    await guide.start();
    const began = performance.now();
    await guide.stop();

    expect(performance.now() - began).toBeLessThan(2000);
  });

  test("ends the wait for the next download", async () => {
    const { guide, clock, events, downloadedAt } = server();
    await guide.start();
    await downloadedAt(START);
    expect(clock.pending).toBe(1);

    await guide.stop();

    expect(clock.pending).toBe(0);
    expect(events()).not.toContain("guide_gave_up");
  });

  test("is safe when it was never started, and when called twice", async () => {
    const { guide } = server();

    await guide.stop();
    await guide.start();
    await guide.stop();
    await guide.stop();
  });

  test("leaves a guide that can be started again", async () => {
    const { runtime, guide, downloadedAt } = server();
    await guide.start();
    await guide.stop();
    expect(runtime.state.guide).toBeNull();

    await guide.start();
    await downloadedAt(START);
  });
});

describe("the whole server", () => {
  test("starts with the guide on its way, and keeps it in its own folder", async () => {
    const whole = await startTestServer({ clock: new FakeClock(START) });
    try {
      await vi.waitFor(() =>
        expect(whole.runtime.state.guide?.downloadedAt).toBe(START),
      );
      expect(whole.fake.guideRequests()).toEqual([
        { deviceAuth: whole.fake.deviceAuth, status: 200 },
      ]);
      const file = join(whole.config.guideCacheDir, GUIDE_CACHE_FILE);
      await vi.waitFor(() => expect(existsSync(file)).toBe(true));
      expect(whole.logs.join("\n")).not.toContain(whole.fake.deviceAuth);
    } finally {
      await whole.stop();
    }
  }, 120_000);
});
