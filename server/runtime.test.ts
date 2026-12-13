import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  createTunerState,
  heartbeat,
  leaveSession,
  releaseTuner,
  requestTuner,
  setHomeTuners,
  tickSessions,
  watchChannel,
  type SessionSettings,
} from "./core";
import { loadConfig } from "./config";
import {
  copyLogsTo,
  createRuntime,
  TICK_INTERVAL_MS,
  type Runtime,
  type ServerEvent,
} from "./runtime";
import { captureLog, type CapturedLog } from "./testing/capture-log";
import { FakeClock } from "./testing/fake-clock";

// The real sessions, with a way for one test to make a tick fail.
vi.mock("./core", async (importOriginal) => {
  const core = await importOriginal<typeof import("./core")>();
  return { ...core, tickSessions: vi.fn(core.tickSessions) };
});

/** The real durations: 10 seconds, 30 seconds, 2 hours and 60 seconds. */
const SETTINGS: SessionSettings = loadConfig({
  PASSCODE: "not used here",
  DEVICE_URL: "http://device.test",
}).sessions;
const START = Date.UTC(2026, 11, 8, 19, 0, 0);
const FIRST = "first-session-0001";
const SECOND = "second-session-002";

let clock: FakeClock;
let captured: CapturedLog;
let runtime: Runtime;
let events: ServerEvent[];

beforeEach(() => {
  clock = new FakeClock(START);
  captured = captureLog(clock);
  runtime = createRuntime({ clock, log: captured.log, sessions: SETTINGS });
  events = [];
  for (const type of ["viewers", "channel-empty", "availability"] as const) {
    runtime.events.on(type, (event) => events.push(event));
  }
});

/** How many sessions there are. */
const watching = (): number => runtime.state.sessions.sessions.size;

/** Takes a session away the way a leave will. */
function leave(sessionId: string): void {
  runtime.applySessions(leaveSession(runtime.state.sessions, sessionId));
}

/** Puts a session on a channel the way the watch route will. */
function watch(sessionId: string, channel: string): void {
  runtime.applySessions(
    watchChannel(runtime.state.sessions, sessionId, channel, clock.now()),
  );
}

/** Sends the heartbeats of a page that is open, for `ms`. */
function keepWatching(sessionId: string, ms: number, interacted = false): void {
  for (let sent = 0; sent < ms; sent += SETTINGS.heartbeatIntervalMs) {
    clock.advance(SETTINGS.heartbeatIntervalMs);
    runtime.applySessions(
      heartbeat(runtime.state.sessions, sessionId, interacted, clock.now()),
    );
  }
}

describe("the state", () => {
  test("starts with no channels, no guide, nobody watching and no tuners", () => {
    expect(runtime.state.channels).toEqual([]);
    expect(runtime.state.guide).toBeNull();
    expect(watching()).toBe(0);
    expect(runtime.state.tuners).toEqual(createTunerState(0));
  });

  test("set replaces the parts it is given and keeps the rest", () => {
    const before = runtime.state;
    const channels = [
      {
        number: "7.1",
        name: "WDTV",
        videoCodec: "MPEG2",
        hd: true,
      },
    ];
    const guide = { downloadedAt: START, programmes: {} };

    runtime.set({ channels });
    runtime.set({ guide });

    expect(runtime.state.channels).toBe(channels);
    expect(runtime.state.guide).toBe(guide);
    expect(runtime.state.sessions).toBe(before.sessions);
    expect(runtime.state.tuners).toBe(before.tuners);
    // What was read earlier is a picture of that moment, not changed in place.
    expect(before.channels).toEqual([]);
    expect(events).toEqual([]);
  });
});

