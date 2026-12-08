import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { HOUR } from "@discord-tv/shared/fixtures";
import { DOWNLOAD_EVERY_MS, RETRY_AFTER_MS, type Guide } from "../core";
import { createDevice } from "../device";
import { createRuntime } from "../runtime";
import { captureLog } from "../testing/capture-log";
import { FakeClock } from "../testing/fake-clock";
import { startTestServer, type TestServer } from "../testing/harness";
import { CACHE_FILE, createGuide } from "./index";

/** When the fake's guide was downloaded, so its programmes are on now. */
const GUIDE_TIME = Date.UTC(2026, 11, 8, 5, 44);
const WAIT = { timeout: 10_000 };

let folder: string;
let servers: TestServer[];

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "discord-tv-guide-"));
  servers = [];
});

afterEach(async () => {
  await Promise.all(servers.map((server) => server.stop()));
  await rm(folder, { recursive: true, force: true });
});

/** A server on a clock that starts at `at`, keeping its guide in `folder`. */
async function start(at = GUIDE_TIME, config = {}): Promise<TestServer> {
  const server = await startTestServer({
    clock: new FakeClock(at),
    config: { guideCacheDir: folder, ...config },
  });
  servers.push(server);
  return server;
}

const guideOf = (server: TestServer): Guide | null =>
  server.runtime.state.guide;

const waitForDownloads = (server: TestServer, count: number): Promise<void> =>
  vi.waitFor(() => {
    expect(server.fake.guideRequests()).toHaveLength(count);
  }, WAIT);

/** Waits for the server to settle, for a test that nothing happens. */
const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 300));

const cacheText = (): Promise<string> =>
  readFile(join(folder, CACHE_FILE), "utf8");

/** The time the guide in use was downloaded, once one is. */
const downloadedAt = async (server: TestServer): Promise<number> => {
  await vi.waitFor(() => expect(guideOf(server)).not.toBeNull(), WAIT);
  return guideOf(server)?.downloadedAt ?? 0;
};

describe("the first start", () => {
  test("downloads the guide with the device's DeviceAuth, and keeps it", async () => {
    const server = await start();
    expect(await downloadedAt(server)).toBe(GUIDE_TIME);
    expect(server.fake.guideRequests()).toEqual([
      { deviceAuth: server.fake.deviceAuth, status: 200 },
    ]);

    const guide = guideOf(server);
    expect(Object.keys(guide?.programmes ?? {}).length).toBeGreaterThan(0);

    // The cache is written, and DeviceAuth is in neither it nor the log.
    await vi.waitFor(async () => {
      expect(JSON.parse(await cacheText())).toMatchObject({
        guide: JSON.parse(JSON.stringify(guide)) as unknown,
      });
    }, WAIT);
    expect(await cacheText()).not.toContain(server.fake.deviceAuth);
    expect(server.logs.join("\n")).not.toContain(server.fake.deviceAuth);
    expect(server.logs.join("\n")).toContain('"event":"guide_downloaded"');
  });
});

describe("the daily download", () => {
  test("comes 20 to 28 hours later, with a fresh DeviceAuth", async () => {
    const server = await start();
    await downloadedAt(server);
    const fresh = server.fake.rotateDeviceAuth();
    server.fake.setGuideTime(
      new Date(GUIDE_TIME + DOWNLOAD_EVERY_MS.max).toISOString(),
    );

    server.clock.advance(DOWNLOAD_EVERY_MS.min - 1);
    await settle();
    expect(server.fake.guideRequests()).toHaveLength(1);

    server.clock.advance(DOWNLOAD_EVERY_MS.max - DOWNLOAD_EVERY_MS.min);
    await waitForDownloads(server, 2);
    expect(server.fake.guideRequests()[1]).toEqual({
      deviceAuth: fresh,
      status: 200,
    });
    await vi.waitFor(() => {
      expect(guideOf(server)?.downloadedAt).toBeGreaterThanOrEqual(
        GUIDE_TIME + DOWNLOAD_EVERY_MS.min,
      );
    }, WAIT);
    expect(guideOf(server)?.downloadedAt).toBeLessThanOrEqual(
      GUIDE_TIME + DOWNLOAD_EVERY_MS.max,
    );
    expect(server.logs.join("\n")).not.toContain(fresh);
  });

  test("one that fails keeps the guide and tries again later", async () => {
    const server = await start();
    await downloadedAt(server);
    const kept = guideOf(server);
    const cached = await vi.waitFor(cacheText, WAIT);

    server.fake.setGuideFailing(true);
    server.clock.advance(DOWNLOAD_EVERY_MS.max);
    await waitForDownloads(server, 2);
    expect(server.fake.guideRequests()[1]?.status).toBe(500);
    await vi.waitFor(() => {
      expect(server.logs.join("\n")).toContain(
        '"event":"guide_download_failed"',
      );
    }, WAIT);
    expect(guideOf(server)).toBe(kept);
    expect(await cacheText()).toBe(cached);

    // The wait doubles after each failure in a row.
    server.clock.advance(RETRY_AFTER_MS.first);
    await waitForDownloads(server, 3);
    await vi.waitFor(() => {
      expect(
        server.logs.filter((line) => line.includes("guide_download_failed")),
      ).toHaveLength(2);
    }, WAIT);
    server.clock.advance(RETRY_AFTER_MS.first);
    await settle();
    expect(server.fake.guideRequests()).toHaveLength(3);

    server.fake.setGuideFailing(false);
    server.clock.advance(RETRY_AFTER_MS.first);
    await waitForDownloads(server, 4);
    await vi.waitFor(() => expect(guideOf(server)).not.toBe(kept), WAIT);
    expect(server.logs.join("\n")).not.toContain(server.fake.deviceAuth);
  });

  test("without a guide to keep, every channel is without titles until one arrives", async () => {
    // Nothing answers on port 9 of this machine.
    const server = await start(GUIDE_TIME, {
      guideUrl: "http://127.0.0.1:9/api/xmltv",
    });
    await vi.waitFor(() => {
      expect(server.logs.join("\n")).toContain(
        '"event":"guide_download_failed"',
      );
    }, WAIT);
    expect(guideOf(server)).toBeNull();
    expect(server.logs.join("\n")).not.toContain(server.fake.deviceAuth);
  });
});

