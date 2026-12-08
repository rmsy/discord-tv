import type { Availability } from "@discord-tv/shared";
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
import {
  createTunerState,
  filterLineup,
  releaseTuner,
  requestTuner,
  tunerOpened,
  type DeviceLineupEntry,
  type DeviceTunerStatus,
  type HomeTuner,
  type TunerSlot,
} from "../core";
import { createRuntime, type Runtime } from "../runtime";
import {
  ensureSamples,
  fixture,
  startFakeDevice,
  type FakeDevice,
} from "../testing";
import { captureLog, type CapturedLog } from "../testing/capture-log";
import { FakeClock } from "../testing/fake-clock";
import {
  createDevice,
  tunerInUse,
  type Device,
  type DeviceStream,
  type DeviceTimeouts,
} from "./index";
import {
  createPoller,
  homeTunersOf,
  STATUS_POLL_MS,
  type Poller,
} from "./poller";

/**
 * No channel is written down in these tests: the ones they name are picked
 * from the lineup ticket 1 captured, or from its captures of `status.json`.
 */
const WATCHABLE = filterLineup(
  JSON.parse(fixture("lineup.json")) as DeviceLineupEntry[],
);
const [FIRST, SECOND, THIRD] = WATCHABLE.map((channel) => channel.number) as [
  string,
  string,
  string,
];

const statusFixture = (name: string): DeviceTunerStatus[] =>
  JSON.parse(fixture(name)) as DeviceTunerStatus[];

