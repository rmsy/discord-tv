import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  errorResponseSchema,
  errorStatus,
  heartbeatResponseSchema,
  routes,
  watchResponseSchema,
  withPasscodeQuery,
  type ChannelNumber,
  type ErrorResponse,
  type HeartbeatResponse,
  type WatchRequest,
  type WatchResponse,
} from "@discord-tv/shared";
import {
  beforeAll,
  describe,
  expect,
  test,
  vi,
  type TestContext,
} from "vitest";
import type { Config } from "../config";
import {
  createTunerState,
  ENTRY_PLAYLIST,
  viewerCounts,
  type DeviceLineupEntry,
} from "../core";
import { tunerInUse } from "../device";
import { TICK_INTERVAL_MS } from "../runtime";
import {
  ensureSamples,
  ffmpegsWriting,
  fixture,
  tunersInUse,
} from "../testing";
import {
  quickChannels,
  startQuickServer,
  TEST_PASSCODE,
  type TestServer,
} from "../testing/harness";

/** Long enough for ffmpeg to write its first segments on a busy machine. */
const START_MS = 60_000;

/**
 * Waits for what a moment brings, for longer than `vi.waitFor` does by
 * itself: on a busy machine ffmpeg can use the 2 seconds it is given to
 * stop.
 */
const soon = <Result>(check: () => Result | Promise<Result>): Promise<Result> =>
  vi.waitFor(check, { timeout: 10_000 });

// The first start on a machine makes the sample streams.
beforeAll(() => ensureSamples(), 120_000);

type OnTestFinished = TestContext["onTestFinished"];

/**
 * A server of its own for each test, so that none sees another's channels,
 * stopped as soon as its test is over: its ffmpeg would otherwise keep
 * working beside the tests still running.
 */
async function startServer(
  onTestFinished: OnTestFinished,
  config: Partial<Config> = {},
): Promise<TestServer> {
  const server = await startQuickServer({ config });
  onTestFinished(() => server.stop());
  return server;
}

const post = (
  server: TestServer,
  path: string,
  body: unknown,
  init: RequestInit = {},
): Promise<Response> =>
  server.fetch(path, { method: "POST", body: JSON.stringify(body), ...init });

/** Asks to watch, and reads the answer as the contract's and nothing more. */
async function watch(
  server: TestServer,
  body: WatchRequest,
): Promise<WatchResponse> {
  const response = await post(server, routes.watch, body);
  const answer = await response.json();
  expect(answer, JSON.stringify(answer)).not.toHaveProperty("error");
  expect(response.status).toBe(200);
  // The schema drops what it does not name, so equal means nothing else.
  expect(watchResponseSchema.parse(answer)).toEqual(answer);
  return answer as WatchResponse;
}

/** A refusal: its status, and its body as the contract's and nothing more. */
async function refusal(
  response: Response,
): Promise<{ status: number; error: ErrorResponse }> {
  const error = await response.json();
  expect(errorResponseSchema.parse(error)).toEqual(error);
  const { status } = response;
  expect(status).toBe(errorStatus[(error as ErrorResponse).error]);
  return { status, error: error as ErrorResponse };
}

const heartbeat = (
  server: TestServer,
  sessionId: string,
  interacted = false,
): Promise<Response> =>
  post(server, routes.heartbeat, { sessionId, interacted });

async function heartbeatAnswer(
  server: TestServer,
  sessionId: string,
  interacted = false,
): Promise<HeartbeatResponse> {
  const response = await heartbeat(server, sessionId, interacted);
  const answer = await response.json();
  expect(response.status).toBe(200);
  expect(heartbeatResponseSchema.parse(answer)).toEqual(answer);
  return answer as HeartbeatResponse;
}

const leave = (server: TestServer, sessionId: string): Promise<Response> =>
  post(server, routes.leave, { sessionId });

/** Every ffmpeg writing into this server's HLS folder, by process id. */
const ffmpegs = async (server: TestServer): Promise<number[]> =>
  (await ffmpegsWriting(server.config.hlsDir)).map(({ pid }) => pid);

/** The channels the allocator holds a tuner for. */
const slots = (server: TestServer): ChannelNumber[] =>
  server.runtime.state.tuners.slots.map((slot) => slot.channel);

const viewers = (server: TestServer): Record<ChannelNumber, number> =>
  viewerCounts(server.runtime.state.sessions);