describe("availability", () => {
  const take = (channel: string): void => {
    const { state } = requestTuner(runtime.state.tuners, channel, clock.now());
    runtime.set({ tuners: state });
  };

  test("is announced when the device's tuners become known", () => {
    runtime.set({ tuners: createTunerState(4) });
    expect(events).toEqual([
      { type: "availability", availability: { anyChannel: true } },
    ]);
  });

  test("is announced when the last tuner is taken and when one is freed", () => {
    runtime.set({ tuners: createTunerState(2) });
    events.length = 0;

    take("7.1");
    expect(events).toEqual([]);

    take("9.1");
    expect(events).toEqual([
      {
        type: "availability",
        availability: { anyChannel: false, joinable: ["7.1", "9.1"] },
      },
    ]);

    runtime.set({ tuners: releaseTuner(runtime.state.tuners, "7.1") });
    expect(events.at(-1)).toEqual({
      type: "availability",
      availability: { anyChannel: true },
    });
    expect(events).toHaveLength(2);
  });

  test("is announced when the channels that can be joined change", () => {
    runtime.set({ tuners: createTunerState(2) });
    take("7.1");
    events.length = 0;

    // Someone at home takes the other tuner (T4).
    runtime.set({
      tuners: setHomeTuners(runtime.state.tuners, [
        { resource: "tuner1", channel: "5.1" },
      ]),
    });

    expect(events).toEqual([
      {
        type: "availability",
        availability: { anyChannel: false, joinable: ["7.1"] },
      },
    ]);
  });

  test("is not announced by a change that leaves it as it was", () => {
    runtime.set({ tuners: createTunerState(4) });
    events.length = 0;

    take("7.1");
    runtime.set({ guide: { downloadedAt: START, programmes: {} } });
    runtime.set({ tuners: { ...runtime.state.tuners } });

    expect(events).toEqual([]);
  });
});

describe("sessions", () => {
  test("a step is stored and its effects are announced in order", () => {
    watch(FIRST, "7.1");
    watch(SECOND, "9.1");
    expect(watching()).toBe(2);
    expect(events).toEqual([
      { type: "viewers", viewers: { "7.1": 1 } },
      { type: "viewers", viewers: { "7.1": 1, "9.1": 1 } },
    ]);
    events.length = 0;

    leave(SECOND);

    expect(runtime.state.sessions.sessions.has(SECOND)).toBe(false);
    expect(events).toEqual([
      { type: "viewers", viewers: { "7.1": 1 } },
      { type: "channel-empty", channel: "9.1" },
    ]);
  });

  test("a listener sees the state the step left", () => {
    const seen: number[] = [];
    runtime.events.on("viewers", () => seen.push(watching()));

    watch(FIRST, "7.1");
    watch(SECOND, "7.1");

    expect(seen).toEqual([1, 2]);
  });
});

describe("events", () => {
  test("a listener hears only the type it asked for, until it stops", () => {
    const emptied: string[] = [];
    const stop = runtime.events.on("channel-empty", (event) =>
      emptied.push(event.channel),
    );

    watch(FIRST, "7.1");
    leave(FIRST);
    expect(emptied).toEqual(["7.1"]);

    stop();
    watch(FIRST, "9.1");
    leave(FIRST);
    expect(emptied).toEqual(["7.1"]);
  });

  test("an event announced by a listener is heard after the one it answers", () => {
    runtime.set({ tuners: createTunerState(1) });
    const heard: string[] = [];
    // The first listener frees the tuner of a channel that emptied, as the
    // watch route will, which announces what can be watched.
    runtime.events.on("channel-empty", ({ channel }) => {
      runtime.set({ tuners: releaseTuner(runtime.state.tuners, channel) });
    });
    for (const type of ["viewers", "channel-empty", "availability"] as const) {
      runtime.events.on(type, (event) => heard.push(event.type));
    }
    runtime.set({
      tuners: requestTuner(runtime.state.tuners, "7.1", clock.now()).state,
    });
    watch(FIRST, "7.1");
    heard.length = 0;

    leave(FIRST);

    expect(heard).toEqual(["viewers", "channel-empty", "availability"]);
  });

  test("events of one type are heard in the order they happened", () => {
    runtime.set({ tuners: createTunerState(1) });
    const heard: boolean[] = [];
    // The first listener answers "nothing is free" by freeing the tuner.
    runtime.events.on("availability", ({ availability }) => {
      if (availability.anyChannel) return;
      runtime.set({ tuners: releaseTuner(runtime.state.tuners, "7.1") });
    });
    runtime.events.on("availability", ({ availability }) =>
      heard.push(availability.anyChannel),
    );

    runtime.set({
      tuners: requestTuner(runtime.state.tuners, "7.1", clock.now()).state,
    });

    // The last one heard is how things are now.
    expect(heard).toEqual([false, true]);
  });

  test("a listener that fails is logged and the others still hear", () => {
    const heard: string[] = [];
    runtime.events.on("viewers", () => {
      throw new Error("a listener went wrong");
    });
    runtime.events.on("viewers", () => heard.push("after the failure"));

    watch(FIRST, "7.1");

    expect(heard).toEqual(["after the failure"]);
    expect(watching()).toBe(1);
    expect(captured.entries()).toEqual([
      expect.objectContaining({
        level: "error",
        event: "listener_failed",
        type: "viewers",
        error: expect.objectContaining({
          message: "a listener went wrong",
        }) as unknown,
      }),
    ]);
  });
});

