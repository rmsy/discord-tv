import type { HeartbeatResponse } from "@discord-tv/shared";
import {
  errorResponses,
  HOUR,
  MINUTE,
  sessionId,
} from "@discord-tv/shared/fixtures";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { HomeServerClient } from "./client";
import {
  startHeartbeat,
  UNREAD_LIMIT,
  type Heartbeat,
  type HeartbeatOptions,
} from "./heartbeat";
import type { Failure, Outcome } from "./outcome";

const intervalMs = 10_000;
type Answer = Outcome<HeartbeatResponse>;

const offline: Answer = { ok: false, failure: { kind: "offline" } };
const unknownSession: Answer = {
  ok: false,
  failure: { kind: "refused", error: errorResponses.unknownSession },
};

/** An answer from a server whose clock is `aheadMs` ahead of this browser's. */
function answer(aheadMs = 0, asksInMs = 2 * HOUR): Answer {
  const serverTime = Date.now() + aheadMs;
  return {
    ok: true,
    value: {
      serverTime,
      targetDelayMs: 8_000,
      stillWatching: {
        asksAt: serverTime + asksInMs,
        stopsAt: serverTime + asksInMs + MINUTE,
      },
    },
  };
}

/** Every heartbeat a test started, so none outlives its test. */
let started: Heartbeat[] = [];

function start(respond: () => Answer | Promise<Answer> = answer) {
  const heartbeat = vi.fn<HomeServerClient["heartbeat"]>(() =>
    Promise.resolve(respond()),
  );
  const handlers = {
    onAnswer: vi.fn<HeartbeatOptions["onAnswer"]>(),
    onSessionEnded: vi.fn(),
    onFailure: vi.fn<(failure: Failure) => void>(),
  };
  const running = startHeartbeat({
    client: { heartbeat },
    sessionId,
    intervalMs,
    ...handlers,
  });
  started.push(running);
  return {
    ...handlers,
    heartbeat,
    running,
    /** What each heartbeat so far reported. */
    reported: () => heartbeat.mock.calls.map(([request]) => request.interacted),
    interact: (type = "pointermove") => window.dispatchEvent(new Event(type)),
  };
}

const beats = (count = 1) => vi.advanceTimersByTimeAsync(count * intervalMs);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  for (const running of started) running.stop();
  started = [];
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("sends a heartbeat every interval while the channel is open", async () => {
  const { heartbeat } = start();

  await vi.advanceTimersByTimeAsync(intervalMs - 1);
  expect(heartbeat).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(heartbeat).toHaveBeenCalledTimes(1);
  expect(heartbeat.mock.calls[0]?.[0]).toEqual({
    sessionId,
    interacted: false,
  });

  await vi.advanceTimersByTimeAsync(intervalMs - 1);
  expect(heartbeat).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(heartbeat).toHaveBeenCalledTimes(2);

  await beats(3);
  expect(heartbeat).toHaveBeenCalledTimes(5);
});

test("a slow answer does not push the next heartbeat back", async () => {
  const { heartbeat } = start(
    () => new Promise((resolve) => setTimeout(() => resolve(answer()), 3_000)),
  );

  await beats();
  await vi.advanceTimersByTimeAsync(intervalMs - 1);
  expect(heartbeat).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);

  expect(heartbeat).toHaveBeenCalledTimes(2);
});

test("never has two heartbeats in flight", async () => {
  const { heartbeat } = start(
    () => new Promise((resolve) => setTimeout(() => resolve(answer()), 25_000)),
  );

  await beats(3);
  expect(heartbeat).toHaveBeenCalledTimes(1);
  // Answered late, so the next one goes out as soon as it is.
  await vi.advanceTimersByTimeAsync(5_001);

  expect(heartbeat).toHaveBeenCalledTimes(2);
});

test("hands each answer on with when it was sent and when it arrived", async () => {
  const { onAnswer } = start(
    () =>
      new Promise((resolve) => setTimeout(() => resolve(answer(5_000)), 300)),
  );

  await beats();
  const sentAt = Date.now();
  await vi.advanceTimersByTimeAsync(300);

  expect(onAnswer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ serverTime: sentAt + 300 + 5_000 }),
    { sentAt, receivedAt: sentAt + 300 },
    expect.anything(),
  );
});

