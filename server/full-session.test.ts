// An evening on the whole server, against the fake device: several friends,
// several channels, and every tuner rule (T1, T3 to T6), one after another
// in one test, as they happen to a real server that keeps running.
//
// Seven friends come and go over the evening. The page each one has open
// is played here by heartbeats, and what pages are pushed is read from two
// real event streams. The server's clock is moved by hand; ffmpeg and the
// fake device follow the real one.
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import {
  errorResponseSchema,
  errorStatus,
  heartbeatResponseSchema,
  pushedEventSchema,
  routes,
  watchResponseSchema,
  type Availability,
  type ChannelNumber,
  type HeartbeatResponse,
  type PushedEvent,
  type SessionId,
  type ViewerCounts,
  type WatchResponse,
} from "@discord-tv/shared";
import { beforeAll, expect, test, vi } from "vitest";
import { STATUS_POLL_MS } from "./device/poller";
import { ensureSamples, ffmpegsWriting, tunersInUse } from "./testing";
import {
  quickChannels,
  startQuickServer,
  type TestServer,
} from "./testing/harness";

const HOUR_MS = 60 * 60 * 1000;

/**
 * Waits for what a moment brings, for longer than `vi.waitFor` does by
 * itself: on a busy machine ffmpeg can use the 2 seconds it is given to
 * stop.
 */
const soon = <Result>(check: () => Result | Promise<Result>): Promise<Result> =>
  vi.waitFor(check, { timeout: 10_000, interval: 100 });

const sorted = (channels: readonly string[]): string[] => [...channels].sort();

// The first start on a machine makes the sample streams.
beforeAll(() => ensureSamples(), 120_000);

/** What one open page has been pushed, read as it arrives. */
interface Page {
  /** Every event so far, the snapshot first. */
  pushed: PushedEvent[];
  /** What the page shows now: the last counts and availability it was sent. */
  shows: () => { viewers: ViewerCounts; availability: Availability };
}

/**
 * Opens `GET /events` as a page does, and keeps reading it. Every event must
 * be one of the contract's and nothing more, and the stream must stay open:
 * the test reads what the page shows only while the server runs.
 */
async function openPage(server: TestServer): Promise<Page> {
  const response = await server.fetch(routes.events);
  expect(response.status).toBe(200);
  if (!response.body) throw new Error("The event stream has no body");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const pushed: PushedEvent[] = [];
  let problem: Error | null = null;

  const read = (sent: string): void => {
    // A keep-alive comment, which a page ignores.
    if (sent.startsWith(":")) return;
    // No event name, no id: one line of data and nothing else.
    expect(sent).toMatch(/^data: [^\n]*$/);
    const data = JSON.parse(sent.slice("data: ".length)) as unknown;
    const event = pushedEventSchema.parse(data);
    // The schema drops what it does not name: equal means nothing else.
    expect(event).toEqual(data);
    pushed.push(event);
  };
  void (async () => {
    let unread = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new Error("The event stream ended");
      unread += value;
      let end: number;
      while ((end = unread.indexOf("\n\n")) !== -1) {
        read(unread.slice(0, end));
        unread = unread.slice(end + 2);
      }
    }
  })().catch((error: unknown) => {
    problem = error instanceof Error ? error : new Error(String(error));
  });

  return {
    pushed,
    shows: () => {
      if (problem) throw problem;
      // Every event carries its whole value, so the last of each is all
      // the page needs.
      let viewers: ViewerCounts = {};
      let availability: Availability | undefined;
      for (const event of pushed) {
        if (event.type !== "availability") viewers = event.viewers;
        if (event.type !== "viewers") availability = event.availability;
      }
      if (!availability) throw new Error("No snapshot yet");
      return { viewers, availability };
    },
  };
}

/** One friend, and how their page behaves. */
interface Friend {
  sessionId: SessionId;
  /** Whether they touch the page between heartbeats, for the idle rule. */
  interacts: boolean;
  /** The answer to their last heartbeat. */
  last?: HeartbeatResponse;
}

