// The whole home server in one test: the real `startServer` against the fake
// HDHomeRun, on a clock the test moves by hand.
//
//     let server: TestServer;
//     beforeAll(async () => {
//       server = await startTestServer();
//     }, 120_000);
//     afterAll(() => server.stop());
//
//     const response = await server.fetch(routes.channels);
//     server.fake.useAtHome("5.1");
//     server.clock.advance(2 * 60 * 60 * 1000);
//
// The fake device's own controls are in `README.md`. The first start on a
// machine makes the sample streams, hence the timeout.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { passcodeHeaders, type ChannelNumber } from "@discord-tv/shared";
import { loadConfig, type Config } from "../config";
import { startServer, type RunningServer } from "../index";
import { captureLog } from "./capture-log";
import { FakeClock } from "./fake-clock";
import { startFakeDevice, type FakeDevice } from "./fake-device";

/** Spelled so that a mistake in how it is encoded or logged shows. */
export const TEST_PASSCODE = "let me in & watch? 100%";

/**
 * The test settings, by their names in the environment: the fake's three
 * addresses, the x264 encoder, the HLS files and the guide cache in `folder`,
 * `http://site.test` as the site's origin and `TEST_PASSCODE`.
 */
export const testSettings = (
  fake: FakeDevice,
  folder: string,
): Record<string, string> => ({
  PASSCODE: TEST_PASSCODE,
  DEVICE_URL: fake.url,
  DEVICE_STREAM_URL: fake.streamUrl,
  GUIDE_URL: fake.guideUrl,
  SITE_ORIGIN: "http://site.test",
  ENCODER: "x264",
  HLS_DIR: join(folder, "hls"),
  GUIDE_CACHE_DIR: join(folder, "guide"),
});

export interface TestServer extends RunningServer {
  fake: FakeDevice;
  clock: FakeClock;
  config: Config;
  /** Every line logged so far, as written. */
  logs: string[];
  /** The same lines, read back. */
  logEntries: () => Record<string, unknown>[];
  /**
   * Asks the server as the page does: from the site's origin, with the
   * passcode in the header. `passcode: null` sends none.
   *
   * @param path An address on the server, such as `routes.channels`.
   */
  fetch: (
    path: string,
    init?: RequestInit & { passcode?: string | null },
  ) => Promise<Response>;
}

/**
 * @param options.config Settings that differ from the test defaults: the
 *   fake's addresses, a free port, folders of its own, the x264 encoder.
 */
export async function startTestServer(
  options: { config?: Partial<Config>; clock?: FakeClock } = {},
): Promise<TestServer> {
  const clock = options.clock ?? new FakeClock();
  const { log, lines: logs, entries: logEntries } = captureLog(clock);
  // The fake first: if it cannot start, there is nothing yet to clean up.
  const fake = await startFakeDevice();
  const folder = await mkdtemp(join(tmpdir(), "discord-tv-test-"));
  const config: Config = {
    ...loadConfig(testSettings(fake, folder)),
    port: 0,
    ...options.config,
  };
  const cleanUp = async (): Promise<void> => {
    await fake.stop();
    await rm(folder, { recursive: true, force: true });
  };

  let server: RunningServer;
  try {
    server = await startServer({ config, clock, log });
  } catch (error) {
    await cleanUp();
    throw error;
  }

  return {
    ...server,
    fake,
    clock,
    config,
    logs,
    logEntries,
    fetch: (path, { passcode = config.passcode, ...init } = {}) => {
      const headers = new Headers(init.headers);
      headers.set("Origin", config.siteOrigin);
      if (passcode !== null && !headers.has("Authorization")) {
        headers.set("Authorization", passcodeHeaders(passcode).Authorization);
      }
      return fetch(`${server.url}${path}`, { ...init, headers });
    },
    stop: async () => {
      await server.stop();
      await cleanUp();
    },
  };
}

/**
 * A test server that puts a channel on in about 3 seconds rather than 6:
 * segments of one second, unless `options.config` says otherwise.
 */
export const startQuickServer = (
  options: Parameters<typeof startTestServer>[0] = {},
): Promise<TestServer> =>
  startTestServer({
    ...options,
    config: { segmentSeconds: 1, ...options.config },
  });

/**
 * The device's channels whose sample starts soonest, as the server lists
 * them: the MPEG-2 ones, which play the sample with two audio tracks. No
 * test writes a channel down.
 */
export const quickChannels = (server: TestServer): ChannelNumber[] =>
  server.runtime.state.channels
    .filter((channel) => channel.videoCodec === "MPEG2")
    .map((channel) => channel.number);