describe("the clock tick", () => {
  test("does nothing until the runtime is started", () => {
    watch(FIRST, "7.1");
    clock.advance(SETTINGS.heartbeatTimeoutMs * 2);
    expect(watching()).toBe(1);
  });

  test("drops a session that went silent, and says its channel is empty", () => {
    runtime.start();
    watch(FIRST, "7.1");
    watch(SECOND, "7.1");
    events.length = 0;

    // The second page keeps sending heartbeats and the first one stops.
    keepWatching(SECOND, SETTINGS.heartbeatTimeoutMs);
    expect([...runtime.state.sessions.sessions.keys()]).toEqual([SECOND]);
    expect(events).toEqual([{ type: "viewers", viewers: { "7.1": 1 } }]);
    events.length = 0;

    clock.advance(SETTINGS.heartbeatTimeoutMs);
    expect(watching()).toBe(0);
    expect(events).toEqual([
      { type: "viewers", viewers: {} },
      { type: "channel-empty", channel: "7.1" },
    ]);
  });

  test('releases a session that did not answer "Still watching?"', () => {
    runtime.start();
    watch(FIRST, "7.1");
    events.length = 0;

    // Heartbeats keep coming, but nobody touches the page for 2 hours.
    keepWatching(FIRST, SETTINGS.idleTimeoutMs);
    expect(watching()).toBe(1);
    keepWatching(FIRST, SETTINGS.idleGraceMs - SETTINGS.heartbeatIntervalMs);
    expect(watching()).toBe(1);

    clock.advance(SETTINGS.heartbeatIntervalMs);
    expect(watching()).toBe(0);
    expect(events).toEqual([
      { type: "viewers", viewers: {} },
      { type: "channel-empty", channel: "7.1" },
    ]);
  });

  test("keeps a session whose viewer keeps interacting", () => {
    runtime.start();
    watch(FIRST, "7.1");
    keepWatching(FIRST, SETTINGS.idleTimeoutMs * 2, true);
    expect(watching()).toBe(1);
  });

  test("can be run at once, ahead of the clock", () => {
    watch(FIRST, "7.1");
    clock.advance(SETTINGS.heartbeatTimeoutMs);
    expect(watching()).toBe(1);

    runtime.tick();

    expect(watching()).toBe(0);
  });

  test("stops with the runtime, and starting twice ticks once", () => {
    runtime.start();
    runtime.start();
    expect(clock.pending).toBe(1);

    runtime.stop();
    expect(clock.pending).toBe(0);
    watch(FIRST, "7.1");
    clock.advance(SETTINGS.heartbeatTimeoutMs * 2);
    expect(watching()).toBe(1);

    runtime.stop();
    runtime.start();
    clock.advance(TICK_INTERVAL_MS);
    expect(watching()).toBe(0);
  });

  test("does not come back when a listener stops the runtime mid tick", () => {
    runtime.start();
    runtime.events.on("channel-empty", () => runtime.stop());
    watch(FIRST, "7.1");

    clock.advance(SETTINGS.heartbeatTimeoutMs);

    expect(watching()).toBe(0);
    expect(clock.pending).toBe(0);
  });

  test("ticks once a second when a listener stops and starts it mid tick", () => {
    runtime.start();
    runtime.events.on("channel-empty", () => {
      runtime.stop();
      runtime.start();
    });
    watch(FIRST, "7.1");

    clock.advance(SETTINGS.heartbeatTimeoutMs);
    expect(watching()).toBe(0);
    expect(clock.pending).toBe(1);

    runtime.stop();
    expect(clock.pending).toBe(0);
  });

  test("a tick that fails is logged, and the next one still runs", () => {
    runtime.start();
    watch(FIRST, "7.1");
    vi.mocked(tickSessions).mockImplementationOnce(() => {
      throw new Error("the tick went wrong");
    });

    clock.advance(TICK_INTERVAL_MS);
    expect(captured.entries()).toEqual([
      expect.objectContaining({ level: "error", event: "tick_failed" }),
    ]);

    clock.advance(SETTINGS.heartbeatTimeoutMs);
    expect(watching()).toBe(0);
    expect(captured.lines).toHaveLength(1);
  });
});

