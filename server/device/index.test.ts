import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { loadConfig, type Config } from "../config";
import { filterLineup, type DeviceLineupEntry } from "../core";
import { createRuntime, type Runtime } from "../runtime";
import {
  ensureSamples,
  fixture,
  startFakeDevice,
  type FakeDevice,
} from "../testing";
import { captureLog, type CapturedLog } from "../testing/capture-log";
import { FakeClock } from "../testing/fake-clock";
import { startTestServer } from "../testing/harness";
import {
  createDevice,
  LINEUP_REFRESH_MS,
  tunerInUse,
  type Device,
  type DeviceTimeouts,
} from "./index";
import { createRegistry } from "./registry";

/**
 * What ticket 11's filter makes of the lineup ticket 1 captured. No channel
 * is written down in these tests: the ones they name are picked from it.
 */
const LINEUP = JSON.parse(fixture("lineup.json")) as DeviceLineupEntry[];
const WATCHABLE = filterLineup(LINEUP);
const shown = new Set(WATCHABLE.map((channel) => channel.number));
const HIDDEN = LINEUP.filter((entry) => !shown.has(entry.GuideNumber));
const [FIRST, SECOND] = WATCHABLE as [
  (typeof WATCHABLE)[number],
  (typeof WATCHABLE)[number],
];

let fake: FakeDevice;
let clock: FakeClock;
let captured: CapturedLog;
let runtime: Runtime;
let config: Config;
let device: Device;

beforeAll(() => ensureSamples(), 120_000);
beforeEach(async () => {
  fake = await startFakeDevice();
  clock = new FakeClock();
  captured = captureLog(clock);
  config = loadConfig({
    PASSCODE: "not used here",
    DEVICE_URL: fake.url,
    DEVICE_STREAM_URL: fake.streamUrl,
  });
  runtime = createRuntime({
    clock,
    log: captured.log,
    sessions: config.sessions,
  });
  device = deviceOf(config);
});
afterEach(async () => {
  await device.stop();
  await fake.stop();
});

/** For a device that is not going to answer, so the wait is short. */
const SHORT: DeviceTimeouts = { jsonMs: 40, streamMs: 100 };

/** Without `timeouts` it waits as long as the server does. */
function deviceOf(config: Config, timeouts?: Partial<DeviceTimeouts>): Device {
  return createDevice({ config, runtime, log: captured.log, timeouts });
}

/** Waits for what happens a moment after the clock is moved. */
const eventually = (check: () => void) =>
  vi.waitFor(check, { timeout: 10_000, interval: 10 });

const events = (name: string) =>
  captured.entries().filter((entry) => entry.event === name);

describe("the channels friends can watch", () => {
  test("the fixture has channels of both kinds, or these tests say nothing", () => {
    expect(WATCHABLE.length).toBeGreaterThan(2);
    expect(HIDDEN.length).toBeGreaterThan(0);
    expect(HIDDEN.some((entry) => entry.DRM)).toBe(true);
  });

  test("are the device's lineup through the filter, once started", async () => {
    expect(device.channels()).toEqual([]);

    await device.start();

    expect(device.channels()).toEqual(WATCHABLE);
    expect(device.channels()).toHaveLength(LINEUP.length - HIDDEN.length);
    expect(runtime.state.channels).toBe(device.channels());
    expect(events("lineup_read")).toEqual([
      expect.objectContaining({
        level: "info",
        channels: WATCHABLE.length,
        hidden: HIDDEN.length,
      }),
    ]);
  });

  test("a channel is looked up by its number", async () => {
    await device.start();

    for (const channel of WATCHABLE) {
      expect(device.channel(channel.number)).toEqual(channel);
    }
  });

  test("a hidden channel cannot be looked up", async () => {
    await device.start();

    for (const entry of HIDDEN) {
      expect(device.channel(entry.GuideNumber), entry.GuideNumber).toBeNull();
    }
  });

  test.each(["999.9", "", FIRST.name, `${FIRST.number} `])(
    "%j is no channel",
    async (number) => {
      await device.start();

      expect(device.channel(number)).toBeNull();
    },
  );

  test("the whole server starts with them", async () => {
    const server = await startTestServer();
    try {
      expect(server.runtime.state.channels).toEqual(WATCHABLE);
    } finally {
      await server.stop();
    }
  }, 120_000);
});

