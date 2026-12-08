import type { SessionId, Timestamp } from "@discord-tv/shared";
import {
  heartbeatResponses,
  HOUR,
  MINUTE,
  NOW,
} from "@discord-tv/shared/fixtures";
import { describe, expect, test } from "vitest";
import {
  createSessionState,
  heartbeat,
  leaveSession,
  stillWatching,
  tickSessions,
  viewerCounts,
  watchAgain,
  watchChannel,
} from "./sessions";
import type { SessionSettings, SessionState } from "./state";

const settings: SessionSettings = {
  heartbeatIntervalMs: 10_000,
  heartbeatTimeoutMs: 30_000,
  idleTimeoutMs: 2 * HOUR,
  idleGraceMs: MINUTE,
};

/** The fake clock starts at the contract fixtures' moment. */
const T0: Timestamp = NOW;

const ann: SessionId = "ann-0000000000000000";
const bob: SessionId = "bob-0000000000000000";
const cat: SessionId = "cat-0000000000000000";

/** Sessions already watching, all from `T0`. */
const watching = (...viewers: (readonly [SessionId, string])[]): SessionState =>
  viewers.reduce(
    (state, [id, channel]) => watchChannel(state, id, channel, T0).state,
    createSessionState(),
  );

/**
 * A page left open: heartbeats without interaction every interval after
 * `from`, up to and including `to`, with the clock ticking in between.
 */
const leftOpen = (
  state: SessionState,
  id: SessionId,
  from: Timestamp,
  to: Timestamp,
  using: SessionSettings = settings,
): SessionState => {
  for (
    let now = from + using.heartbeatIntervalMs;
    now <= to;
    now += using.heartbeatIntervalMs
  ) {
    state = tickSessions(state, using, now).state;
    state = heartbeat(state, id, false, now).state;
  }
  return state;
};

describe("viewer counts", () => {
  test("nobody is watching at the start", () => {
    const state = createSessionState();
    expect(state.sessions.size).toBe(0);
    expect(viewerCounts(state)).toEqual({});
  });

  test("a new viewer is counted and announced", () => {
    const step = watchChannel(createSessionState(), ann, "7.1", T0);
    expect(viewerCounts(step.state)).toEqual({ "7.1": 1 });
    expect(step.effects).toEqual([{ type: "viewers", viewers: { "7.1": 1 } }]);
  });

  test("each channel has its own count, and every change carries them all", () => {
    const one = watching([ann, "7.1"], [bob, "7.1"]);
    const step = watchChannel(one, cat, "9.1", T0);
    expect(viewerCounts(step.state)).toEqual({ "7.1": 2, "9.1": 1 });
    expect(step.effects).toEqual([
      { type: "viewers", viewers: { "7.1": 2, "9.1": 1 } },
    ]);
  });

  test("a channel named like a property of Object is counted like any other", () => {
    const joined = watchChannel(createSessionState(), ann, "constructor", T0);
    expect(joined.effects).toEqual([
      { type: "viewers", viewers: { constructor: 1 } },
    ]);
    expect(leaveSession(joined.state, ann).effects).toEqual([
      { type: "viewers", viewers: {} },
      { type: "channel-empty", channel: "constructor" },
    ]);
  });
});

describe("a session is a random id and nothing else", () => {
  test("only its id, its channel and two moments are kept", () => {
    const { state } = watchChannel(createSessionState(), ann, "7.1", T0);
    expect(state).toEqual({
      sessions: new Map([
        [
          ann,
          {
            id: ann,
            channel: "7.1",
            lastHeartbeatAt: T0,
            lastInteractionAt: T0,
          },
        ],
      ]),
    });
  });

  test("changing channel keeps no trace of the channel before", () => {
    const state = watchChannel(watching([ann, "7.1"]), ann, "9.1", T0).state;
    expect([...state.sessions.values()]).toEqual([
      { id: ann, channel: "9.1", lastHeartbeatAt: T0, lastInteractionAt: T0 },
    ]);
  });
});