test('hands on "Still watching?" on this browser\'s clock, from when the heartbeat left', async () => {
  // The server's clock is an hour ahead, and the answer takes 300 ms.
  const { onAnswer } = start(
    () =>
      new Promise((resolve) => setTimeout(() => resolve(answer(HOUR)), 300)),
  );

  await beats();
  const sentAt = Date.now();
  await vi.advanceTimersByTimeAsync(300);

  // The server read its clock as the answer left, 300 ms after the
  // heartbeat did, and asks 2 hours on from then. Placed from `sentAt`, so
  // 300 ms early, never late.
  expect(onAnswer.mock.lastCall?.[2]).toEqual({
    asksAt: sentAt + 2 * HOUR,
    stopsAt: sentAt + 2 * HOUR + MINUTE,
  });
});

test("hands on the same moments it goes by itself", async () => {
  // Asks in 5 seconds on a server clock an hour ahead, then never again.
  let asks: Answer | undefined;
  const { onAnswer, interact, reported } = start(
    () => (asks ??= answer(HOUR, 15_000)),
  );

  await beats();
  await vi.advanceTimersByTimeAsync(14_999);
  interact();
  await vi.advanceTimersByTimeAsync(1);
  expect(onAnswer.mock.calls[0]?.[2]?.asksAt).toBe(Date.now());
  interact();
  await beats(2);

  // The move just before the moment handed on counts. The one at it does not.
  expect(reported()).toEqual([false, false, true, false]);
});

test("the first reading of the moments stands while the server sends the same two", async () => {
  // The same two moments each time, from answers that take a different
  // while to come back.
  const asks = answer(HOUR);
  let slow = 0;
  const { onAnswer } = start(
    () =>
      new Promise((resolve) => setTimeout(() => resolve(asks), (slow += 400))),
  );

  await beats(3);
  await vi.advanceTimersByTimeAsync(slow);

  expect(onAnswer).toHaveBeenCalledTimes(3);
  const handed = onAnswer.mock.calls.map(([, , moments]) => moments);
  expect(handed[0]).not.toBeNull();
  expect(handed.slice(1)).toEqual([null, null]);
});

test('an answer that left before "Keep watching" does not hand the old moments on again', async () => {
  // Asked a second ago. The heartbeat in flight when "Keep watching" is
  // pressed is answered with that, and the one the press sends with the next.
  let asks = answer(0, -1_000);
  const { running, onAnswer, interact, reported } = start(() => {
    // What the server says when the heartbeat reaches it.
    const reply = asks;
    return new Promise((resolve) => setTimeout(() => resolve(reply), 3_000));
  });
  await beats();
  await vi.advanceTimersByTimeAsync(3_000);
  expect(onAnswer.mock.lastCall?.[2]).not.toBeNull();

  await vi.advanceTimersByTimeAsync(intervalMs - 3_000);
  const sentAt = Date.now();
  running.keepWatching();
  asks = answer();
  await vi.advanceTimersByTimeAsync(3_000);

  // Answered with the old two: the clock is handed on, the moments are not.
  expect(onAnswer).toHaveBeenCalledTimes(2);
  expect(onAnswer.mock.lastCall?.[1]).toEqual({
    sentAt,
    receivedAt: Date.now(),
  });
  expect(onAnswer.mock.lastCall?.[2]).toBeNull();

  // The press's own heartbeat brings the next two.
  await vi.advanceTimersByTimeAsync(3_000);
  expect(reported()).toEqual([false, false, true]);
  const next = onAnswer.mock.lastCall?.[2];
  expect(next?.asksAt).toBeGreaterThan(Date.now() + HOUR);

  // And the heartbeat goes by them too: interaction counts again.
  interact();
  await beats();
  expect(reported()).toEqual([false, false, true, true]);
});