describe("telling the tuners at home from the server's own", () => {
  /** One tuner in use, as the device reports it. */
  const [TEMPLATE] = statusFixture("status-one-in-use.json").filter(
    tunerInUse,
  ) as [DeviceTunerStatus];
  const SERVER_IP = "192.0.2.10";
  const PHONE_IP = "192.0.2.20";

  const tuner = (
    Resource: string,
    VctNumber: string,
    TargetIP: string,
  ): DeviceTunerStatus => ({ ...TEMPLATE, Resource, VctNumber, TargetIP });
  const slot = (channel: string, resource: string | null): TunerSlot => ({
    channel,
    resource,
    requestedAt: 0,
  });
  const home = (resource: string, channel: string | null): HomeTuner => ({
    resource,
    channel,
  });
  const NOBODY = new Set<string>();

  test("an idle device has nobody at home", () => {
    const status = statusFixture("status-idle.json");

    expect(status.length).toBeGreaterThan(0);
    expect(homeTunersOf(status, { slots: [], home: [] }, NOBODY)).toEqual([]);
  });

  test("a tuner in use that the server holds no slot for is someone at home", () => {
    const status = statusFixture("status-app-viewer.json");
    const [app] = status.filter(tunerInUse) as [DeviceTunerStatus];

    expect(homeTunersOf(status, { slots: [], home: [] }, NOBODY)).toEqual([
      home(app.Resource, app.VctNumber ?? null),
    ]);
  });

  test("every tuner can be in use at home, whatever address its viewer has", () => {
    for (const name of ["status-all-in-use.json", "status-ipv6-client.json"]) {
      const status = statusFixture(name);
      const used = status.filter(tunerInUse);

      expect(used.length, name).toBeGreaterThan(1);
      expect(
        homeTunersOf(status, { slots: [], home: [] }, NOBODY),
        name,
      ).toEqual(
        used.map(({ Resource, VctNumber }) =>
          home(Resource, VctNumber ?? null),
        ),
      );
    }
  });

  test("a tuner tuned by frequency is in use at home, on no channel", () => {
    const status = statusFixture("status-empty-frequency-attempt.json");
    const [byFrequency] = status.filter(tunerInUse) as [DeviceTunerStatus];

    expect(byFrequency.VctNumber).toBeUndefined();
    expect(homeTunersOf(status, { slots: [], home: [] }, NOBODY)).toEqual([
      home(byFrequency.Resource, null),
    ]);
  });

  test("a tuner a slot names is the server's own", () => {
    const status = [
      { Resource: "tuner0" },
      tuner("tuner1", FIRST, SERVER_IP),
      tuner("tuner2", SECOND, PHONE_IP),
    ];

    expect(
      homeTunersOf(
        status,
        { slots: [slot(FIRST, "tuner1")], home: [] },
        NOBODY,
      ),
    ).toEqual([home("tuner2", SECOND)]);
  });

  test("the name decides, not the channel: someone at home can be on a channel the server has on", () => {
    const status = [
      tuner("tuner0", FIRST, PHONE_IP),
      tuner("tuner1", FIRST, SERVER_IP),
    ];

    expect(
      homeTunersOf(
        status,
        { slots: [slot(FIRST, "tuner1")], home: [] },
        NOBODY,
      ),
    ).toEqual([home("tuner0", FIRST)]);
  });

  test("a request the device has not answered has a tuner already, with no name yet", () => {
    // Ticket 1's capture of that moment: the app on one tuner, and the
    // server's request for another channel a second old.
    const status = statusFixture("status-just-tuned.json");
    const [app, attempt] = status.filter(tunerInUse) as [
      DeviceTunerStatus,
      DeviceTunerStatus,
    ];
    const asked = slot(attempt.VctNumber ?? "", null);

    expect(homeTunersOf(status, { slots: [asked], home: [] }, NOBODY)).toEqual([
      home(app.Resource, app.VctNumber ?? null),
    ]);
  });

  test("a request waiting takes one tuner on its channel, not every one", () => {
    const status = [
      tuner("tuner0", FIRST, PHONE_IP),
      tuner("tuner1", FIRST, PHONE_IP),
    ];

    expect(
      homeTunersOf(status, { slots: [slot(FIRST, null)], home: [] }, NOBODY),
    ).toHaveLength(1);
  });

  test("a request waiting takes no tuner that is on another channel", () => {
    const status = [tuner("tuner0", SECOND, PHONE_IP)];

    expect(
      homeTunersOf(status, { slots: [slot(FIRST, null)], home: [] }, NOBODY),
    ).toEqual([home("tuner0", SECOND)]);
  });

  test.each([
    ["first", "tuner0", "tuner1"],
    ["last", "tuner1", "tuner0"],
  ])(
    "where two fit, the one at the server's address is its own, listed %s",
    (_, own, atHome) => {
      const status = [
        tuner(own, FIRST, SERVER_IP),
        tuner(atHome, FIRST, PHONE_IP),
      ].sort((a, b) => a.Resource.localeCompare(b.Resource));

      expect(
        homeTunersOf(
          status,
          { slots: [slot(FIRST, null)], home: [] },
          new Set([SERVER_IP]),
        ),
      ).toEqual([home(atHome, FIRST)]);
    },
  );

  test("where two fit, one already known at home stays there, whatever its address", () => {
    const status = [
      tuner("tuner0", FIRST, SERVER_IP),
      tuner("tuner1", FIRST, SERVER_IP),
    ];

    for (const known of ["tuner0", "tuner1"]) {
      expect(
        homeTunersOf(
          status,
          { slots: [slot(FIRST, null)], home: [home(known, FIRST)] },
          new Set([SERVER_IP]),
        ),
      ).toEqual([home(known, FIRST)]);
    }
  });

  test.each([
    ["at another address", PHONE_IP],
    ["at the server's own address", SERVER_IP],
  ])(
    "a tuner already known at home, %s, is not taken for a request the device has given no tuner yet",
    (_, address) => {
      const status = [tuner("tuner0", FIRST, address)];

      expect(
        homeTunersOf(
          status,
          { slots: [slot(FIRST, null)], home: [home("tuner0", FIRST)] },
          new Set([SERVER_IP]),
        ),
      ).toEqual([home("tuner0", FIRST)]);
    },
  );
});