describe("heartbeats", () => {
  test("a heartbeat answers with the session and announces nothing", () => {
    const step = heartbeat(watching([ann, "7.1"]), ann, false, T0 + 10_000);
    expect(step.session).toEqual({
      id: ann,
      channel: "7.1",
      lastHeartbeatAt: T0 + 10_000,
      lastInteractionAt: T0,
    });
    expect(step.state.sessions.get(ann)).toEqual(step.session);
    expect(step.effects).toEqual([]);
  });

  test("a session the server does not know answers null and changes nothing", () => {
    const state = watching([ann, "7.1"]);
    const step = heartbeat(state, bob, true, T0 + 10_000);
    expect(step.session).toBeNull();
    expect(step.state).toBe(state);
    expect(step.effects).toEqual([]);
  });

  test("a page that keeps sending them stays", () => {
    const state = leftOpen(watching([ann, "7.1"]), ann, T0, T0 + HOUR);
    expect(viewerCounts(state)).toEqual({ "7.1": 1 });
  });

  test("a page that stops is dropped exactly when the timeout is up", () => {
    const state = leftOpen(watching([ann, "7.1"]), ann, T0, T0 + 60_000);
    const last = T0 + 60_000;

    const before = tickSessions(state, settings, last + 29_999);
    expect(before.state).toBe(state);
    expect(before.effects).toEqual([]);

    const at = tickSessions(state, settings, last + 30_000);
    expect(viewerCounts(at.state)).toEqual({});
    expect(at.effects).toEqual([
      { type: "viewers", viewers: {} },
      { type: "channel-empty", channel: "7.1" },
    ]);
  });

  test("the timeout comes from the settings", () => {
    const short = { ...settings, heartbeatTimeoutMs: 5_000 };
    const state = watching([ann, "7.1"]);
    expect(tickSessions(state, short, T0 + 4_999).state).toBe(state);
    expect(tickSessions(state, short, T0 + 5_000).state.sessions.size).toBe(0);
  });

  test("only the silent page is dropped, and the channel stays on", () => {
    const state = leftOpen(
      watching([ann, "7.1"], [bob, "7.1"]),
      ann,
      T0,
      T0 + 20_000,
    );
    const step = tickSessions(state, settings, T0 + 30_000);
    expect([...step.state.sessions.keys()]).toEqual([ann]);
    expect(step.effects).toEqual([{ type: "viewers", viewers: { "7.1": 1 } }]);
  });
});