test('"Keep watching" hands on the moments it brings, even the same two again', async () => {
  const asks = answer(0, -1_000);
  const { running, onAnswer } = start(() => asks);
  await beats();

  running.keepWatching();
  await vi.advanceTimersByTimeAsync(0);

  const [first, again] = onAnswer.mock.calls.map(([, , moments]) => moments);
  expect(first).toBeTruthy();
  expect(again).toEqual(first);
});

test.each(["keydown", "pointerdown", "pointermove"])(
  "reports interaction after a %s, once",
  async (type) => {
    const { interact, reported } = start();

    await beats();
    interact(type);
    await beats(2);

    expect(reported()).toEqual([false, true, false]);
  },
);

test("interaction while a heartbeat is in flight is reported by the next", async () => {
  const { interact, reported } = start(
    () => new Promise((resolve) => setTimeout(() => resolve(answer()), 3_000)),
  );

  await beats();
  await vi.advanceTimersByTimeAsync(1_000);
  interact();
  await beats(2);

  expect(reported()).toEqual([false, true, false]);
});

test("interaction the server never heard is reported until it answers", async () => {
  const answers = [offline, offline, answer];
  const { interact, reported, onFailure } = start(() => {
    const next = answers.shift() ?? answer;
    return typeof next === "function" ? next() : next;
  });

  interact();
  await beats(4);

  expect(reported()).toEqual([true, true, true, false]);
  expect(onFailure.mock.calls).toEqual([
    [{ kind: "offline" }],
    [{ kind: "offline" }],
  ]);
});

test("carries on through a refused passcode and says so", async () => {
  const { heartbeat, onFailure, onSessionEnded } = start(() => ({
    ok: false,
    failure: { kind: "private" },
  }));

  await beats(2);

  expect(heartbeat).toHaveBeenCalledTimes(2);
  expect(onFailure).toHaveBeenLastCalledWith({ kind: "private" });
  expect(onSessionEnded).not.toHaveBeenCalled();
});

test('while "Still watching?" is showing, interaction does not count', async () => {
  // The server's clock is an hour ahead, and it asks in 15 seconds.
  let asksInMs = 15_000;
  const { interact, reported } = start(() =>
    answer(HOUR, (asksInMs -= 10_000)),
  );

  await beats();
  await vi.advanceTimersByTimeAsync(4_999);
  interact();
  await vi.advanceTimersByTimeAsync(1);
  interact("keydown");
  interact("pointerdown");
  await beats(2);

  // The move just before `asksAt` counts. Nothing after it does.
  expect(reported()).toEqual([false, true, false]);
});

test('"Keep watching" sends a heartbeat at once that reports interaction', async () => {
  const asked = () => answer(0, -1_000);
  let respond = asked;
  const { heartbeat, running, interact, reported, onAnswer } = start(() =>
    respond(),
  );
  await beats();
  await vi.advanceTimersByTimeAsync(4_000);

  respond = answer;
  running.keepWatching();
  await vi.advanceTimersByTimeAsync(0);

  expect(reported()).toEqual([false, true]);
  expect(onAnswer).toHaveBeenCalledTimes(2);

  // The next one is a whole interval later, and interaction counts again.
  interact();
  await vi.advanceTimersByTimeAsync(intervalMs - 1);
  expect(heartbeat).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(reported()).toEqual([false, true, true]);
});

test('"Keep watching" pressed while a heartbeat is in flight goes out right after it', async () => {
  const { running, reported } = start(
    () => new Promise((resolve) => setTimeout(() => resolve(answer()), 3_000)),
  );
  await beats();

  running.keepWatching();
  expect(reported()).toEqual([false]);
  await vi.advanceTimersByTimeAsync(3_000);

  expect(reported()).toEqual([false, true]);
});

test("a session the server dropped before the stream was due to stop is lost", async () => {
  const answers = [answer, () => unknownSession];
  const { heartbeat, onSessionEnded, onFailure } = start(() =>
    (answers.shift() ?? answer)(),
  );

  await beats(5);

  expect(onSessionEnded).toHaveBeenCalledExactlyOnceWith("lost");
  expect(onFailure).not.toHaveBeenCalled();
  expect(heartbeat).toHaveBeenCalledTimes(2);
});