describe("keeping the channels fresh", () => {
  test("a channel that leaves the device's lineup leaves the list", async () => {
    await device.start();
    const before = device.channels();

    fake.removeChannel(SECOND.number);
    clock.advance(LINEUP_REFRESH_MS);

    await eventually(() => expect(device.channel(SECOND.number)).toBeNull());
    expect(device.channels()).toEqual(
      WATCHABLE.filter((channel) => channel !== SECOND),
    );
    expect(device.channels()).not.toBe(before);
    expect(device.channel(FIRST.number)).toEqual(FIRST);
    expect(events("lineup_changed")).toEqual([
      expect.objectContaining({
        channels: WATCHABLE.length - 1,
        hidden: HIDDEN.length,
        added: [],
        removed: [SECOND.number],
      }),
    ]);
  });

  test("a channel that comes back is listed again", async () => {
    fake.removeChannel(SECOND.number);
    await device.start();
    expect(device.channel(SECOND.number)).toBeNull();

    fake.reset();
    clock.advance(LINEUP_REFRESH_MS);

    await eventually(() => expect(device.channels()).toEqual(WATCHABLE));
    expect(events("lineup_changed")).toEqual([
      expect.objectContaining({ added: [SECOND.number], removed: [] }),
    ]);
  });

  test("the lineup is not read again before its time", async () => {
    await device.start();
    fake.removeChannel(SECOND.number);

    clock.advance(LINEUP_REFRESH_MS - 1);

    // The read is still waiting for its moment.
    expect(clock.pending).toBe(1);
    clock.advance(1);
    expect(clock.pending).toBe(0);
    await eventually(() => expect(device.channel(SECOND.number)).toBeNull());
  });

  test("a lineup that has not changed keeps the same list and logs nothing", async () => {
    await device.start();
    const before = device.channels();

    clock.advance(LINEUP_REFRESH_MS);
    // The next read is set only once this one is back.
    await eventually(() => expect(clock.pending).toBe(1));

    expect(device.channels()).toBe(before);
    expect(events("lineup_changed")).toEqual([]);
  });

  test("a device that lists no channel any more keeps the list it had", async () => {
    await device.start();
    for (const channel of WATCHABLE) fake.removeChannel(channel.number);

    clock.advance(LINEUP_REFRESH_MS);

    await eventually(() =>
      expect(events("lineup_empty")).toMatchObject([{ level: "warn" }]),
    );
    expect(device.channels()).toEqual(WATCHABLE);
    expect(events("lineup_changed")).toEqual([]);

    // Its channels are back, all but one.
    fake.reset();
    fake.removeChannel(SECOND.number);
    await eventually(() => expect(clock.pending).toBe(1));
    clock.advance(LINEUP_REFRESH_MS);

    await eventually(() => expect(device.channel(SECOND.number)).toBeNull());
    expect(device.channels()).toHaveLength(WATCHABLE.length - 1);
  });

  test("a device with no channel yet starts with none, and lists them once it has them", async () => {
    for (const channel of WATCHABLE) fake.removeChannel(channel.number);

    await device.start();

    expect(device.channels()).toEqual([]);
    expect(events("lineup_read")).toMatchObject([
      { channels: 0, hidden: HIDDEN.length },
    ]);

    fake.reset();
    clock.advance(LINEUP_REFRESH_MS);

    await eventually(() => expect(device.channels()).toEqual(WATCHABLE));
  });

  test("a read that fails keeps the list, and the next one is still made", async () => {
    await device.start();
    // The device is off for a while, and comes back with a channel fewer.
    const ports = {
      port: Number(new URL(fake.url).port),
      streamPort: Number(new URL(fake.streamUrl).port),
    };
    await fake.stop();

    clock.advance(LINEUP_REFRESH_MS);

    await eventually(() =>
      expect(events("lineup_refresh_failed")).toMatchObject([
        { level: "warn", error: { code: "unreachable" } },
      ]),
    );
    expect(device.channels()).toEqual(WATCHABLE);

    fake = await startFakeDevice(ports);
    fake.removeChannel(SECOND.number);
    await eventually(() => expect(clock.pending).toBe(1));
    clock.advance(LINEUP_REFRESH_MS);

    await eventually(() => expect(device.channel(SECOND.number)).toBeNull());
    expect(events("lineup_refresh_failed")).toHaveLength(1);
  });
});