describe("still watching", () => {
  const asksAt = T0 + 2 * HOUR;
  const stopsAt = asksAt + MINUTE;

  test("the prompt comes 2 hours after the last interaction, the release 60 seconds later", () => {
    const state = watching([ann, "7.1"]);
    const moments = stillWatching(state.sessions.get(ann)!, settings);
    expect(moments).toEqual({ asksAt, stopsAt });
    // The same rule the contract's fixture states.
    expect(moments).toEqual(heartbeatResponses.watching.stillWatching);
  });

  test("heartbeats without interaction do not move either moment", () => {
    const state = leftOpen(watching([ann, "7.1"]), ann, T0, asksAt);
    expect(state.sessions.get(ann)).toMatchObject({
      lastHeartbeatAt: asksAt,
      lastInteractionAt: T0,
    });
    expect(stillWatching(state.sessions.get(ann)!, settings)).toEqual({
      asksAt,
      stopsAt,
    });
  });

  test("a session being asked is still watching and still counted", () => {
    const state = leftOpen(watching([ann, "7.1"]), ann, T0, asksAt);
    const step = tickSessions(state, settings, asksAt);
    expect(step.state).toBe(state);
    expect(step.effects).toEqual([]);
    expect(viewerCounts(step.state)).toEqual({ "7.1": 1 });
  });

  test("without an answer it is released exactly 60 seconds after the prompt", () => {
    // Heartbeats carry on to the end, so only the idle rule can release it.
    const state = leftOpen(watching([ann, "7.1"]), ann, T0, stopsAt - 10_000);

    const before = tickSessions(state, settings, stopsAt - 1);
    expect(before.state).toBe(state);
    expect(before.effects).toEqual([]);

    const at = tickSessions(state, settings, stopsAt);
    expect(at.state.sessions.size).toBe(0);
    expect(at.effects).toEqual([
      { type: "viewers", viewers: {} },
      { type: "channel-empty", channel: "7.1" },
    ]);
  });

  test("a heartbeat after the release finds no session", () => {
    const idle = leftOpen(watching([ann, "7.1"]), ann, T0, stopsAt - 10_000);
    const { state } = tickSessions(idle, settings, stopsAt);
    expect(heartbeat(state, ann, true, stopsAt).session).toBeNull();
  });

  test('"Keep watching" starts the 2 hours again', () => {
    const answeredAt = asksAt + 30_000;
    const idle = leftOpen(watching([ann, "7.1"]), ann, T0, answeredAt);
    const answered = heartbeat(idle, ann, true, answeredAt);

    expect(stillWatching(answered.session!, settings)).toEqual({
      asksAt: answeredAt + 2 * HOUR,
      stopsAt: answeredAt + 2 * HOUR + MINUTE,
    });

    // It outlives the first release and goes at the new one.
    const again = answeredAt + 2 * HOUR + MINUTE;
    const state = leftOpen(answered.state, ann, answeredAt, again - 10_000);
    expect(viewerCounts(state)).toEqual({ "7.1": 1 });
    expect(tickSessions(state, settings, again - 1).state).toBe(state);
    expect(tickSessions(state, settings, again).state.sessions.size).toBe(0);
  });

  test("any interaction before the prompt starts the 2 hours again", () => {
    const state = watching([ann, "7.1"]);
    const { session } = heartbeat(state, ann, true, T0 + HOUR);
    expect(stillWatching(session!, settings).asksAt).toBe(T0 + 3 * HOUR);
  });

  test("changing channel starts the 2 hours again", () => {
    const idle = leftOpen(watching([ann, "7.1"]), ann, T0, T0 + HOUR);
    const { state } = watchChannel(idle, ann, "9.1", T0 + HOUR);
    expect(stillWatching(state.sessions.get(ann)!, settings).asksAt).toBe(
      T0 + 3 * HOUR,
    );
  });

  test("both durations come from the settings", () => {
    const short: SessionSettings = {
      heartbeatIntervalMs: 100,
      heartbeatTimeoutMs: 300,
      idleTimeoutMs: 1000,
      idleGraceMs: 200,
    };
    const state = leftOpen(watching([ann, "7.1"]), ann, T0, T0 + 1100, short);
    expect(stillWatching(state.sessions.get(ann)!, short)).toEqual({
      asksAt: T0 + 1000,
      stopsAt: T0 + 1200,
    });
    expect(tickSessions(state, short, T0 + 1199).state).toBe(state);
    expect(tickSessions(state, short, T0 + 1200).state.sessions.size).toBe(0);
  });

  test("only the idle viewer is released, and the channel stays on", () => {
    let state = watching([ann, "7.1"], [bob, "7.1"]);
    state = heartbeat(state, bob, true, T0 + HOUR).state;
    // Both pages keep their heartbeats going, so only the idle rule acts.
    for (let now = T0 + HOUR; now < stopsAt; now += 10_000) {
      state = heartbeat(state, ann, false, now).state;
      state = heartbeat(state, bob, false, now).state;
    }
    const step = tickSessions(state, settings, stopsAt);
    expect([...step.state.sessions.keys()]).toEqual([bob]);
    expect(step.effects).toEqual([{ type: "viewers", viewers: { "7.1": 1 } }]);
  });
});

describe("changing channel", () => {
  test("moves the viewer and updates both counts", () => {
    const state = watching([ann, "7.1"], [bob, "7.1"], [cat, "9.1"]);
    const step = watchChannel(state, ann, "9.1", T0 + 5_000);
    expect(step.state.sessions.size).toBe(3);
    expect(viewerCounts(step.state)).toEqual({ "7.1": 1, "9.1": 2 });
    expect(step.effects).toEqual([
      { type: "viewers", viewers: { "7.1": 1, "9.1": 2 } },
    ]);
  });

  test("signals the channel left behind when the viewer was its last", () => {
    const state = watching([ann, "7.1"], [bob, "9.1"]);
    const step = watchChannel(state, ann, "9.1", T0 + 5_000);
    expect(step.effects).toEqual([
      { type: "viewers", viewers: { "9.1": 2 } },
      { type: "channel-empty", channel: "7.1" },
    ]);
  });

  test("asking for the channel already on announces nothing", () => {
    const state = watching([ann, "7.1"]);
    const step = watchChannel(state, ann, "7.1", T0 + 5_000);
    expect(viewerCounts(step.state)).toEqual({ "7.1": 1 });
    expect(step.effects).toEqual([]);
  });
});