describe("the poller, on the fake device", () => {
  let fake: FakeDevice;
  let clock: FakeClock;
  let captured: CapturedLog;
  let runtime: Runtime;
  let config: Config;
  let device: Device;
  let poller: Poller;
  let announced: Availability[];
  /** How many tasks wait on the clock that are not the poller's. */
  let others: number;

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
    device = createDevice({ config, runtime, log: captured.log });
    // As `server/index.ts` does before it starts the poller.
    await device.start();
    others = clock.pending;
    const { TunerCount } = await device.discover();
    runtime.set({ tuners: createTunerState(TunerCount) });
    announced = [];
    runtime.events.on("availability", ({ availability }) =>
      announced.push(availability),
    );
    poller = pollerOf(device);
  });
  afterEach(async () => {
    poller.stop();
    await device.stop();
    await fake.stop();
  });

  const pollerOf = (device: Device): Poller =>
    createPoller({ config, runtime, log: captured.log, device });

  const eventually = (check: () => void) =>
    vi.waitFor(check, { timeout: 10_000, interval: 5 });

  const events = (name: string) =>
    captured.entries().filter((entry) => entry.event === name);

  const atHome = (): readonly HomeTuner[] => runtime.state.tuners.home;

  /**
   * The poller waits on the clock only between one reading and the next. So
   * a task of its own waiting means the reading is over, and none means one
   * is on its way or it has stopped.
   */
  const waiting = (): number => clock.pending - others;
  const untilRead = () => eventually(() => expect(waiting()).toBe(1));

  /** One more reading of `status.json`, from start to finish. */
  const readAgain = async (): Promise<void> => {
    await untilRead();
    clock.advance(STATUS_POLL_MS);
    await untilRead();
  };

  /** As many as it takes for a tuner newly in use at home to be believed. */
  const readTwice = async (): Promise<void> => {
    await readAgain();
    await readAgain();
  };

  /** Takes a tuner as the watch route will: asks, opens, records its name. */
  const watch = async (channel: string): Promise<DeviceStream> => {
    ask(channel);
    const stream = await device.openStream(channel);
    runtime.set({
      tuners: tunerOpened(runtime.state.tuners, channel, stream.resource ?? ""),
    });
    return stream;
  };

  /** The allocator's part of a request: a slot with no tuner name yet. */
  const ask = (channel: string): void => {
    const { state, decision } = requestTuner(
      runtime.state.tuners,
      channel,
      clock.now(),
    );
    expect(decision).toEqual({ kind: "start" });
    runtime.set({ tuners: state });
  };

  /**
   * A device whose `status.json` arrives only when the test lets it, to
   * stand between the moment the device answers and the moment the poller
   * hears. Answers before number `from` are not held.
   */
  const heldBack = (from = 1) => {
    let release = (): void => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const slow: Device & { asked: number; answered: number } = {
      ...device,
      asked: 0,
      /** How many answers the device has given, let through or not. */
      answered: 0,
      status: async () => {
        slow.asked += 1;
        const number = slow.asked;
        const status = await device.status();
        slow.answered += 1;
        if (number >= from) await held;
        return status;
      },
    };
    /** `release` lets the answers through, from then on. */
    return { device: slow, release: () => release() };
  };

  /**
   * A request the device takes a minute to answer: it has a tuner at once,
   * and the server does not know which. Call what it returns to give up.
   */
  const askUnanswered = (channel: string): (() => Promise<void>) => {
    fake.setTiming({ tuneMs: 60_000 });
    const givenUp = new AbortController();
    ask(channel);
    const opening = device
      .openStream(channel, { signal: givenUp.signal })
      .catch(() => null);
    return async () => {
      givenUp.abort();
      await opening;
    };
  };

  /** Long enough for an answer that is not wanted any more to arrive. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  test("reads at once when started, and believes a tuner at home the second time it sees it", async () => {
    const tuner = fake.useAtHome(FIRST);

    poller.start();
    await untilRead();
    // Once is not enough to go on.
    expect(atHome()).toEqual([]);

    await readAgain();
    expect(atHome()).toEqual([{ resource: tuner, channel: FIRST }]);
  });

  test("sees a tuner taken at home, and sees it freed at once", async () => {
    poller.start();
    await untilRead();
    expect(atHome()).toEqual([]);

    const first = fake.useAtHome(FIRST);
    await readAgain();
    expect(atHome()).toEqual([]);
    await readAgain();
    expect(atHome()).toEqual([{ resource: first, channel: FIRST }]);

    const second = fake.useAtHome(SECOND);
    await readTwice();
    expect(atHome()).toHaveLength(2);
    expect(atHome()).toContainEqual({ resource: second, channel: SECOND });

    fake.releaseAtHome(first);
    await readAgain();
    expect(atHome()).toEqual([{ resource: second, channel: SECOND }]);

    fake.releaseAtHome(second);
    await readAgain();
    expect(atHome()).toEqual([]);
  });

  test("someone at home who changes channel stays on their tuner", async () => {
    const tuner = fake.useAtHome(FIRST);
    poller.start();
    await untilRead();
    await readAgain();

    fake.releaseAtHome(tuner);
    fake.useAtHome(SECOND, { tuner: Number(tuner.replace("tuner", "")) });
    await readAgain();

    expect(atHome()).toEqual([{ resource: tuner, channel: SECOND }]);
  });

  test("a reading that changes nothing leaves the state as it is, and logs nothing", async () => {
    fake.useAtHome(FIRST);
    poller.start();
    await untilRead();
    await readAgain();
    const before = runtime.state.tuners;

    await readTwice();

    expect(runtime.state.tuners).toBe(before);
    expect(events("home_tuners_changed")).toHaveLength(1);
  });

  test("the server's own stream is not someone at home", async () => {
    const stream = await watch(FIRST);
    const tuner = fake.useAtHome(SECOND);

    poller.start();
    await untilRead();
    await readAgain();

    expect(stream.resource).not.toBe(tuner);
    expect(atHome()).toEqual([{ resource: tuner, channel: SECOND }]);
  });

  test("someone at home on a channel the server has on is still seen", async () => {
    await watch(FIRST);
    const tuner = fake.useAtHome(FIRST);

    poller.start();
    await untilRead();
    await readAgain();

    expect(atHome()).toEqual([{ resource: tuner, channel: FIRST }]);
  });

  test("a request the device has not answered yet is the server's own", async () => {
    const giveUp = askUnanswered(FIRST);
    // The device has put a tuner on it, and has not said which.
    await eventually(() =>
      expect(fake.tuners().filter(tunerInUse)).toHaveLength(1),
    );
    expect(runtime.state.tuners.slots[0]?.resource).toBeNull();

    poller.start();
    await untilRead();
    await readTwice();
    expect(atHome()).toEqual([]);

    await giveUp();
  });

  test("someone at home who opens the same channel in that moment is told from the request", async () => {
    // The server's address shows on a stream of its own.
    await watch(SECOND);
    poller.start();
    await untilRead();

    // On the lowest tuner, so that it is the first one that fits.
    const tuner = fake.useAtHome(FIRST, { tuner: 0 });
    const giveUp = askUnanswered(FIRST);
    await eventually(() =>
      expect(fake.tuners().filter(tunerInUse)).toHaveLength(3),
    );
    await readTwice();

    expect(atHome()).toEqual([{ resource: tuner, channel: FIRST }]);

    await giveUp();
  });

  test("someone at home is not taken for a request the device then refuses", async () => {
    const tuner = fake.useAtHome(FIRST);
    poller.start();
    await untilRead();
    await readAgain();
    expect(atHome()).toEqual([{ resource: tuner, channel: FIRST }]);

    // The slot is there, and the device has no tuner on it for the server.
    ask(FIRST);
    await readAgain();

    expect(atHome()).toEqual([{ resource: tuner, channel: FIRST }]);
  });

  test("a tuner taken at home, with no other left, is announced, and so is one freed", async () => {
    await watch(FIRST);
    poller.start();
    await untilRead();
    const { tunerCount } = runtime.state.tuners;
    expect(tunerCount).toBeGreaterThan(2);
    const rest = WATCHABLE.slice(1, tunerCount).map(
      (channel) => channel.number,
    );

    // While a tuner is left, nothing has changed for a page.
    const taken = rest.slice(1).map((channel) => fake.useAtHome(channel));
    await readTwice();
    expect(atHome()).toHaveLength(tunerCount - 2);
    expect(announced).toEqual([]);

    const last = fake.useAtHome(rest[0] ?? "");
    await readTwice();
    expect(announced).toEqual([{ anyChannel: false, joinable: [FIRST] }]);

    fake.releaseAtHome(taken[0] ?? "");
    await readAgain();
    expect(announced).toEqual([
      { anyChannel: false, joinable: [FIRST] },
      { anyChannel: true },
    ]);
    expect(atHome()).toContainEqual({ resource: last, channel: rest[0] });
  });

  test("with every tuner taken at home, nothing can be watched", async () => {
    const { tunerCount } = runtime.state.tuners;
    WATCHABLE.slice(0, tunerCount).forEach((channel) =>
      fake.useAtHome(channel.number),
    );

    poller.start();
    await untilRead();
    await readAgain();

    expect(announced).toEqual([{ anyChannel: false, joinable: [] }]);
  });

  test("a tuner the server freed while the device was answering is not taken for one at home", async () => {
    const stream = await watch(FIRST);
    const slow = heldBack();
    poller = pollerOf(slow.device);
    poller.start();
    await eventually(() => expect(slow.device.answered).toBe(1));

    // The device answered while the server held the tuner. Its answer
    // shows it in use, and arrives after the server let it go.
    stream.close();
    runtime.set({ tuners: releaseTuner(runtime.state.tuners, FIRST) });
    slow.release();
    await untilRead();
    expect(atHome()).toEqual([]);

    await readTwice();
    expect(atHome()).toEqual([]);
    expect(events("home_tuners_changed")).toEqual([]);
  });

  test("a tuner the server has let go, and the device has not yet, is not taken for one at home", async () => {
    const stream = await watch(FIRST);
    poller.start();
    await untilRead();

    // The slot goes first. The device shows the tuner for a moment more.
    runtime.set({ tuners: releaseTuner(runtime.state.tuners, FIRST) });
    await readAgain();
    expect(atHome()).toEqual([]);

    stream.close();
    await readTwice();
    expect(atHome()).toEqual([]);
    expect(events("home_tuners_changed")).toEqual([]);
  });

  test("the next reading waits for the one before it, however long that takes", async () => {
    const slow = heldBack();
    poller = pollerOf(slow.device);
    poller.start();
    await eventually(() => expect(slow.device.asked).toBe(1));

    clock.advance(STATUS_POLL_MS * 10);
    expect(waiting()).toBe(0);
    expect(slow.device.asked).toBe(1);

    slow.release();
    await untilRead();
    clock.advance(STATUS_POLL_MS - 1);
    expect(slow.device.asked).toBe(1);
    clock.advance(1);
    expect(slow.device.asked).toBe(2);
  });

  describe("when the device does not answer", () => {
    // Long enough that an answer that does come is never taken for none.
    const SHORT: DeviceTimeouts = { jsonMs: 250, streamMs: 250 };

    beforeEach(async () => {
      await device.stop();
      device = createDevice({
        config,
        runtime,
        log: captured.log,
        timeouts: SHORT,
      });
      await device.start();
      others = clock.pending;
      poller = pollerOf(device);
    });

    test("what was known stays, it is logged once, and the next answer is believed", async () => {
      const tuner = fake.useAtHome(FIRST);
      poller.start();
      await untilRead();
      await readAgain();
      expect(atHome()).toEqual([{ resource: tuner, channel: FIRST }]);

      fake.setUnresponsive(true);
      await readTwice();
      expect(atHome()).toEqual([{ resource: tuner, channel: FIRST }]);
      expect(events("status_poll_failed")).toEqual([
        expect.objectContaining({
          level: "warn",
          error: expect.objectContaining({ code: "unreachable" }) as unknown,
        }),
      ]);
      expect(events("status_poll_recovered")).toEqual([]);

      fake.setUnresponsive(false);
      fake.releaseAtHome(tuner);
      await readAgain();
      expect(atHome()).toEqual([]);
      expect(events("status_poll_recovered")).toHaveLength(1);

      // A second time is said again.
      fake.setUnresponsive(true);
      await readAgain();
      expect(events("status_poll_failed")).toHaveLength(2);
    });

    test("started again, it says nothing of a failure the run before reported", async () => {
      fake.setUnresponsive(true);
      poller.start();
      await untilRead();
      expect(events("status_poll_failed")).toHaveLength(1);

      poller.stop();
      fake.setUnresponsive(false);
      poller.start();
      await untilRead();

      expect(events("status_poll_recovered")).toEqual([]);
    });
  });

  test("the log names tuners and channels, never who is at home", async () => {
    const tuner = fake.useAtHome(FIRST, { targetIp: "198.51.100.7" });
    poller.start();
    await untilRead();
    await readAgain();

    expect(events("home_tuners_changed")).toEqual([
      expect.objectContaining({
        level: "info",
        home: [{ resource: tuner, channel: FIRST }],
      }),
    ]);
    expect(captured.lines.join("\n")).not.toContain("198.51.100.7");
  });

  describe("stopping and starting", () => {
    test("stopping before starting is safe", () => {
      expect(() => poller.stop()).not.toThrow();
      expect(waiting()).toBe(0);
    });

    test("once stopped, the device is not read again", async () => {
      fake.useAtHome(FIRST);
      poller.start();
      await untilRead();

      poller.stop();
      expect(waiting()).toBe(0);
      clock.advance(STATUS_POLL_MS * 5);
      await settle();

      expect(atHome()).toEqual([]);
      expect(waiting()).toBe(0);
    });

    test("an answer on its way when stopped changes nothing, and nothing is read after it", async () => {
      fake.useAtHome(FIRST);
      // The second reading is the one that would be believed.
      const slow = heldBack(2);
      poller = pollerOf(slow.device);
      poller.start();
      await untilRead();
      clock.advance(STATUS_POLL_MS);
      await eventually(() => expect(slow.device.answered).toBe(2));

      poller.stop();
      slow.release();
      await settle();

      expect(atHome()).toEqual([]);
      expect(waiting()).toBe(0);
      expect(events("home_tuners_changed")).toEqual([]);
    });

    test("a device that stops under a reading is not logged as failing", async () => {
      // The request stays on its way until the device client ends it.
      fake.setUnresponsive(true);
      poller.start();
      await new Promise((resolve) => setTimeout(resolve, 20));

      // The order `server/index.ts` stops them in.
      poller.stop();
      await device.stop();
      await settle();

      expect(events("status_poll_failed")).toEqual([]);
      expect(clock.pending).toBe(0);
    });

    test("starting twice keeps one schedule", async () => {
      const slow = heldBack();
      slow.release();
      poller = pollerOf(slow.device);

      poller.start();
      poller.start();
      await untilRead();
      expect(slow.device.asked).toBe(1);

      clock.advance(STATUS_POLL_MS);
      await untilRead();
      expect(slow.device.asked).toBe(2);
    });

    test("it can be started again, and an old reading does not come back", async () => {
      const slow = heldBack();
      poller = pollerOf(slow.device);
      poller.start();
      await eventually(() => expect(slow.device.answered).toBe(1));

      // Stopped and started with the first reading still on its way.
      poller.stop();
      poller.start();
      await eventually(() => expect(slow.device.answered).toBe(2));
      slow.release();
      await untilRead();

      // One schedule, not one for each start.
      expect(waiting()).toBe(1);
      await readAgain();
      expect(slow.device.asked).toBe(3);
    });

    test("started again, it does not go on what the run before saw", async () => {
      const tuner = fake.useAtHome(THIRD);
      poller.start();
      await untilRead();

      poller.stop();
      poller.start();
      await untilRead();
      // However long it was stopped, this is the first sight again.
      expect(atHome()).toEqual([]);

      await readAgain();
      expect(atHome()).toEqual([{ resource: tuner, channel: THIRD }]);
    });
  });
});
