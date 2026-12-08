import {
  errorStatus,
  pushedEventSchema,
  routes,
  withPasscodeQuery,
  type ChannelNumber,
} from "@discord-tv/shared";
import { Hono } from "hono";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import {
  createTunerState,
  leaveSession,
  releaseTuner,
  requestTuner,
  watchChannel,
} from "../core";
import { loadConfig } from "../config";
import { STATUS_POLL_MS } from "../device/poller";
import { createRuntime } from "../runtime";
import { ensureSamples } from "../testing";
import { captureLog } from "../testing/capture-log";
import { FakeClock } from "../testing/fake-clock";
import {
  startTestServer,
  TEST_PASSCODE,
  type TestServer,
} from "../testing/harness";
import type { ServerContext } from "./app";
import { createEventsRoute, KEEP_ALIVE_MS } from "./events";

/** One page's event stream, read one server-sent event at a time. */
interface OpenStream {
  response: Response;
  /** The next thing sent, as sent: an event's lines, or a comment's. */
  raw: () => Promise<string>;
  /** The next event's data, read as JSON. Comments on the way are skipped. */
  event: () => Promise<unknown>;
  /** Closes the connection, as a page that goes away does. */
  close: () => Promise<void>;
}

const open: OpenStream[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((stream) => stream.close()));
});

function reading(response: Response): OpenStream {
  if (!response.body) throw new Error("The answer has no body");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let unread = "";
  const stream: OpenStream = {
    // Kept, so that the connection stays open for as long as the test reads.
    response,
    raw: async () => {
      for (;;) {
        const end = unread.indexOf("\n\n");
        if (end !== -1) {
          const sent = unread.slice(0, end);
          unread = unread.slice(end + 2);
          // Whatever it is, it never counts the tuners or says who watches.
          expect(sent).not.toMatch(/tuner|session|\d+\.\d+\.\d+\.\d+/i);
          return sent;
        }
        const { done, value } = await reader.read();
        if (done) throw new Error("The stream ended");
        unread += value;
      }
    },
    event: async () => {
      for (;;) {
        const sent = await stream.raw();
        if (sent.startsWith(":")) continue;
        // No event name, no id: one line of data and nothing else.
        expect(sent).toMatch(/^data: .*$/);
        const event = JSON.parse(sent.slice("data: ".length)) as unknown;
        // One of the contract's events and nothing more: the schema drops
        // what it does not name, so equal means there was nothing else.
        expect(pushedEventSchema.parse(event)).toEqual(event);
        return event;
      }
    },
    // A stream the server ended has nothing left to close.
    close: () => reader.cancel().catch(() => {}),
  };
  open.push(stream);
  return stream;
}

let sessions = 0;
/** A session id nobody else has. */
const someone = (): string =>
  `session-${String((sessions += 1)).padStart(8, "0")}`;