test("an empty guide is a failed download, and the guide is kept", async () => {
  const empty = createServer((_, res) => {
    res.writeHead(200, { "Content-Type": "application/xml" });
    res.end('<?xml version="1.0"?><tv source-info-name="HDHomeRun"></tv>');
  });
  empty.listen(0, "127.0.0.1");
  await once(empty, "listening");
  const { port } = empty.address() as AddressInfo;
  try {
    const first = await start();
    await downloadedAt(first);
    await vi.waitFor(cacheText, WAIT);
    const cached = await cacheText();
    await first.stop();

    const second = await start(GUIDE_TIME + DOWNLOAD_EVERY_MS.max, {
      guideUrl: `http://127.0.0.1:${port}/api/xmltv`,
    });
    await vi.waitFor(() => {
      expect(second.logs.join("\n")).toContain(
        '"event":"guide_download_failed"',
      );
    }, WAIT);
    expect(guideOf(second)?.downloadedAt).toBe(GUIDE_TIME);
    expect(await cacheText()).toBe(cached);
  } finally {
    empty.close();
  }
});

describe("a restart", () => {
  test("uses the cache, and does not download while it is fresh", async () => {
    const first = await start();
    await downloadedAt(first);
    await vi.waitFor(cacheText, WAIT);
    const guide = guideOf(first);
    await first.stop();

    const second = await start(GUIDE_TIME + HOUR);
    // `start` has read the cache before the server listens.
    expect(guideOf(second)).toEqual(guide);
    await settle();
    expect(second.fake.guideRequests()).toEqual([]);

    // It is due when it was due before the restart.
    second.clock.advance(DOWNLOAD_EVERY_MS.max - HOUR);
    await waitForDownloads(second, 1);
  });

  test("with a cache that is due downloads at once", async () => {
    const first = await start();
    await downloadedAt(first);
    await vi.waitFor(cacheText, WAIT);
    await first.stop();

    const later = GUIDE_TIME + DOWNLOAD_EVERY_MS.max;
    const second = await start(later);
    // The old guide is used until the new one arrives.
    expect(guideOf(second)?.downloadedAt).toBe(GUIDE_TIME);
    await waitForDownloads(second, 1);
    await vi.waitFor(() => {
      expect(guideOf(second)?.downloadedAt).toBe(later);
    }, WAIT);
  });

  test("with a cache it cannot read downloads at once", async () => {
    await writeFile(join(folder, CACHE_FILE), "{ not json");
    const server = await start();
    expect(server.logs.join("\n")).toContain(
      '"event":"guide_cache_unreadable"',
    );
    expect(await downloadedAt(server)).toBe(GUIDE_TIME);
  });
});

test("stop is safe before start and twice, and ends the schedule", async () => {
  const server = await start();
  await downloadedAt(server);
  await vi.waitFor(cacheText, WAIT);

  const clock = new FakeClock(GUIDE_TIME + HOUR);
  const { log } = captureLog(clock);
  const runtime = createRuntime({
    clock,
    log,
    sessions: server.config.sessions,
  });
  const deps = { config: server.config, runtime, log };
  const guide = createGuide({ ...deps, device: createDevice(deps) });
  await guide.stop();
  await guide.stop();

  await guide.start();
  expect(runtime.state.guide).toEqual(guideOf(server));
  expect(clock.pending).toBe(1);
  await guide.stop();
  expect(clock.pending).toBe(0);

  // Started again at once, it picks up where it was.
  await guide.start();
  expect(clock.pending).toBe(1);
  await guide.stop();
});

test("a start right after a stop that ended a download still downloads", async () => {
  const server = await start();
  const clock = new FakeClock(GUIDE_TIME);
  const { log } = captureLog(clock);
  const runtime = createRuntime({
    clock,
    log,
    sessions: server.config.sessions,
  });
  // A folder of its own, with no cache in it, so that it downloads at once.
  const config = { ...server.config, guideCacheDir: join(folder, "other") };
  const deps = { config, runtime, log };
  const guide = createGuide({ ...deps, device: createDevice(deps) });

  await guide.start();
  const stopping = guide.stop();
  await guide.start();
  await stopping;
  await vi.waitFor(() => expect(runtime.state.guide).not.toBeNull(), WAIT);
  expect(clock.pending).toBe(1);
  await guide.stop();
});