test("a session the server never knew is lost", async () => {
  const { onSessionEnded } = start(() => unknownSession);

  await beats();

  expect(onSessionEnded).toHaveBeenCalledExactlyOnceWith("lost");
});

test('a session dropped after nobody answered "Still watching?" stays stopped', async () => {
  // Asked 55 seconds ago on a server clock an hour ahead: it stops in 5.
  const answers = [() => answer(HOUR, -55_000), () => unknownSession];
  const { heartbeat, onSessionEnded } = start(() =>
    (answers.shift() ?? answer)(),
  );

  await beats(5);

  expect(onSessionEnded).toHaveBeenCalledExactlyOnceWith("idle");
  expect(heartbeat).toHaveBeenCalledTimes(2);
});

test('a session dropped after "Keep watching" was pressed is lost', async () => {
  // Asked 49 seconds ago, so it stops in 11. "Keep watching" is pressed a
  // second before that, while a heartbeat is in flight, and the heartbeat
  // it sends reaches the server after.
  const answers = [
    () => answer(0, -49_000),
    () =>
      new Promise<Answer>((resolve) =>
        setTimeout(() => resolve(answer(0, -59_000)), 2_000),
      ),
    () => unknownSession,
  ];
  const { running, onSessionEnded } = start(() =>
    (answers.shift() ?? answer)(),
  );
  await beats(2);

  running.keepWatching();
  await vi.advanceTimersByTimeAsync(2_000);

  expect(onSessionEnded).toHaveBeenCalledExactlyOnceWith("lost");
});

/** Gives `answers` in turn, then `then` for ever. */
function inTurn(answers: Answer[], then: Answer) {
  return () => answers.shift() ?? then;
}
const unreadFor = (count: number) => Array<Answer>(count).fill(offline);

test.each([
  ["stays stopped", UNREAD_LIMIT, "idle"],
  ["is lost when fewer went unread", UNREAD_LIMIT - 1, "lost"],
] as const)(
  "a session dropped before the page read any answer %s",
  async (_, unread, why) => {
    // A page that cannot read the server's answers never learns when the
    // stream stops.
    const { onSessionEnded } = start(inTurn(unreadFor(unread), unknownSession));

    await beats(unread + 1);

    expect(onSessionEnded).toHaveBeenCalledExactlyOnceWith(why);
  },
);

test("a session dropped while answers went unread, before it was due to stop, is lost", async () => {
  // The page knows when the stream stops, and the server was away a while.
  const { onSessionEnded } = start(
    inTurn([answer(), ...unreadFor(UNREAD_LIMIT)], unknownSession),
  );

  await beats(UNREAD_LIMIT + 2);

  expect(onSessionEnded).toHaveBeenCalledExactlyOnceWith("lost");
});

test.each([
  [0, "lost"],
  [UNREAD_LIMIT - 1, "lost"],
  [UNREAD_LIMIT, "idle"],
] as const)(
  'a session dropped after "Keep watching", with %i heartbeats unread since, is %s',
  async (after, why) => {
    // Nothing read for a while before it was pressed either.
    const { running, onSessionEnded } = start(
      inTurn(
        [answer(), ...unreadFor(UNREAD_LIMIT), ...unreadFor(after)],
        unknownSession,
      ),
    );
    await beats(1 + UNREAD_LIMIT);

    running.keepWatching();
    await vi.advanceTimersByTimeAsync(0);
    await beats(after);

    expect(onSessionEnded).toHaveBeenCalledExactlyOnceWith(why);
  },
);

test("says when the page is in the dark", async () => {
  const { running } = start(
    inTurn([...unreadFor(UNREAD_LIMIT), answer()], offline),
  );

  await beats(UNREAD_LIMIT - 1);
  expect(running.inTheDark()).toBe(false);
  await beats();
  expect(running.inTheDark()).toBe(true);
  // An answer read brings it out.
  await beats();
  expect(running.inTheDark()).toBe(false);
  // And it stays out while the moments are known, read or not.
  await beats(UNREAD_LIMIT);
  expect(running.inTheDark()).toBe(false);
});