describe("the event stream, on the whole server", () => {
  let server: TestServer;
  let channels: ChannelNumber[];
  let tunerCount: number;
  // The first start on a machine makes the sample streams.
  beforeAll(() => ensureSamples(), 120_000);
  // A server for each test, so that none sees the viewers, the tuners or a
  // reading of the device that another left behind.
  beforeEach(async () => {
    server = await startTestServer();
    channels = server.runtime.state.channels.map((channel) => channel.number);
    ({ tunerCount } = server.runtime.state.tuners);
    // Or these tests say nothing.
    expect(tunerCount).toBeGreaterThan(1);
    expect(channels.length).toBeGreaterThan(tunerCount);
  });
  afterEach(() => server.stop());

  /** A page opening its stream, as the site's origin with the passcode. */
  const connect = async (): Promise<OpenStream> => {
    const response = await server.fetch(routes.events);
    expect(response.status).toBe(200);
    return reading(response);
  };

  /** Someone starts watching, or changes channel, as the watch route does it. */
  const watch = (id: string, channel: ChannelNumber): void => {
    const { runtime } = server;
    runtime.applySessions(
      watchChannel(runtime.state.sessions, id, channel, runtime.clock.now()),
    );
  };
  const leave = (id: string): void => {
    const { runtime } = server;
    runtime.applySessions(leaveSession(runtime.state.sessions, id));
  };

  /**
   * The next event, with the clock moved one reading of the device's status
   * at a time until it comes. One move is not always enough: the poller
   * reads again only once its last reading is over, and believes a tuner
   * taken at home the second time it sees it.
   */
  const afterReading = async (stream: OpenStream): Promise<unknown> => {
    let pushed = false;
    const event = stream.event().finally(() => (pushed = true));
    while (!pushed) {
      server.clock.advance(STATUS_POLL_MS);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return event;
  };

  /** The server takes a tuner for a channel, as the watch route will. */
  const serverTakes = (channel: ChannelNumber): void => {
    const { runtime } = server;
    const { state } = requestTuner(
      runtime.state.tuners,
      channel,
      runtime.clock.now(),
    );
    runtime.set({ tuners: state });
  };

  test("is a server-sent event stream that the site may read", async () => {
    const { response } = await connect();

    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      server.config.siteOrigin,
    );
  });

  test("opens with the passcode in the query alone, as a page's EventSource sends it", async () => {
    const response = await server.fetch(
      withPasscodeQuery(routes.events, TEST_PASSCODE),
      { passcode: null },
    );
    const stream = reading(response);

    expect(response.status).toBe(200);
    expect(await stream.event()).toMatchObject({ type: "snapshot" });
  });

  test.each([
    ["no passcode", null],
    ["a wrong passcode", "not the passcode"],
  ])("is refused with %s, and sends nothing", async (_, passcode) => {
    const response = await server.fetch(routes.events, { passcode });

    expect(response.status).toBe(errorStatus.unauthorized);
    expect(response.headers.get("Content-Type")).not.toContain("event-stream");
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  test("starts with a snapshot: who is watching and what can be watched", async () => {
    const [first, second] = [channels[0] ?? "", channels[1] ?? ""];
    expect(await (await connect()).event()).toEqual({
      type: "snapshot",
      viewers: {},
      availability: { anyChannel: true },
    });

    const [a, b, c] = [someone(), someone(), someone()];
    watch(a, first);
    watch(b, first);
    watch(c, second);

    expect(await (await connect()).event()).toEqual({
      type: "snapshot",
      viewers: { [first]: 2, [second]: 1 },
      availability: { anyChannel: true },
    });
  });

  test("pushes the counts when someone starts watching, changes channel or leaves", async () => {
    const [first, second] = [channels[0] ?? "", channels[1] ?? ""];
    const stream = await connect();
    await stream.event();
    const [a, b, c] = [someone(), someone(), someone()];

    watch(a, first);
    expect(await stream.event()).toEqual({
      type: "viewers",
      viewers: { [first]: 1 },
    });

    watch(b, first);
    watch(c, first);
    expect(await stream.event()).toEqual({
      type: "viewers",
      viewers: { [first]: 2 },
    });
    expect(await stream.event()).toEqual({
      type: "viewers",
      viewers: { [first]: 3 },
    });

    watch(b, second);
    expect(await stream.event()).toEqual({
      type: "viewers",
      viewers: { [first]: 2, [second]: 1 },
    });

    leave(c);
    expect(await stream.event()).toEqual({
      type: "viewers",
      viewers: { [first]: 1, [second]: 1 },
    });
  });

  test("pushes the same events to every page", async () => {
    const pages = [await connect(), await connect(), await connect()];
    for (const page of pages) await page.event();

    watch(someone(), channels[0] ?? "");
    const pushed = await Promise.all(pages.map((page) => page.event()));

    expect(pushed[0]).toMatchObject({ type: "viewers" });
    expect(pushed[1]).toEqual(pushed[0]);
    expect(pushed[2]).toEqual(pushed[0]);
  });

  test("a page that has gone is not in the way of the others", async () => {
    const [gone, stays] = [await connect(), await connect()];
    await gone.event();
    await stays.event();

    await gone.close();
    watch(someone(), channels[0] ?? "");

    expect(await stays.event()).toMatchObject({ type: "viewers" });
  });

  test("a tuner taken at home, with no other left, makes the other channels unavailable, and one freed makes them available again", async () => {
    const [on, ...rest] = channels as [ChannelNumber, ...ChannelNumber[]];
    serverTakes(on);
    const stream = await connect();
    expect(await stream.event()).toMatchObject({
      availability: { anyChannel: true },
    });

    const taken = rest
      .slice(0, tunerCount - 1)
      .map((channel) => server.fake.useAtHome(channel));
    expect(await afterReading(stream)).toEqual({
      type: "availability",
      availability: { anyChannel: false, joinable: [on] },
    });

    server.fake.releaseAtHome(taken[0] ?? "");
    expect(await afterReading(stream)).toEqual({
      type: "availability",
      availability: { anyChannel: true },
    });
  });

  test("with every tuner taken at home nothing can be watched, and a page that opens then is told so at once", async () => {
    const stream = await connect();
    await stream.event();

    const taken = channels
      .slice(0, tunerCount)
      .map((channel) => server.fake.useAtHome(channel));
    expect(await afterReading(stream)).toEqual({
      type: "availability",
      availability: { anyChannel: false, joinable: [] },
    });
    expect(await (await connect()).event()).toEqual({
      type: "snapshot",
      viewers: {},
      availability: { anyChannel: false, joinable: [] },
    });

    server.fake.releaseAtHome(taken.at(-1) ?? "");
    expect(await afterReading(stream)).toEqual({
      type: "availability",
      availability: { anyChannel: true },
    });
  });

  test("a tuner the server takes or frees itself is pushed without waiting for the device", async () => {
    const stream = await connect();
    await stream.event();

    const mine = channels.slice(0, tunerCount);
    mine.forEach(serverTakes);
    expect(await stream.event()).toEqual({
      type: "availability",
      availability: { anyChannel: false, joinable: mine },
    });

    const { runtime } = server;
    runtime.set({ tuners: releaseTuner(runtime.state.tuners, mine[0] ?? "") });
    expect(await stream.event()).toEqual({
      type: "availability",
      availability: { anyChannel: true },
    });
  });

  test("stays open through a quiet period, and still pushes after it", async () => {
    const stream = await connect();
    await stream.event();

    // Nothing changes for ten minutes. A comment keeps the connection alive.
    server.clock.advance(KEEP_ALIVE_MS);
    expect(await stream.raw()).toBe(": keep-alive");
    server.clock.advance(10 * 60 * 1000);
    for (let n = 0; n < (10 * 60 * 1000) / KEEP_ALIVE_MS; n += 1) {
      expect(await stream.raw()).toBe(": keep-alive");
    }

    channels.slice(0, tunerCount).forEach(serverTakes);
    expect(await stream.event()).toMatchObject({
      type: "availability",
      availability: { anyChannel: false },
    });
  });

  test("the server stops with pages still connected, and their streams end", async () => {
    const stream = await connect();
    await stream.event();

    await server.stop();

    await expect(stream.raw()).rejects.toThrow();
    // Nothing is left waiting on the clock, the keep-alive included.
    expect(server.clock.pending).toBe(0);
  });
});

describe("the event stream, by itself", () => {
  // The route reads the runtime and nothing else of the server.
  const routeOn = () => {
    const clock = new FakeClock();
    const { log } = captureLog(clock);
    const runtime = createRuntime({
      clock,
      log,
      sessions: loadConfig({
        PASSCODE: "not used here",
        DEVICE_URL: "http://device.test",
      }).sessions,
    });
    const app = new Hono();
    app.get(routes.events, createEventsRoute({ runtime } as ServerContext));
    return {
      app,
      clock,
      runtime,
      connect: async () => reading(await app.request(routes.events)),
    };
  };

  test("keeps nothing waiting on the clock while no page is connected", async () => {
    const { clock, connect } = routeOn();
    expect(clock.pending).toBe(0);

    const [one, two] = [await connect(), await connect()];
    await one.event();
    await two.event();
    // One timer for both.
    expect(clock.pending).toBe(1);

    await one.close();
    expect(clock.pending).toBe(1);
    await two.close();
    expect(clock.pending).toBe(0);

    // And it starts again with the next page.
    await connect();
    expect(clock.pending).toBe(1);
  });

  test("a HEAD request gets the headers and is not taken for a page", async () => {
    const { clock, app } = routeOn();

    const response = await app.request(routes.events, { method: "HEAD" });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    expect(response.body).toBeNull();
    expect(clock.pending).toBe(0);
  });

  test("no page goes longer than the keep-alive time without hearing something", async () => {
    const { clock, connect } = routeOn();
    const early = await connect();
    await early.event();

    clock.advance(KEEP_ALIVE_MS - 1);
    const late = await connect();
    await late.event();
    clock.advance(1);

    expect(await early.raw()).toBe(": keep-alive");
    expect(await late.raw()).toBe(": keep-alive");
    clock.advance(KEEP_ALIVE_MS);
    expect(await early.raw()).toBe(": keep-alive");
    expect(await late.raw()).toBe(": keep-alive");
  });

  test("an event that arrives while a page is still connecting is not lost", async () => {
    const { runtime, connect } = routeOn();
    runtime.set({ tuners: createTunerState(1) });
    const stream = await connect();

    // Before the page has read anything at all.
    runtime.set({
      tuners: requestTuner(runtime.state.tuners, "7.1", 0).state,
    });

    expect(await stream.event()).toEqual({
      type: "snapshot",
      viewers: {},
      availability: { anyChannel: true },
    });
    expect(await stream.event()).toEqual({
      type: "availability",
      availability: { anyChannel: false, joinable: ["7.1"] },
    });
  });

  test("pushes only the contract's own fields, whatever else the server's event holds", async () => {
    const { runtime, connect } = routeOn();
    const stream = await connect();
    await stream.event();

    runtime.applySessions({
      state: runtime.state.sessions,
      effects: [
        {
          type: "viewers",
          viewers: { "7.1": 2 },
          sessions: ["session-00000001"],
          tunerCount: 4,
        } as { type: "viewers"; viewers: Record<string, number> },
      ],
    });

    expect(await stream.event()).toEqual({
      type: "viewers",
      viewers: { "7.1": 2 },
    });
  });
});