describe("the log", () => {
  let lines: string[];
  let log: CapturedLog["log"];
  beforeEach(() => ({ lines, log } = captured));
  const logged = (): unknown => captured.entries().at(-1);

  test("is one line of JSON with the clock's time, a level and the event", () => {
    log.info("listening", { url: "http://127.0.0.1:8080" });
    log.warn("guide_stale", { hours: 30 });
    log.error("tick_failed");

    expect(lines).toEqual([
      '{"time":"2026-12-08T19:00:00.000Z","level":"info","event":"listening","url":"http://127.0.0.1:8080"}',
      '{"time":"2026-12-08T19:00:00.000Z","level":"warn","event":"guide_stale","hours":30}',
      '{"time":"2026-12-08T19:00:00.000Z","level":"error","event":"tick_failed"}',
    ]);
  });

  test("spells an error out, with what caused it", () => {
    const error = new TypeError("fetch failed", {
      cause: new Error("connect ECONNREFUSED"),
    });
    log.error("device_unreachable", { error });

    expect(logged()).toMatchObject({
      error: {
        name: "TypeError",
        message: "fetch failed",
        stack: expect.stringContaining("TypeError: fetch failed") as unknown,
        cause: { name: "Error", message: "connect ECONNREFUSED" },
      },
    });
  });

  test("keeps an error's code, and the errors it gathers", () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED"), {
      code: "ECONNREFUSED",
    });
    log.error("device_unreachable", {
      error: new AggregateError([refused], "all addresses failed"),
    });

    expect(logged()).toMatchObject({
      error: {
        name: "AggregateError",
        errors: [{ message: "connect ECONNREFUSED", code: "ECONNREFUSED" }],
      },
    });
  });

  test("still writes a line when a field cannot be written", () => {
    const itself: Record<string, unknown> = {};
    itself.itself = itself;
    log.warn("odd", { itself });
    log.warn("odd", { big: 1n });

    expect(captured.entries()).toEqual([
      expect.objectContaining({ event: "odd", unloggable: true }),
      expect.objectContaining({ event: "odd", unloggable: true }),
    ]);
  });

  test("blanks a secret that is passed as a field", () => {
    log.info("careless", {
      passcode: "a passcode nobody should read",
      discover: { TunerCount: 4, DeviceAuth: "RedactedDeviceAuth000000" },
      headers: { Authorization: "Bearer hunter2", Accept: "*/*" },
    });

    expect(logged()).toMatchObject({
      passcode: "[redacted]",
      discover: { TunerCount: 4, DeviceAuth: "[redacted]" },
      headers: { Authorization: "[redacted]", Accept: "*/*" },
    });
  });

  test("blanks a secret inside an address or a message", () => {
    const error = new Error(
      "GET https://api.hdhomerun.com/api/xmltv?DeviceAuth=RedactedDeviceAuth000000 failed",
    );
    log.error("careless", {
      error,
      url: "/hls/7.1/index.m3u8?passcode=let%20me%20in&start=4",
      note: 'sent "Authorization: Bearer let%20me%20in" twice',
      urls: ["/events?passcode=hunter2"],
      // An address whose "?", "&" or "=" arrived percent-encoded.
      path: "/nothing%3Fpasscode=hunter2%26DeviceAuth%3Dhunter2",
    });

    const [line = ""] = lines;
    expect(line).not.toContain("RedactedDeviceAuth000000");
    expect(line).not.toContain("let%20me%20in");
    expect(line).not.toContain("hunter2");
    expect(logged()).toMatchObject({
      url: "/hls/7.1/index.m3u8?passcode=[redacted]&start=4",
      note: 'sent "Authorization: Bearer [redacted] twice',
      urls: ["/events?passcode=[redacted]"],
      path: "/nothing%3Fpasscode=[redacted]",
    });
  });

  test("gives a copy of each line, redacted the same way, until stopped", () => {
    const copied: unknown[] = [];
    const stop = copyLogsTo((...line) => copied.push(line));
    try {
      log.warn("careless", {
        url: "/events?passcode=hunter2",
        passcode: "hunter2",
        error: new Error("failed"),
      });
      log.info("listening", { version: null });
      stop();
      log.error("after");
    } finally {
      stop();
    }

    expect(JSON.stringify(copied)).not.toContain("hunter2");
    expect(copied).toEqual([
      [
        "warn",
        "careless",
        {
          url: "/events?passcode=[redacted]",
          passcode: "[redacted]",
          error: expect.objectContaining({
            name: "Error",
            message: "failed",
          }) as unknown,
        },
      ],
      ["info", "listening", { version: null }],
    ]);
  });

  test("still writes a line when its copy fails", () => {
    const stop = copyLogsTo(() => {
      throw new Error("monitoring is down");
    });
    try {
      log.warn("still_here");
    } finally {
      stop();
    }
    expect(lines).toHaveLength(1);
  });
});