describe("while the device scans for channels", () => {
  test("the lineup is left alone until the scan is over", async () => {
    // The fake device never scans, so the registry is asked directly.
    let scanning = false;
    let lineup = LINEUP;
    const stopped = new AbortController();
    const registry = createRegistry({
      readLineup: () => Promise.resolve(lineup),
      isScanning: () => Promise.resolve(scanning),
      runtime,
      log: captured.log,
      signal: stopped.signal,
    });
    await registry.start();
    expect(registry.channels()).toEqual(WATCHABLE);

    try {
      // Half way through a scan the device lists only what it has found.
      scanning = true;
      lineup = LINEUP.slice(0, 3);
      clock.advance(LINEUP_REFRESH_MS);

      await eventually(() =>
        expect(events("lineup_scan_in_progress")).toHaveLength(1),
      );
      expect(registry.channels()).toEqual(WATCHABLE);
      expect(events("lineup_changed")).toEqual([]);

      scanning = false;
      lineup = LINEUP.filter((entry) => entry.GuideNumber !== SECOND.number);
      await eventually(() => expect(clock.pending).toBe(1));
      clock.advance(LINEUP_REFRESH_MS);

      await eventually(() =>
        expect(registry.channel(SECOND.number)).toBeNull(),
      );
      expect(registry.channels()).toHaveLength(WATCHABLE.length - 1);
    } finally {
      stopped.abort();
    }
    expect(clock.pending).toBe(0);
  });

  test("the device is asked whether it is scanning before each later read", async () => {
    await device.start();
    const before = device.channels();

    // lineup_status.json goes unanswered, so the read cannot be trusted.
    const ports = {
      port: Number(new URL(fake.url).port),
      streamPort: Number(new URL(fake.streamUrl).port),
    };
    await fake.stop();
    clock.advance(LINEUP_REFRESH_MS);

    await eventually(() =>
      expect(events("lineup_refresh_failed")).toHaveLength(1),
    );
    expect(JSON.stringify(events("lineup_refresh_failed"))).toContain(
      "did not answer lineup_status.json",
    );
    expect(device.channels()).toBe(before);
    fake = await startFakeDevice(ports);
  });
});

describe("starting and stopping", () => {
  test("a device that cannot be reached fails the start and leaves nothing running", async () => {
    await fake.stop();

    await expect(device.start()).rejects.toMatchObject({
      name: "DeviceError",
      code: "unreachable",
    });
    expect(clock.pending).toBe(0);
    expect(device.channels()).toEqual([]);
  });

  test("a device that says nothing fails the start instead of hanging", async () => {
    fake.setUnresponsive(true);
    device = deviceOf(config, SHORT);

    await expect(device.start()).rejects.toMatchObject({
      name: "DeviceError",
      code: "unreachable",
    });
    expect(clock.pending).toBe(0);
  });

  test("stopping ends the reads, and can be asked twice or before a start", async () => {
    await deviceOf(config).stop();
    await device.start();
    expect(clock.pending).toBe(1);

    await device.stop();
    await device.stop();

    expect(clock.pending).toBe(0);
    // What it read stays for whatever is still answering a page.
    expect(device.channels()).toEqual(WATCHABLE);
  });

  test("stopping during a read ends it quietly and sets no other", async () => {
    await device.start();
    fake.setUnresponsive(true);
    clock.advance(LINEUP_REFRESH_MS);
    expect(clock.pending).toBe(0);

    await device.stop();
    // Long enough for the read that was ended to have said so.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(clock.pending).toBe(0);
    expect(events("lineup_refresh_failed")).toEqual([]);
  });

  test("stopping during the first read fails the start and sets no other", async () => {
    fake.setUnresponsive(true);
    const starting = expect(device.start()).rejects.toMatchObject({
      name: "AbortError",
    });

    await device.stop();

    await starting;
    expect(clock.pending).toBe(0);
  });

  test("stopping closes every stream still open", async () => {
    await device.start();
    const stream = await device.openStream(FIRST.number);
    expect(fake.tuners().filter(tunerInUse)).toHaveLength(1);

    await device.stop();

    await eventually(() => expect(fake.tuners().some(tunerInUse)).toBe(false));
    stream.close();
  });
});

describe("the rest of what is asked of the device", () => {
  test("a channel's stream opens, with the tuner the device gave it", async () => {
    await device.start();

    const stream = await device.openStream(FIRST.number);

    try {
      expect(stream.response.status).toBe(200);
      expect(fake.tuners().filter(tunerInUse)).toEqual([
        expect.objectContaining({
          Resource: stream.resource,
          VctNumber: FIRST.number,
        }),
      ]);
    } finally {
      stream.close();
    }
  });

  test("a hidden channel's stream is refused, and the device is never asked", async () => {
    await device.start();
    // Were the device asked, it would hold a tuner until it had answered.
    fake.setTiming({ tuneMs: 300, noSignalMs: 300, protectedMs: 300 });

    for (const entry of HIDDEN) {
      await expect(device.openStream(entry.GuideNumber)).rejects.toMatchObject({
        name: "TuneError",
        code: "tune_failed",
        status: null,
      });
      expect(fake.tuners().some(tunerInUse)).toBe(false);
    }
  });

  test("a channel that has left the lineup is refused the same way", async () => {
    fake.removeChannel(SECOND.number);
    await device.start();

    await expect(device.openStream(SECOND.number)).rejects.toMatchObject({
      name: "TuneError",
      code: "tune_failed",
      status: null,
    });
  });

  test("no stream opens before the lineup has been read", async () => {
    await expect(device.openStream(FIRST.number)).rejects.toMatchObject({
      name: "TuneError",
      code: "tune_failed",
    });
  });
});
