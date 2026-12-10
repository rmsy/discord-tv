import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
import { CACHE_FILE, createGuide, logosFolder } from "./index";
import {
  LOGO_TIMEOUT_MS,
  MANIFEST_FILE,
  readKeptLogos,
  writeKeptLogos,
} from "./logos";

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

/** The fake's guide names four logos. One of them shows nothing. */
const LOGO_PATHS = [
  "/channels/US19616.png",
  "/channels/US91694.png",
  "/channels/US20371.png",
  "/channels/US82682.png",
];

/**
 * Waits for every logo of the fake's guide to have been fetched once: five
 * channels then have one, and the one that shows nothing has failed.
 */
const logosFetched = (server: TestServer): Promise<void> =>
  vi.waitFor(() => {
    expect(server.fake.logoRequests().toSorted()).toEqual(
      LOGO_PATHS.toSorted(),
    );
    expect(Object.keys(guideOf(server)?.logos ?? {})).toHaveLength(5);
    expect(server.logs.join("\n")).toContain('"event":"logo_download_failed"');
  }, WAIT);

/** Waits for the server to settle, for a test that nothing happens. */
const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 300));

const cacheText = (): Promise<string> =>
  readFile(join(folder, CACHE_FILE), "utf8");

/** The copies of logos on disk, leaving out any being written. */
const copiesOnDisk = async (): Promise<string[]> =>
  (await readdir(logosFolder(folder)))
    .filter((file) => file.endsWith(".png"))
    .toSorted();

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
    // Which logos have a copy is kept with the copies, not in the cache.
    const { downloadedAt: at, programmes } = guide ?? {};
    await vi.waitFor(async () => {
      expect(JSON.parse(await cacheText())).toMatchObject({
        guide: JSON.parse(
          JSON.stringify({ downloadedAt: at, programmes }),
        ) as unknown,
        icons: { "4.1": `${server.fake.url}/channels/US19616.png` },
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
    await logosFetched(server);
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
    await logosFetched(first);
    await vi.waitFor(cacheText, WAIT);
    const guide = guideOf(first);
    await first.stop();

    const second = await start(GUIDE_TIME + HOUR);
    // `start` has read the cache and the logos kept before the server listens.
    expect(guideOf(second)).toEqual(guide);
    await settle();
    expect(second.fake.guideRequests()).toEqual([]);
    // The copies on disk are used. (The cached guide names the first
    // server's fake, so not even the logo without a copy reaches this one.)
    expect(second.fake.logoRequests()).toEqual([]);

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
  await logosFetched(server);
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

describe("the logos (D33)", () => {
  test("are fetched and kept beside the guide, and after the next download each is checked or tried again", async () => {
    const server = await start();
    await downloadedAt(server);
    await logosFetched(server);
    const logos = guideOf(server)?.logos ?? {};
    // 4.1 and 104.1 share an id in the guide, and so share a logo.
    expect(logos["4.1"]).toEqual(logos["104.1"]);
    expect(logos["2.1"]).toBeUndefined();
    const ids = new Set(Object.values(logos).map(({ id }) => id));
    expect(ids.size).toBe(3);
    for (const id of ids) {
      expect(await readFile(join(logosFolder(folder), `${id}.png`))).toEqual(
        await readFile(
          new URL(
            `../testing/fixtures/device/logos/${id.split("-")[0]}.png`,
            import.meta.url,
          ),
        ),
      );
    }

    server.clock.advance(DOWNLOAD_EVERY_MS.max);
    await waitForDownloads(server, 2);
    await vi.waitFor(() => {
      expect(server.fake.logoRequests()).toHaveLength(8);
    }, WAIT);
    expect(server.fake.logoRequests().slice(4).toSorted()).toEqual(
      LOGO_PATHS.toSorted(),
    );
    await settle();
    expect(server.fake.logoRequests()).toHaveLength(8);
    // None changed.
    expect(guideOf(server)?.logos).toEqual(logos);
  });

  test("one that changed replaces its copy after the next download, and the old picture is deleted", async () => {
    const server = await start();
    await logosFetched(server);
    const before = guideOf(server)?.logos ?? {};
    const old = before["4.1"]?.id ?? "";

    // Silicondust gives 4.1's logo a new, dark picture.
    server.fake.setLogo("US19616", "US91694");
    server.clock.advance(DOWNLOAD_EVERY_MS.max);
    await waitForDownloads(server, 2);
    await vi.waitFor(() => {
      expect(guideOf(server)?.logos?.["4.1"]?.id).not.toBe(old);
    }, WAIT);
    const after = guideOf(server)?.logos ?? {};
    expect(after["4.1"]).toEqual({
      id: expect.stringMatching(/^US19616-/) as string,
      dark: true,
    });
    expect(after["104.1"]).toEqual(after["4.1"]);
    expect(after["11.2"]).toEqual(before["11.2"]);

    await vi.waitFor(async () => {
      expect(await readdir(logosFolder(folder))).not.toContain(`${old}.png`);
    }, WAIT);
    expect(await readdir(logosFolder(folder))).toContain(
      `${after["4.1"]?.id}.png`,
    );
    const listed = await readKeptLogos(logosFolder(folder));
    expect([...listed.values()].map(({ id }) => id)).not.toContain(old);
  });

  test("a check that fails keeps the copy", async () => {
    const server = await start();
    await logosFetched(server);
    const logos = guideOf(server)?.logos;
    await settle();
    const files = await copiesOnDisk();

    server.fake.setLogo("US19616", null);
    server.clock.advance(DOWNLOAD_EVERY_MS.max);
    await waitForDownloads(server, 2);
    await vi.waitFor(() => {
      expect(server.fake.logoRequests()).toHaveLength(8);
    }, WAIT);
    await settle();
    expect(server.logs.join("\n")).toContain("the logo answered 404");
    expect(guideOf(server)?.logos).toEqual(logos);
    expect(await copiesOnDisk()).toEqual(files);
  });

  test("the copies and list entries the guide no longer names are removed", async () => {
    // Left from an older guide: a logo it named, and a copy a stop left
    // half written.
    const stale = "http://127.0.0.1:9/channels/US1.png";
    await writeKeptLogos(
      logosFolder(folder),
      new Map([[stale, { id: "US1-0123456789", dark: false }]]),
    );
    for (const file of ["US1-0123456789.png", "US2-0123456789.png.partial"]) {
      await writeFile(join(logosFolder(folder), file), "png");
    }

    const server = await start();
    await logosFetched(server);
    const logos = guideOf(server)?.logos ?? {};
    const ids = [...new Set(Object.values(logos).map(({ id }) => id))];
    await vi.waitFor(async () => {
      expect((await readdir(logosFolder(folder))).toSorted()).toEqual(
        [...ids.map((id) => `${id}.png`), MANIFEST_FILE].toSorted(),
      );
    }, WAIT);
    expect(
      [...(await readKeptLogos(logosFolder(folder))).keys()].toSorted(),
    ).toEqual(
      LOGO_PATHS.filter((path) => !path.includes("US20371"))
        .map((path) => `${server.fake.url}${path}`)
        .toSorted(),
    );
  });

  test("never hold up the guide, come one at a time, and stop with the server", async () => {
    const png = await readFile(
      new URL("../testing/fixtures/device/logos/US19616.png", import.meta.url),
    );
    const asked: string[] = [];
    let open = 0;
    let most = 0;
    /** Answers the slow logo, once it has been asked for. */
    const slow: { release?: () => void } = {};
    const silicondust = createServer((req, res) => {
      const path = req.url ?? "";
      if (path.startsWith("/api/xmltv")) {
        const icon = (name: string) =>
          `<icon src="${origin}/channels/${name}.png"/>`;
        res.end(
          `<tv>${[
            `<channel id="a"><lcn>7.1</lcn>${icon("slow")}</channel>`,
            `<channel id="b"><lcn>8.1</lcn>${icon("broken")}</channel>`,
            `<channel id="c"><lcn>9.1</lcn>${icon("good")}</channel>`,
            `<channel id="d"><lcn>10.1</lcn><icon src="https://example.com/channels/x.png"/></channel>`,
          ].join(
            "",
          )}<programme start="20261208050000 +0000" stop="20261208060000 +0000" channel="a"><title>Show</title></programme></tv>`,
        );
        return;
      }
      asked.push(path);
      open += 1;
      most = Math.max(most, open);
      res.on("close", () => (open -= 1));
      const answer = (status: number) => {
        res.writeHead(status, { "Content-Type": "image/png" });
        res.end(status === 200 ? png : undefined);
      };
      if (path === "/channels/slow.png") slow.release = () => answer(200);
      else answer(path === "/channels/good.png" ? 200 : 500);
    });
    silicondust.listen(0, "127.0.0.1");
    await once(silicondust, "listening");
    const { port } = silicondust.address() as AddressInfo;
    const origin = `http://127.0.0.1:${port}`;
    const server = await start(GUIDE_TIME, {
      guideUrl: `${origin}/api/xmltv`,
    });
    try {
      // The guide is in use while the first logo is still on its way.
      await vi.waitFor(
        () => expect(asked).toEqual(["/channels/slow.png"]),
        WAIT,
      );
      expect(guideOf(server)?.programmes["7.1"]).toHaveLength(1);
      expect(guideOf(server)?.logos).toEqual({});
      await settle();
      expect(asked).toEqual(["/channels/slow.png"]);

      slow.release?.();
      await vi.waitFor(() => {
        expect(Object.keys(guideOf(server)?.logos ?? {})).toEqual([
          "7.1",
          "9.1",
        ]);
      }, WAIT);
      expect(asked).toEqual([
        "/channels/slow.png",
        "/channels/broken.png",
        "/channels/good.png",
      ]);
      expect(most).toBe(1);
      expect(server.logs.join("\n")).toContain("the logo answered 500");
      expect(server.logs.join("\n")).not.toContain("example.com");

      // One that never answers does not keep the server from stopping. At a
      // start, each logo without a copy is fetched again.
      await server.stop();
      await rm(logosFolder(folder), { recursive: true });
      const restarted = await start(GUIDE_TIME + HOUR, {
        guideUrl: `${origin}/api/xmltv`,
        guideCacheDir: folder,
      });
      await vi.waitFor(
        () => expect(asked.at(-1)).toBe("/channels/slow.png"),
        WAIT,
      );
      const stopping = Date.now();
      await restarted.stop();
      expect(Date.now() - stopping).toBeLessThan(LOGO_TIMEOUT_MS / 3);
    } finally {
      silicondust.closeAllConnections();
      silicondust.close();
    }
  });
});