test("a session that stopped is never taken for lost, however slow the last answer was", async () => {
  // The last answer says the stream stops in 9.5 seconds, and takes 2 to
  // arrive. The next heartbeat reaches the server just after that moment.
  const answers = [
    () =>
      new Promise<Answer>((resolve) =>
        setTimeout(() => resolve(answer(HOUR, -50_500)), 2_000),
      ),
    () => unknownSession,
  ];
  const { onSessionEnded } = start(() => (answers.shift() ?? answer)());

  await beats(3);

  expect(onSessionEnded).toHaveBeenCalledExactlyOnceWith("idle");
});

test("a handler that throws does not end the heartbeat", async () => {
  const reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
  const { heartbeat, onAnswer } = start();
  const broken = new Error("the page slipped");
  onAnswer.mockImplementationOnce(() => {
    throw broken;
  });

  await beats(3);

  expect(reportError).toHaveBeenCalledExactlyOnceWith(broken);
  expect(heartbeat).toHaveBeenCalledTimes(3);
  expect(onAnswer).toHaveBeenCalledTimes(3);
});

test('"Keep watching" from inside a handler sends one heartbeat, not two', async () => {
  const answers = [offline];
  const { heartbeat, running, reported, onFailure } = start(
    () => answers.shift() ?? answer(),
  );
  onFailure.mockImplementation(() => running.keepWatching());

  await beats();
  await vi.advanceTimersByTimeAsync(1);
  expect(reported()).toEqual([false, true]);

  // One heartbeat an interval from then on, not one from each of two loops.
  await beats(3);
  expect(heartbeat).toHaveBeenCalledTimes(5);
});

test("a clock set back does not hold the next heartbeat up", async () => {
  const { heartbeat } = start(() => {
    vi.setSystemTime(Date.now() - 5 * MINUTE);
    return answer();
  });

  await beats(3);

  expect(heartbeat).toHaveBeenCalledTimes(3);
});

test("says whether there is interaction the server has not heard of", async () => {
  const { running, interact } = start(
    () => new Promise((resolve) => setTimeout(() => resolve(answer()), 3_000)),
  );
  expect(running.unreported()).toBe(false);

  interact();
  expect(running.unreported()).toBe(true);
  // Reported, but not answered yet.
  await beats();
  expect(running.unreported()).toBe(true);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(running.unreported()).toBe(false);

  // Still said after stopping, even of the heartbeat it called off.
  interact();
  await vi.advanceTimersByTimeAsync(intervalMs - 3_000);
  running.stop();
  expect(running.unreported()).toBe(true);
});

test("interaction a dropped session never heard of is still unreported", async () => {
  const { running, interact, onSessionEnded } = start(() => unknownSession);

  interact();
  await beats();

  expect(onSessionEnded).toHaveBeenCalledWith("lost");
  expect(running.unreported()).toBe(true);
});

test('interaction while "Still watching?" is showing is not unreported', async () => {
  const { running, interact } = start(() => answer(0, -1_000));

  await beats();
  interact();

  expect(running.unreported()).toBe(false);
});

test("stops when the channel closes", async () => {
  const { heartbeat, running, interact, reported } = start();
  await beats();

  running.stop();
  interact();
  running.keepWatching();
  await beats(5);

  expect(heartbeat).toHaveBeenCalledTimes(1);
  expect(reported()).toEqual([false]);
});

test("stopping ends the heartbeat in flight and calls no handler", async () => {
  const { heartbeat, running, onAnswer, onFailure } = start(
    () => new Promise((resolve) => setTimeout(() => resolve(answer()), 3_000)),
  );
  await beats();

  running.stop();
  await beats(5);

  expect(heartbeat.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(heartbeat).toHaveBeenCalledTimes(1);
  expect(onAnswer).not.toHaveBeenCalled();
  expect(onFailure).not.toHaveBeenCalled();
});

test("a handler may stop the heartbeat", async () => {
  const { heartbeat, running, onFailure } = start(() => offline);
  onFailure.mockImplementation(() => running.stop());

  await beats(5);

  expect(heartbeat).toHaveBeenCalledTimes(1);
});