test(
  "an evening with friends on four tuners",
  { timeout: 5 * 60_000 },
  async ({ onTestFinished }) => {
    const server = await startQuickServer();
    onTestFinished(() => server.stop());
    const { clock, config, runtime } = server;
    const { hlsDir, sessions } = config;
    const { tunerCount } = runtime.state.tuners;
    // What the ticket plays out, or this test says something else.
    expect(tunerCount).toBe(4);
    expect(sessions.idleTimeoutMs).toBe(2 * HOUR_MS);
    expect(sessions.idleGraceMs).toBe(60_000);
    const [c0, c1, c2, c3, c4] = quickChannels(server) as [
      ChannelNumber,
      ChannelNumber,
      ChannelNumber,
      ChannelNumber,
      ChannelNumber,
    ];
    expect(c4).toBeDefined();
    // As far apart as heartbeats can be without a page counting as gone
    // quiet, so that two hours take as few of them as they can.
    const beatEvery = 3 * sessions.heartbeatIntervalMs;
    expect(beatEvery).toBeLessThan(sessions.heartbeatTimeoutMs);

    const friends = new Map<string, Friend>();
    let lastBeatAt = clock.now();

    const post = (path: string, body: unknown): Promise<Response> =>
      server.fetch(path, { method: "POST", body: JSON.stringify(body) });

    const askToWatch = (name: string, channel: ChannelNumber) =>
      post(routes.watch, { channel, sessionId: friends.get(name)?.sessionId });

    /** Asks to watch, and reads the answer as the contract's and nothing more. */
    const watch = async (
      name: string,
      channel: ChannelNumber,
    ): Promise<WatchResponse> => {
      const answer: unknown = await (await askToWatch(name, channel)).json();
      expect(answer, `${name} on ${channel}`).not.toHaveProperty("error");
      const watched = watchResponseSchema.parse(answer);
      // The schema drops what it does not name: equal means nothing else.
      expect(watched).toEqual(answer);
      friends.set(name, { sessionId: watched.sessionId, interacts: true });
      return watched;
    };

    /**
     * Asks to watch, and is refused because every tuner is in use, with
     * these channels to join instead (T3).
     */
    const expectBusy = async (
      name: string,
      channel: ChannelNumber,
      joinable: ChannelNumber[],
    ): Promise<void> => {
      const response = await askToWatch(name, channel);
      const error = errorResponseSchema.parse(await response.json());
      expect(response.status).toBe(errorStatus[error.error]);
      expect(error.error, channel).toBe("all_tuners_busy");
      expect(sorted("joinable" in error ? error.joinable : [])).toEqual(
        sorted(joinable),
      );
    };

    const heartbeat = (sessionId: SessionId, interacted: boolean) =>
      post(routes.heartbeat, { sessionId, interacted });

    const leave = async (name: string): Promise<void> => {
      const friend = friends.get(name);
      if (!friend) throw new Error(`${name} is not watching`);
      friends.delete(name);
      const response = await post(routes.leave, {
        sessionId: friend.sessionId,
      });
      expect(response.status).toBe(204);
    };

    /**
     * Time passes on the server, and every friend's page sends its
     * heartbeat on time, as an open page does, and is still watching.
     */
    const passTime = async (ms: number): Promise<void> => {
      const until = clock.now() + ms;
      while (clock.now() < until) {
        const beatAt = lastBeatAt + beatEvery;
        clock.advance(Math.max(0, Math.min(until, beatAt) - clock.now()));
        if (clock.now() < beatAt) continue;
        lastBeatAt = clock.now();
        await Promise.all(
          [...friends].map(async ([name, friend]) => {
            const response = await heartbeat(
              friend.sessionId,
              friend.interacts,
            );
            const answer: unknown = await response.json();
            expect(response.status, `${name}: ${JSON.stringify(answer)}`).toBe(
              200,
            );
            friend.last = heartbeatResponseSchema.parse(answer);
          }),
        );
      }
    };

    /** Every ffmpeg writing into this server's HLS folder, by process id. */
    const ffmpegs = async (): Promise<number[]> =>
      (await ffmpegsWriting(hlsDir))
        .map(({ pid }) => pid)
        .sort((a, b) => a - b);

    /**
     * Exactly these channels are on: a tuner taken for each, on the device
     * and in the server's books, one ffmpeg each and a folder each. What
     * is left of a channel that stopped goes a moment later.
     *
     * @param home Channels watched at home, on the device's other tuners.
     */
    const expectOn = async (
      channels: ChannelNumber[],
      home: ChannelNumber[] = [],
    ): Promise<void> => {
      expect(sorted(runtime.state.tuners.slots.map((s) => s.channel))).toEqual(
        sorted(channels),
      );
      await soon(async () => {
        expect(await ffmpegs()).toHaveLength(channels.length);
        expect(tunersInUse(server.fake).sort()).toEqual(
          sorted([...channels, ...home]),
        );
        const folders = existsSync(hlsDir) ? await readdir(hlsDir) : [];
        expect(sorted(folders)).toEqual(sorted(channels));
      });
    };

    const anyChannel: Availability = { anyChannel: true };
    const only = (...joinable: ChannelNumber[]): Availability => ({
      anyChannel: false,
      joinable,
    });

    /** The page comes to show these counts and this availability. */
    const pageShows = (
      on: Page,
      viewers: ViewerCounts,
      availability: Availability,
    ): Promise<void> =>
      soon(() => expect(on.shows()).toEqual({ viewers, availability }));

    /**
     * The same, letting the poller read the device's status on the way: it
     * believes a tuner taken at home the second time it sees it, and reads
     * again only once its last reading is over. Time passes outside the
     * wait, so that a heartbeat that fails is not taken for a retry.
     */
    const pageShowsAfterReading = async (
      on: Page,
      viewers: ViewerCounts,
      availability: Availability,
    ): Promise<void> => {
      const expected = { viewers, availability };
      const deadline = Date.now() + 10_000;
      while (
        !isDeepStrictEqual(on.shows(), expected) &&
        Date.now() < deadline
      ) {
        await passTime(STATUS_POLL_MS);
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(on.shows()).toEqual(expected);
    };

    // The first page opens before anyone watches.
    const page = await openPage(server);
    await pageShows(page, {}, anyChannel);

    // Five friends over four channels: one tuner and one transcode each,
    // however many watch (T1).
    expect((await watch("ann", c0)).joined).toBe(false);
    expect((await watch("ben", c0)).joined).toBe(true);
    expect((await watch("cat", c1)).joined).toBe(false);
    expect((await watch("dan", c2)).joined).toBe(false);
    expect((await watch("eve", c3)).joined).toBe(false);

    await expectOn([c0, c1, c2, c3]);
    const transcodes = await ffmpegs();
    await pageShows(
      page,
      { [c0]: 2, [c1]: 1, [c2]: 1, [c3]: 1 },
      only(c0, c1, c2, c3),
    );

    // A fifth channel is refused, with the four that can be joined (T3),
    // and starts nothing.
    const before = page.pushed.length;
    await expectBusy("fay", c4, [c0, c1, c2, c3]);
    await expectOn([c0, c1, c2, c3]);

    // Two more join a channel that is already on: no new transcode, and
    // every page is pushed each new count (T5).
    expect((await watch("fay", c1)).joined).toBe(true);
    expect((await watch("gus", c1)).joined).toBe(true);

    expect(await ffmpegs()).toEqual(transcodes);
    await expectOn([c0, c1, c2, c3]);
    await soon(() =>
      expect(page.pushed.slice(before)).toEqual([
        { type: "viewers", viewers: { [c0]: 2, [c1]: 2, [c2]: 1, [c3]: 1 } },
        { type: "viewers", viewers: { [c0]: 2, [c1]: 3, [c2]: 1, [c3]: 1 } },
      ]),
    );
    // A page that opens now is told the same at once.
    const later = await openPage(server);
    await soon(() => expect(later.shows()).toEqual(page.shows()));

    // Eve, alone on her channel, leaves: it stops, and any channel can be
    // watched again.
    await leave("eve");
    await expectOn([c0, c1, c2]);
    const fourLeft = { [c0]: 2, [c1]: 3, [c2]: 1 };
    await pageShows(page, fourLeft, anyChannel);

    // Someone at home turns on the channel she left, on the last tuner. It
    // is busy, not on here, so it cannot be joined, and nor can any other
    // channel that is not on (T4).
    const atHome = server.fake.useAtHome(c3);
    await pageShowsAfterReading(page, fourLeft, only(c0, c1, c2));
    await pageShows(later, fourLeft, only(c0, c1, c2));
    for (const channel of [c3, c4]) {
      await expectBusy("eve", channel, [c0, c1, c2]);
    }
    expect(runtime.state.tuners.home).toHaveLength(1);
    await expectOn([c0, c1, c2], [c3]);
    // The ones that are on can still be joined, and a join takes no tuner.
    const fourTranscodes = await ffmpegs();
    expect((await watch("hal", c2)).joined).toBe(true);
    await expectOn([c0, c1, c2], [c3]);
    expect(await ffmpegs()).toEqual(fourTranscodes);
    await leave("hal");

    // Home turns it off again, and the channel can be watched once more.
    server.fake.releaseAtHome(atHome);
    await pageShowsAfterReading(page, fourLeft, anyChannel);
    expect(runtime.state.tuners.home).toEqual([]);

    // Eve comes back to it, and then leaves the page alone.
    const back = await watch("eve", c3);
    expect(back.joined).toBe(false);
    const eve = friends.get("eve");
    if (!eve) throw new Error("Eve is not watching");
    eve.interacts = false;
    await expectOn([c0, c1, c2, c3]);
    const fullHouse = { [c0]: 2, [c1]: 3, [c2]: 1, [c3]: 1 };
    await pageShows(page, fullHouse, only(c0, c1, c2, c3));

    // Two hours pass. The others keep using their pages; nobody touches
    // Eve's, which keeps sending its heartbeats.
    const asksAt = back.serverTime + sessions.idleTimeoutMs;
    const stopsAt = asksAt + sessions.idleGraceMs;
    await passTime(asksAt - clock.now());

    // Her page asks "Still watching?" now (T6), and she still counts.
    const asked = await heartbeat(eve.sessionId, false);
    expect(asked.status).toBe(200);
    const prompt = heartbeatResponseSchema.parse(await asked.json());
    expect(prompt.stillWatching).toEqual({ asksAt, stopsAt });
    expect(prompt.serverTime).toBeGreaterThanOrEqual(asksAt);
    expect(prompt.serverTime).toBeLessThan(stopsAt);

    // Nobody answers it. Until the 60 seconds are up, nothing changes.
    const prompted = page.pushed.length;
    await passTime(stopsAt - 1_000 - clock.now());
    const stillThere = await heartbeat(eve.sessionId, false);
    expect(stillThere.status).toBe(200);
    expect(
      heartbeatResponseSchema.parse(await stillThere.json()).stillWatching,
    ).toEqual({ asksAt, stopsAt });
    await expectOn([c0, c1, c2, c3]);
    expect(page.pushed.slice(prompted)).toEqual([]);

    // Then the server's own clock lets her go, with no request to prompt
    // it, and her channel, which nobody else watches, stops with her. The
    // others' last heartbeats were less than a heartbeat timeout ago.
    clock.advance(stopsAt - clock.now());
    await expectOn([c0, c1, c2]);
    await pageShows(page, fourLeft, anyChannel);
    const late = await heartbeat(eve.sessionId, true);
    expect(late.status).toBe(errorStatus.unknown_session);
    expect(await late.json()).toEqual({ error: "unknown_session" });
    friends.delete("eve");
    // Everyone else, who used their page, is still watching.
    for (const [name, friend] of friends) {
      expect(friend.last?.stillWatching.asksAt, name).toBeGreaterThan(
        clock.now(),
      );
    }

    // The evening ends. Each channel stops as its last viewer goes.
    await leave("dan");
    await expectOn([c0, c1]);
    for (const name of ["ann", "ben"]) await leave(name);
    await expectOn([c1]);
    for (const name of ["cat", "fay", "gus"]) await leave(name);

    // Nothing is left: no ffmpeg, no HLS folder, no tuner.
    await expectOn([]);
    await pageShows(page, {}, anyChannel);
    await pageShows(later, {}, anyChannel);
  },
);
