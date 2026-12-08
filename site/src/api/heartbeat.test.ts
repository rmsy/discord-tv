import type { HeartbeatResponse } from "@discord-tv/shared";
import {
  errorResponses,
  HOUR,
  MINUTE,
  sessionId,
} from "@discord-tv/shared/fixtures";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { HomeServerClient } from "./client";
import { startHeartbeat, type Heartbeat } from "./heartbeat";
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
    onAnswer: vi.fn(),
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
  );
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