describe("the page asking again by itself (T6)", () => {
  const dee: SessionId = "dee-0000000000000000";
  /** Ann's moments, idle since `T0`. */
  const moments = { asksAt: T0 + 2 * HOUR, stopsAt: T0 + 2 * HOUR + MINUTE };
  const idle = () => leftOpen(watching([ann, "7.1"]), ann, T0, T0 + HOUR);
  /** Ann's channel ended an hour in, which drops her session. */
  const ended = () => leaveSession(idle(), ann).state;
  const momentsOf = (state: SessionState, id: SessionId) =>
    stillWatching(state.sessions.get(id)!, settings);

  test("a session the channel dropped keeps its moments under a new id", () => {
    const now = T0 + HOUR + 10_000;
    const step = watchAgain(ended(), dee, "7.1", moments.asksAt, settings, now);
    expect(viewerCounts(step.state)).toEqual({ "7.1": 1 });
    expect(momentsOf(step.state, dee)).toEqual(moments);
    expect(step.state.sessions.get(dee)!.lastHeartbeatAt).toBe(now);
  });

  test("a session the server still has keeps its own moments", () => {
    const now = T0 + HOUR;
    const { state } = watchAgain(idle(), ann, "7.1", now, settings, now);
    expect(momentsOf(state, ann)).toEqual(moments);
  });

  test("a prompt already showing keeps its moment to stop", () => {
    const now = moments.asksAt + 10_000;
    const step = watchAgain(ended(), dee, "7.1", moments.asksAt, settings, now);
    expect(momentsOf(step.state, dee)).toEqual(moments);
    // The page's heartbeat carries on, without interaction.
    const kept = leftOpen(step.state, dee, now, moments.stopsAt - 1);
    expect(tickSessions(kept, settings, moments.stopsAt - 1).state).toBe(kept);
    expect(
      tickSessions(kept, settings, moments.stopsAt).state.sessions.size,
    ).toBe(0);
  });

  test("the page cannot put the prompt later than choosing would", () => {
    const now = T0 + HOUR;
    const step = watchAgain(ended(), dee, "7.1", now + 5 * HOUR, settings, now);
    expect(momentsOf(step.state, dee).asksAt).toBe(now + 2 * HOUR);
  });

  test("announces counts as choosing the channel does", () => {
    const state = watching([bob, "7.1"]);
    expect(watchAgain(state, dee, "7.1", T0, settings, T0).effects).toEqual(
      watchChannel(state, dee, "7.1", T0).effects,
    );
  });
});

describe("leaving", () => {
  test("the last viewer leaving signals the channel for release", () => {
    const step = leaveSession(watching([ann, "7.1"], [bob, "9.1"]), ann);
    expect(step.state.sessions.has(ann)).toBe(false);
    expect(step.effects).toEqual([
      { type: "viewers", viewers: { "9.1": 1 } },
      { type: "channel-empty", channel: "7.1" },
    ]);
  });

  test("a channel others still watch is not signalled", () => {
    const step = leaveSession(watching([ann, "7.1"], [bob, "7.1"]), ann);
    expect(step.effects).toEqual([{ type: "viewers", viewers: { "7.1": 1 } }]);
  });

  test("a session the server does not know changes nothing", () => {
    const state = watching([ann, "7.1"]);
    const step = leaveSession(state, bob);
    expect(step.state).toBe(state);
    expect(step.effects).toEqual([]);
  });
});

describe("the clock tick", () => {
  test("with nothing due it changes nothing", () => {
    const state = watching([ann, "7.1"]);
    const step = tickSessions(state, settings, T0 + 1_000);
    expect(step.state).toBe(state);
    expect(step.effects).toEqual([]);
  });

  test("sessions dropped together are announced once, with each emptied channel", () => {
    let state = watching([ann, "7.1"], [bob, "9.1"], [cat, "9.1"]);
    state = watchChannel(state, "dee-0000000000000000", "11.1", T0).state;
    state = heartbeat(state, cat, false, T0 + 20_000).state;
    const step = tickSessions(state, settings, T0 + 30_000);
    expect(step.effects).toEqual([
      { type: "viewers", viewers: { "9.1": 1 } },
      { type: "channel-empty", channel: "7.1" },
      { type: "channel-empty", channel: "11.1" },
    ]);
  });
});

test("no step changes the state it was given", () => {
  const state = watching([ann, "7.1"], [bob, "9.1"]);
  const before = structuredClone(state);
  watchChannel(state, ann, "9.1", T0 + 1);
  watchChannel(state, cat, "7.1", T0 + 1);
  heartbeat(state, ann, true, T0 + 1);
  leaveSession(state, bob);
  tickSessions(state, settings, T0 + 3 * HOUR);
  expect(state).toEqual(before);
});