/**
 * Exactly these channels are on: a tuner, an ffmpeg and a folder for each.
 * The tuner is the allocator's at once. What is left of a channel that
 * stopped goes a moment later.
 */
async function expectOn(
  server: TestServer,
  channels: ChannelNumber[],
): Promise<void> {
  expect(slots(server)).toEqual(channels);
  await soon(async () => {
    expect(await ffmpegs(server)).toHaveLength(channels.length);
    expect(tunersInUse(server.fake).sort()).toEqual([...channels].sort());
    for (const channel of quickChannels(server)) {
      expect(existsSync(join(server.config.hlsDir, channel)), channel).toBe(
        channels.includes(channel),
      );
    }
  });
}

describe.concurrent(
  "watching, on the whole server",
  { timeout: START_MS },
  () => {
    test("starts a channel and answers once its picture is ready", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const [channel = ""] = quickChannels(server);

      const answer = await watch(server, { channel });

      expect(answer).toEqual({
        sessionId: expect.any(String) as string,
        channel,
        joined: false,
        playlistPath: `${routes.hls}/${channel}/${ENTRY_PLAYLIST}`,
        heartbeatIntervalMs: server.config.sessions.heartbeatIntervalMs,
        serverTime: server.clock.now(),
        targetDelayMs: server.config.targetDelayMs,
      });
      // The picture is there to play as soon as the answer is.
      expect(
        existsSync(join(server.config.hlsDir, channel, ENTRY_PLAYLIST)),
      ).toBe(true);
      expect(viewers(server)).toEqual({ [channel]: 1 });
      await expectOn(server, [channel]);
      // The allocator knows which of the device's tuners it was given.
      const [tuner] = server.fake.tuners().filter(tunerInUse);
      expect(server.runtime.state.tuners.slots).toEqual([
        expect.objectContaining({ channel, resource: tuner?.Resource }),
      ]);
    });

    test("a second viewer joins with no new transcode, under an id the server makes up", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const [channel = ""] = quickChannels(server);
      const first = await watch(server, { channel });
      const [ffmpeg] = await ffmpegs(server);

      // An id the server does not know is not taken up.
      const sessionId = "made-up-by-the-page";
      const second = await watch(server, { channel, sessionId });

      expect(second).toMatchObject({
        joined: true,
        channel,
        playlistPath: first.playlistPath,
      });
      expect([first.sessionId, sessionId]).not.toContain(second.sessionId);
      expect(server.runtime.state.sessions.sessions.has(sessionId)).toBe(false);
      expect(viewers(server)).toEqual({ [channel]: 2 });
      await expectOn(server, [channel]);
      expect(await ffmpegs(server)).toEqual([ffmpeg]);
    });

    test("two who ask for a channel at once share one start", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const [channel = ""] = quickChannels(server);

      const answers = await Promise.all([
        watch(server, { channel }),
        watch(server, { channel }),
      ]);

      expect(answers.map((answer) => answer.joined).sort()).toEqual([
        false,
        true,
      ]);
      expect(viewers(server)).toEqual({ [channel]: 2 });
      await expectOn(server, [channel]);
    });

    test(
      "refuses one channel more than there are tuners, with the ones that can be joined",
      { timeout: 2 * START_MS },
      async ({ onTestFinished }) => {
        const server = await startServer(onTestFinished);
        const { tunerCount } = server.runtime.state.tuners;
        const channels = quickChannels(server);
        const on = channels.slice(0, tunerCount);
        const [oneMore = ""] = channels.slice(tunerCount);
        // Or this test says nothing.
        expect(tunerCount).toBeGreaterThan(1);
        expect(oneMore).not.toBe("");
        await Promise.all(on.map((channel) => watch(server, { channel })));

        const refused = await refusal(
          await post(server, routes.watch, { channel: oneMore }),
        );

        expect(refused).toEqual({
          status: 409,
          error: { error: "all_tuners_busy", joinable: on },
        });
        await expectOn(server, on);
        // The channels that are on stay selectable (T3).
        const joined = await watch(server, { channel: on.at(-1) ?? "" });
        expect(joined.joined).toBe(true);
        await expectOn(server, on);
      },
    );

    test("the last one to leave stops ffmpeg and frees the tuner", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const [channel = ""] = quickChannels(server);
      const first = await watch(server, { channel });
      const second = await watch(server, { channel });

      const left = await leave(server, first.sessionId);

      expect(left.status).toBe(204);
      expect(await left.text()).toBe("");
      expect(viewers(server)).toEqual({ [channel]: 1 });
      await expectOn(server, [channel]);

      await leave(server, second.sessionId);

      expect(viewers(server)).toEqual({});
      await expectOn(server, []);
      // And a session the server no longer has leaves the same way.
      expect((await leave(server, second.sessionId)).status).toBe(204);
    });

    test("a leave sent as the page closes is understood", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const [channel = ""] = quickChannels(server);
      const { sessionId } = await watch(server, { channel });

      // As `navigator.sendBeacon` sends it: no header of the page's own.
      const left = await server.fetch(
        withPasscodeQuery(routes.leave, TEST_PASSCODE),
        {
          method: "POST",
          passcode: null,
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
          body: JSON.stringify({ sessionId }),
        },
      );

      expect(left.status).toBe(204);
      await expectOn(server, []);
    });

    test(
      "a viewer who changes channel keeps their session, and the channel they left stops",
      { timeout: 2 * START_MS },
      async ({ onTestFinished }) => {
        const server = await startServer(onTestFinished);
        const [from = "", to = "", failing = ""] = quickChannels(server);
        const { sessionId } = await watch(server, { channel: from });

        const moved = await watch(server, { channel: to, sessionId });

        expect(moved).toMatchObject({ sessionId, channel: to, joined: false });
        expect(viewers(server)).toEqual({ [to]: 1 });
        await expectOn(server, [to]);

        // A change that fails leaves them where they were.
        server.fake.setReception(failing, "tune-failed");
        const refused = await refusal(
          await post(server, routes.watch, { channel: failing, sessionId }),
        );

        expect(refused.error).toEqual({ error: "tune_failed" });
        expect(viewers(server)).toEqual({ [to]: 1 });
        await heartbeatAnswer(server, sessionId);
        await expectOn(server, [to]);
      },
    );

    test("a viewer who asks for one channel and then another gets the second, on the tuner the first was taking", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      // Two tuners, so that the channel they are on and the one they first
      // ask for take them all.
      server.runtime.set({ tuners: createTunerState(2) });
      const [from = "", first = "", second = ""] = quickChannels(server);
      const { sessionId } = await watch(server, { channel: from });

      // The page does not hang up on its first request, as it should.
      const replaced = post(server, routes.watch, {
        channel: first,
        sessionId,
      });
      await soon(() => expect(slots(server)).toEqual([from, first]));
      const moved = await watch(server, { channel: second, sessionId });

      expect(moved).toMatchObject({
        sessionId,
        channel: second,
        joined: false,
      });
      // The first is answered as any channel they did not get.
      expect((await refusal(await replaced)).error).toEqual({
        error: "tune_failed",
      });
      expect(viewers(server)).toEqual({ [second]: 1 });
      await expectOn(server, [second]);
      await heartbeatAnswer(server, sessionId);
    });

    test("a viewer who leaves while changing channel is not put on the new one", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const [from = "", to = ""] = quickChannels(server);
      const { sessionId } = await watch(server, { channel: from });
      const change = post(server, routes.watch, { channel: to, sessionId });
      await soon(() => expect(slots(server)).toEqual([from, to]));

      expect((await leave(server, sessionId)).status).toBe(204);

      expect(slots(server)).toEqual([]);
      expect((await refusal(await change)).error).toEqual({
        error: "tune_failed",
      });
      expect(viewers(server)).toEqual({});
      await expectOn(server, []);
    });

    test("a heartbeat keeps the session, carries interaction, and says the time", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const { idleTimeoutMs, idleGraceMs } = server.config.sessions;
      const [channel = ""] = quickChannels(server);
      const startedAt = server.clock.now();
      const { sessionId, heartbeatIntervalMs } = await watch(server, {
        channel,
      });

      server.clock.advance(heartbeatIntervalMs);
      const quiet = await heartbeatAnswer(server, sessionId);

      // Nobody has touched the page since the channel was chosen.
      expect(quiet).toEqual({
        serverTime: startedAt + heartbeatIntervalMs,
        targetDelayMs: server.config.targetDelayMs,
        stillWatching: {
          asksAt: startedAt + idleTimeoutMs,
          stopsAt: startedAt + idleTimeoutMs + idleGraceMs,
        },
      });

      server.clock.advance(heartbeatIntervalMs);
      const touched = await heartbeatAnswer(server, sessionId, true);

      expect(touched.stillWatching).toEqual({
        asksAt: touched.serverTime + idleTimeoutMs,
        stopsAt: touched.serverTime + idleTimeoutMs + idleGraceMs,
      });
      expect(
        await refusal(await heartbeat(server, "nobody-has-this-id")),
      ).toEqual({ status: 404, error: { error: "unknown_session" } });
    });

    test("a viewer who is idle for two hours and does not answer is let go, and the channel stops", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const { clock } = server;
      const {
        heartbeatIntervalMs,
        heartbeatTimeoutMs,
        idleTimeoutMs,
        idleGraceMs,
      } = server.config.sessions;
      // As far apart as heartbeats can be without the page counting as
      // gone quiet: two of every three go missing.
      const step = 3 * heartbeatIntervalMs;
      expect(step).toBeLessThan(heartbeatTimeoutMs);
      // Or the session would be dropped for its silence instead.
      expect(idleTimeoutMs).toBe(2 * 60 * 60 * 1000);
      const [channel = ""] = quickChannels(server);
      const { sessionId } = await watch(server, { channel });
      const stopsAt = clock.now() + idleTimeoutMs + idleGraceMs;

      // The page keeps sending heartbeats, and nobody touches it.
      while (clock.now() + step < stopsAt) {
        clock.advance(step);
        const { stillWatching } = await heartbeatAnswer(server, sessionId);
        expect(stillWatching.stopsAt).toBe(stopsAt);
      }
      expect(viewers(server)).toEqual({ [channel]: 1 });
      expect(slots(server)).toEqual([channel]);

      clock.advance(stopsAt - clock.now());

      expect(viewers(server)).toEqual({});
      await expectOn(server, []);
      expect(await refusal(await heartbeat(server, sessionId))).toEqual({
        status: 404,
        error: { error: "unknown_session" },
      });
    });

    test("a page that goes quiet is let go, and the channel stops", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const [channel = ""] = quickChannels(server);
      await watch(server, { channel });

      server.clock.advance(server.config.sessions.heartbeatTimeoutMs - 1);
      expect(slots(server)).toEqual([channel]);
      server.clock.advance(TICK_INTERVAL_MS);

      expect(viewers(server)).toEqual({});
      await expectOn(server, []);
    });

    test("a heartbeat never brings back a session whose time is up, whenever the clock last looked", async ({
      onTestFinished,
    }) => {
      // An idle time shorter than the silence a page is allowed, so that
      // the idle rule is what ends this session.
      const sessions = {
        heartbeatIntervalMs: 10_000,
        heartbeatTimeoutMs: 35_000,
        idleTimeoutMs: 20_000,
        idleGraceMs: 5_000,
      };
      const server = await startServer(onTestFinished, { sessions });
      const { clock } = server;
      const [channel = ""] = quickChannels(server);
      // Half way between two ticks, so that none falls on `stopsAt`.
      clock.advance(TICK_INTERVAL_MS / 2);
      const { sessionId } = await watch(server, { channel });
      const stopsAt =
        clock.now() + sessions.idleTimeoutMs + sessions.idleGraceMs;

      // One millisecond late, with no tick since.
      clock.advance(stopsAt - clock.now() + 1);
      expect(viewers(server)).toEqual({ [channel]: 1 });
      const late = await refusal(await heartbeat(server, sessionId, true));

      expect(late.error).toEqual({ error: "unknown_session" });
      expect(viewers(server)).toEqual({});
      await expectOn(server, []);
    });

    test("a heartbeat never brings back a page that went quiet for too long, whenever the clock last looked", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const { clock } = server;
      const [channel = ""] = quickChannels(server);
      // Half way between two ticks, so that none falls on the moment the
      // page has been quiet for too long.
      clock.advance(TICK_INTERVAL_MS / 2);
      const { sessionId } = await watch(server, { channel });

      // One millisecond late, with no tick since.
      clock.advance(server.config.sessions.heartbeatTimeoutMs + 1);
      expect(viewers(server)).toEqual({ [channel]: 1 });
      const late = await refusal(await heartbeat(server, sessionId, true));

      expect(late.error).toEqual({ error: "unknown_session" });
      expect(viewers(server)).toEqual({});
      await expectOn(server, []);
    });

    test.for([
      ["no signal", "no-signal", "no_signal"],
      ["a tune that fails", "tune-failed", "tune_failed"],
      ["a connection the device drops", "dropped", "tune_failed"],
    ] as const)(
      "answers %s with its own code, and keeps no tuner for it",
      async ([, reception, code], { onTestFinished }) => {
        const server = await startServer(onTestFinished);
        const [channel = ""] = quickChannels(server);
        server.fake.setReception(channel, reception);

        const refused = await refusal(
          await post(server, routes.watch, { channel }),
        );

        expect(refused).toEqual({ status: 502, error: { error: code } });
        expect(viewers(server)).toEqual({});
        await expectOn(server, []);
      },
    );

    test("when the device itself has no tuner left, says so with what can be joined", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const { tunerCount } = server.runtime.state.tuners;
      const [on = "", asked = "", ...atHome] = quickChannels(server);
      await watch(server, { channel: on });
      // Taken at home a moment ago: the server has not seen them yet.
      for (const channel of atHome.slice(0, tunerCount - 1)) {
        server.fake.useAtHome(channel);
      }
      expect(server.runtime.state.tuners.home).toEqual([]);

      const refused = await refusal(
        await post(server, routes.watch, { channel: asked }),
      );

      expect(refused).toEqual({
        status: 409,
        error: { error: "all_tuners_busy", joinable: [on] },
      });
      expect(slots(server)).toEqual([on]);
    });

    test("does not know a channel the device does not have, or one that is hidden", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      // The device lists it, and the server does not.
      const lineup = JSON.parse(fixture("lineup.json")) as DeviceLineupEntry[];
      const known = server.runtime.state.channels.map(({ number }) => number);
      const hidden = lineup.find((entry) => !known.includes(entry.GuideNumber));
      expect(hidden).toBeDefined();
      const unknown = ["9999.9", hidden?.GuideNumber ?? ""];

      for (const channel of unknown) {
        const refused = await refusal(
          await post(server, routes.watch, { channel }),
        );
        expect(refused).toEqual({
          status: 404,
          error: { error: "unknown_channel" },
        });
      }
      // The device was never asked.
      expect(slots(server)).toEqual([]);
      expect(tunersInUse(server.fake)).toEqual([]);
    });

    test("refuses a request that is not the contract's", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const [channel = ""] = quickChannels(server);
      const sessionId = "a-session-id-of-the-right-shape";
      const wrong: [string, unknown][] = [
        [routes.watch, {}],
        [routes.watch, { channel: "seven" }],
        [routes.watch, { channel, sessionId: "short" }],
        [routes.watch, [channel]],
        [routes.heartbeat, { sessionId }],
        [routes.heartbeat, { sessionId, interacted: "yes" }],
        [routes.heartbeat, { interacted: true }],
        [routes.leave, {}],
        [routes.leave, { sessionId: 7 }],
      ];

      for (const [path, body] of wrong) {
        const refused = await refusal(await post(server, path, body));
        expect(refused, `${path} ${JSON.stringify(body)}`).toEqual({
          status: 400,
          error: { error: "bad_request" },
        });
      }
      const notJson = await post(server, routes.watch, undefined, {
        body: "not JSON",
      });
      expect((await refusal(notJson)).error).toEqual({ error: "bad_request" });
      expect(slots(server)).toEqual([]);
    });

    test("a page that hangs up while its channel starts leaves nothing running", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const [channel = ""] = quickChannels(server);
      // The device takes its time, so that the tuner is taken and the
      // picture is not ready.
      server.fake.setTiming({ tuneMs: 30_000 });
      const page = new AbortController();
      const asked = post(
        server,
        routes.watch,
        { channel },
        { signal: page.signal },
      );
      await soon(() => expect(tunersInUse(server.fake)).toEqual([channel]));
      expect(slots(server)).toEqual([channel]);

      page.abort();
      await expect(asked).rejects.toThrow();

      await soon(() => expect(slots(server)).toEqual([]));
      await expectOn(server, []);
      // What the request log says of it, and not that anything failed.
      await soon(() =>
        expect(server.logEntries()).toContainEqual(
          expect.objectContaining({
            event: "request",
            path: routes.watch,
            status: 499,
          }),
        ),
      );
      expect(server.logs.join("\n")).not.toContain("request_failed");

      // And the channel starts for the next one who asks.
      server.fake.setTiming({ tuneMs: 20 });
      expect((await watch(server, { channel })).joined).toBe(false);
      await expectOn(server, [channel]);
    });

    test("one of two who wait hanging up does not stop the start for the other", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const [channel = ""] = quickChannels(server);
      const page = new AbortController();
      const gone = post(
        server,
        routes.watch,
        { channel },
        { signal: page.signal },
      );
      await soon(() => expect(slots(server)).toEqual([channel]));
      const stays = watch(server, { channel });
      // Long enough for the second request to be waiting too, and well
      // before any picture is ready. If it is not waiting yet, it starts
      // the channel itself and this test says nothing.
      await new Promise((resolve) => setTimeout(resolve, 500));

      page.abort();
      await expect(gone).rejects.toThrow();

      await stays;
      expect(viewers(server)).toEqual({ [channel]: 1 });
      await expectOn(server, [channel]);
    });

    test(
      "a channel that ends by itself lets its viewers go, and can be started again",
      { timeout: 2 * START_MS },
      async ({ onTestFinished }) => {
        const server = await startServer(onTestFinished);
        const [channel = ""] = quickChannels(server);
        const first = await watch(server, { channel });
        const second = await watch(server, { channel });
        const [ffmpeg = 0] = await ffmpegs(server);
        expect(ffmpeg).toBeGreaterThan(0);

        process.kill(ffmpeg, "SIGKILL");

        await soon(() => expect(slots(server)).toEqual([]));
        expect(viewers(server)).toEqual({});
        await expectOn(server, []);
        // Each page learns it from its next heartbeat, and asks again.
        for (const { sessionId } of [first, second]) {
          expect(
            (await refusal(await heartbeat(server, sessionId))).error,
          ).toEqual({ error: "unknown_session" });
        }
        expect(server.logEntries()).toContainEqual(
          expect.objectContaining({
            level: "warn",
            event: "channel_lost",
            channel,
            code: "tune_failed",
            viewers: 2,
          }),
        );

        const again = await watch(server, {
          channel,
          sessionId: first.sessionId,
        });

        expect(again.joined).toBe(false);
        expect(again.sessionId).not.toBe(first.sessionId);
        expect(viewers(server)).toEqual({ [channel]: 1 });
        await expectOn(server, [channel]);
      },
    );

    test(
      "a page asking again by itself for a channel that ended keeps its idle time (T6)",
      { timeout: 2 * START_MS },
      async ({ onTestFinished }) => {
        const server = await startServer(onTestFinished);
        const { clock } = server;
        const [channel = ""] = quickChannels(server);
        const first = await watch(server, { channel });
        clock.advance(first.heartbeatIntervalMs);
        const { stillWatching } = await heartbeatAnswer(
          server,
          first.sessionId,
        );
        const [ffmpeg = 0] = await ffmpegs(server);
        process.kill(ffmpeg, "SIGKILL");
        await soon(() => expect(viewers(server)).toEqual({}));
        clock.advance(first.heartbeatIntervalMs);

        const again = await watch(server, {
          channel,
          sessionId: first.sessionId,
          retry: { asksInMs: stillWatching.asksAt - clock.now() },
        });
        clock.advance(again.heartbeatIntervalMs);
        const answer = await heartbeatAnswer(server, again.sessionId);

        expect(again.sessionId).not.toBe(first.sessionId);
        expect(answer.stillWatching).toEqual(stillWatching);
      },
    );

    test("nothing about a viewer or the passcode is logged, and a stop leaves nothing behind", async ({
      onTestFinished,
    }) => {
      const server = await startServer(onTestFinished);
      const [channel = ""] = quickChannels(server);
      const { sessionId } = await watch(server, { channel });
      await heartbeatAnswer(server, sessionId, true);
      const other = await watch(server, { channel });
      await leave(server, other.sessionId);

      await server.stop();

      expect(await ffmpegs(server)).toEqual([]);
      expect(existsSync(join(server.config.hlsDir, channel))).toBe(false);
      const all = server.logs.join("\n");
      for (const secret of [sessionId, other.sessionId, TEST_PASSCODE]) {
        expect(all).not.toContain(secret);
      }
    });
  },
);
